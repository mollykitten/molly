import { describe, expect, test } from "bun:test"
import { failure, startDeps } from "./deps"

const refusal = (message: string) => ({ data: { message } })

/** A client whose `molly.projects.bind` answers with `refused`, or succeeds. */
function client(refused?: ReturnType<typeof refusal>) {
  const calls: { sessionID: string; folders: readonly string[] }[] = []

  const bind = async (input: (typeof calls)[number]) => (calls.push(input), refused === undefined ? { folders: [] } : Promise.reject(refused))

  return {
    calls,
    deps: startDeps({
      // SAFETY: bind is the only call of the client these tests reach, and `data` is read only when a worktree is made.
      api: { rpc: () => ({ bind }) } as never,
      // SAFETY: as above.
      data: {} as never,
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
    expect(calls).toEqual([{ sessionID: "ses_new", folders: [] }])
  })

  test("any other refusal of the empty list still is one", async () => {
    const { deps } = client(refusal("The projects file cannot be read."))

    await expect(deps.bind([])).rejects.toThrow(/cannot be read/)
  })
})
