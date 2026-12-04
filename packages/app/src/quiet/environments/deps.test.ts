import { describe, expect, test } from "bun:test"
import { failure, startDeps } from "./deps"

const refusal = (message: string) => ({ data: { message } })

/** A client whose `molly.environments.bind` answers with `refused`, or succeeds. */
function client(refused?: unknown) {
  const calls: unknown[] = []

  return {
    calls,
    deps: startDeps({
      api: { rpc: () => ({ bind: async (input: unknown) => (calls.push(input), refused === undefined ? { folders: [] } : Promise.reject(refused)) }) } as never,
      data: {} as never,
      environmentID: "env-1",
      sessionID: "ses_new",
      cwd: "/dev/a",
    }),
  }
}

describe("failure", () => {
  test("the server's own words, else the error's message", () => {
    expect(failure(refusal("No."))).toBe("No.")
    expect(failure(new Error("offline"))).toBe("offline")
  })
})

describe("startDeps.bind", () => {
  test("a refusal of folders is a failure", async () => {
    const { deps } = client(refusal("That session already exists; the folders of a session are set only while it is being created."))

    await expect(deps.bind(["/dev/b"])).rejects.toThrow(/already exists/)
  })

  test("taking the binding away from a session that came to exist after all is not: it goes with the session", async () => {
    const { deps, calls } = client(refusal("That session already exists; the folders of a session are set only while it is being created."))

    await expect(deps.bind([])).resolves.toBeUndefined()
    expect(calls).toEqual([{ environmentID: "env-1", sessionID: "ses_new", folders: [] }])
  })

  test("any other refusal of the empty list still is one", async () => {
    const { deps } = client(refusal("There is no environment env-1."))

    await expect(deps.bind([])).rejects.toThrow(/no environment/)
  })
})
