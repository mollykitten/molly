import { describe, expect, test } from "bun:test"
import { environmentsClient, failureMessage, refusalMessage, type EnvironmentsApi } from "./client"
import { emptyList } from "./fixture"

type Rpc = ReturnType<EnvironmentsApi["rpc"]>

// A test stubs the methods it reaches; the client calls no other.
// SAFETY: every method of the client that a test calls is stubbed by that test.
const apiOf = (stubs: Partial<Rpc>): EnvironmentsApi => ({ rpc: () => stubs as Rpc })

// What `makeRpc` throws: a plain object with the server's type and message.
const refused = (message: string) => ({ type: "invalid", message })

const draft = { name: "Work", target: { kind: "local" as const, cwd: "/x", additionalFolders: [], folderSettings: {} }, settings: { worktree: false } }

describe("environmentsClient", () => {
  test("passes each call's input and unwraps what bind and folders answer", async () => {
    const calls: [string, unknown][] = []

    const client = environmentsClient(
      apiOf({
        bind: async (input) => {
          calls.push(["bind", input])

          return { folders: ["/dev/kittencore"] }
        },
        folders: async (input) => {
          calls.push(["folders", input])

          return { folders: ["/dev/a", "/dev/b"] }
        },
        remove: async (input) => {
          calls.push(["remove", input])

          return {}
        },
        touch: async (input) => {
          calls.push(["touch", input])

          return {}
        },
      }),
    )

    expect(await client.bind("e1", "s1", ["/dev/kittencore"])).toEqual(["/dev/kittencore"])
    expect(await client.folders("s1")).toEqual(["/dev/a", "/dev/b"])
    expect(await client.remove("e1")).toBeUndefined()
    expect(await client.touch("e1")).toBeUndefined()

    expect(calls).toEqual([
      ["bind", { environmentID: "e1", sessionID: "s1", folders: ["/dev/kittencore"] }],
      ["folders", { sessionID: "s1" }],
      ["remove", { id: "e1" }],
      ["touch", { id: "e1" }],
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

    await environmentsClient(api).list()
    await environmentsClient(api, "/dev/sota-client").list()

    expect(seen).toEqual([undefined, { location: { directory: "/dev/sota-client" } }])
  })

  test("an invalid refusal becomes an Error with the server's message", async () => {
    const client = environmentsClient(
      apiOf({
        save: () => Promise.reject(refused('Another environment is already called "Work".')),
        setLocal: () => Promise.reject(refused("The branch name is bad.")),
        import: () => Promise.reject(refused("The file is damaged.")),
      }),
    )

    const save = await client.save(draft).catch((failure) => failure)

    expect(save).toBeInstanceOf(Error)
    expect(save).toHaveProperty("message", 'Another environment is already called "Work".')
    expect(await client.setLocal({ worktree: true }).catch((failure) => failure)).toEqual(new Error("The branch name is bad."))
    expect(await client.import(["a"]).catch((failure) => failure)).toEqual(new Error("The file is damaged."))
  })

  test("any other failure is rethrown as it came, so the retry for an unavailable RPC still sees it", async () => {
    const unavailable = Object.fromEntries([["_tag", "RpcError"], ["type", "rpc.unavailable"], ["message", "RPC is unavailable: molly.environments"]])

    const client = environmentsClient(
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
    const stop = environmentsClient(api).onChanged(() => changed++)

    handler?.()
    stop()

    expect(changed).toBe(1)
    expect(stops).toEqual(["changed"])
    expect(() => environmentsClient(apiOf({})).onChanged(() => {})()).not.toThrow()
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
