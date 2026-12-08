import { describe, expect, test } from "bun:test"
import { failureMessage, projectsClient, refusalMessage, type ProjectsApi } from "./client"
import { emptyList } from "./fixture"

type Rpc = ReturnType<ProjectsApi["rpc"]>

// A test stubs the methods it reaches; the client calls no other.
// SAFETY: every method of the client that a test calls is stubbed by that test.
const apiOf = (stubs: Partial<Rpc>): ProjectsApi => ({ rpc: () => stubs as Rpc })

// What `makeRpc` throws: a plain object with the server's type and message.
const refused = (message: string) => ({ type: "invalid", message })

const settings = { additionalFolders: [], folderSettings: {}, worktree: false }

describe("projectsClient", () => {
  test("passes each call's input and unwraps what bind and folders answer", async () => {
    const calls: [string, unknown][] = []

    const client = projectsClient(
      apiOf({
        bind: async (input) => {
          calls.push(["bind", input])

          return { folders: ["/dev/acme-core"] }
        },
        folders: async (input) => {
          calls.push(["folders", input])

          return { folders: ["/dev/a", "/dev/b"] }
        },
        reset: async (input) => {
          calls.push(["reset", input])

          return {}
        },
        ackMigration: async (input) => {
          calls.push(["ackMigration", input])

          return {}
        },
      }),
    )

    expect(await client.bind("s1", ["/dev/acme-core"])).toEqual(["/dev/acme-core"])
    expect(await client.folders("s1")).toEqual(["/dev/a", "/dev/b"])
    expect(await client.reset("p1")).toBeUndefined()
    expect(await client.ackMigration()).toBeUndefined()

    expect(calls).toEqual([
      ["bind", { sessionID: "s1", folders: ["/dev/acme-core"] }],
      ["folders", { sessionID: "s1" }],
      ["reset", { projectID: "p1" }],
      ["ackMigration", {}],
    ])
  })

  test("carries the location only when it was given", async () => {
    const seen: unknown[] = []

    const api = apiOf({
      list: async (_input, options) => {
        seen.push(options)

        return emptyList
      },
    })

    await projectsClient(api).list()
    await projectsClient(api, "/dev/acme-kit").list()

    expect(seen).toEqual([undefined, { location: { directory: "/dev/acme-kit" } }])
  })

  test("an invalid refusal becomes an Error with the server's message", async () => {
    const client = projectsClient(
      apiOf({
        save: () => Promise.reject(refused("There is no project with that id.")),
        setDefaults: () => Promise.reject(refused("The branch name is bad.")),
        import: () => Promise.reject(refused("The file is damaged.")),
      }),
    )

    const save = await client.save("p1", settings).catch((failure) => failure)

    expect(save).toBeInstanceOf(Error)
    expect(save).toHaveProperty("message", "There is no project with that id.")
    expect(await client.setDefaults({ worktree: true }).catch((failure) => failure)).toEqual(new Error("The branch name is bad."))
    expect(await client.import(["a"]).catch((failure) => failure)).toEqual(new Error("The file is damaged."))
  })

  test("any other failure is rethrown as it came, so the retry for an unavailable RPC still sees it", async () => {
    const unavailable = Object.fromEntries([["_tag", "RpcError"], ["type", "rpc.unavailable"], ["message", "RPC is unavailable: molly.projects"]])

    const client = projectsClient(
      apiOf({ list: () => Promise.reject(unavailable), presets: () => Promise.reject(new TypeError("offline")) }),
    )

    expect(await client.list().catch((failure) => failure)).toBe(unavailable)
    expect(await client.presets().catch((failure) => failure)).toBeInstanceOf(TypeError)
  })

  test("onChanged follows the server's event and does nothing without events", () => {
    const stops: string[] = []
    let handler: (() => void) | undefined

    const api = apiOf({
      events: {
        on: (name, next) => {
          // SAFETY: the client's handler ignores the event it is given.
          handler = () => void next({} as never)

          return () => stops.push(name)
        },
      },
    })

    let changed = 0
    const stop = projectsClient(api).onChanged(() => changed++)

    handler?.()
    stop()

    expect(changed).toBe(1)
    expect(stops).toEqual(["changed"])
    expect(() => projectsClient(apiOf({})).onChanged(() => {})()).not.toThrow()
  })
})

describe("refusalMessage", () => {
  test("only an invalid refusal with a message has a reason", () => {
    expect(refusalMessage({ type: "invalid", message: "no" })).toBe("no")
    expect(refusalMessage({ type: "invalid" })).toBeUndefined()
    expect(refusalMessage({ type: "stale", message: "no" })).toBeUndefined()
    expect(refusalMessage("plain")).toBeUndefined()
    expect(refusalMessage(undefined)).toBeUndefined()
  })
})

describe("failureMessage", () => {
  test("is the message of an error or of the server's refusal, else the thing itself", () => {
    expect(failureMessage(new Error("boom"))).toBe("boom")
    expect(failureMessage({ type: "rpc.unavailable", message: "gone" })).toBe("gone")
    expect(failureMessage("plain")).toBe("plain")
  })
})
