import { describe, expect, test } from "bun:test"
import { Duration, Effect } from "effect"
import { PreviewRun } from "@opencode/core/plugin/molly/preview-run"

type Fake = { id: string; metadata: Record<string, unknown> }

/** A shell service that records what is asked of it. `hang` ids never end; `broken` ids refuse to stop. */
const shellOf = (shells: Fake[], options: { hang?: string[]; broken?: string[] } = {}) => {
  const stopped: [string, string][] = []
  const waited: string[] = []
  const shell = {
    list: () => Effect.succeed(shells as never),
    stop: (id: string, reason: string) => {
      stopped.push([id, reason])
      return options.broken?.includes(id) ? Effect.fail(new Error("gone") as never) : Effect.succeed({} as never)
    },
    wait: (id: string) => {
      waited.push(id)
      return options.hang?.includes(id) ? Effect.never : Effect.succeed({} as never)
    },
  }
  return { shell: shell as never, stopped, waited }
}

const preview = (id: string): Fake => ({ id, metadata: { background: true, preview: { name: id, port: 5199 } } })
const plain = (id: string): Fake => ({ id, metadata: { background: true } })

describe("PreviewRun", () => {
  test("a shell is a preview server only when its metadata names one, with a string name and a numeric port", () => {
    expect(PreviewRun.metaOf({ preview: { name: "web", port: 5199 } })).toEqual({ name: "web", port: 5199 })
    expect(PreviewRun.metaOf({})).toBeUndefined()
    expect(PreviewRun.metaOf({ preview: null })).toBeUndefined()
    expect(PreviewRun.metaOf({ preview: { name: "web", port: "5199" } })).toBeUndefined()
    expect(PreviewRun.metaOf({ preview: { name: 1, port: 5199 } })).toBeUndefined()
  })

  test("the start-up sweep stops the preview servers it found and leaves every other shell alone", async () => {
    const fake = shellOf([preview("a"), plain("b"), preview("c")])
    const ids = await Effect.runPromise(PreviewRun.listed(fake.shell))
    expect(ids).toEqual(["a", "c"])
    await Effect.runPromise(PreviewRun.sweep(fake.shell, ids))
    expect(fake.stopped.toSorted()).toEqual([
      ["a", "killed"],
      ["c", "killed"],
    ])
    expect(fake.waited.toSorted()).toEqual(["a", "c"])
  })

  test("a server that refuses to stop does not stop the sweep of the others", async () => {
    const fake = shellOf([preview("a"), preview("c")], { broken: ["a"] })
    await Effect.runPromise(PreviewRun.sweep(fake.shell, ["a", "c"]))
    expect(fake.stopped.map(([id]) => id).toSorted()).toEqual(["a", "c"])
  })

  test("a server the daemon handed back after a planned restart is in the list, and the start-up sweep stops it", async () => {
    // The state the next Molly sees: the list holds a preview server nobody here started.
    const fake = shellOf([preview("left-over")])
    const ids = await Effect.runPromise(PreviewRun.listed(fake.shell))
    expect(ids).toEqual(["left-over"])
    await Effect.runPromise(PreviewRun.sweep(fake.shell, ids))
    expect(fake.stopped).toEqual([["left-over", "killed"]])
  })

  test("the wait for a stopped server is longer than the shell's 3 s between SIGTERM and SIGKILL", () => {
    expect(Duration.toMillis(Duration.fromInputUnsafe(PreviewRun.HALT_WAIT))).toBeGreaterThan(3_000)
  })

  test("a stop by the person reads as exited, whatever code the signal left; a crash reads as failed", () => {
    expect(PreviewRun.endState({ status: "killed", exit: 143 }, true)).toBe("exited")
    expect(PreviewRun.endState({ status: "killed" }, false)).toBe("exited")
    expect(PreviewRun.endState({ status: "exited", exit: 0 }, true)).toBe("exited")
    expect(PreviewRun.endState({ status: "exited", exit: 1 }, true)).toBe("failed")
    expect(PreviewRun.endState({ status: "exited", exit: 0 }, false)).toBe("failed")
    expect(PreviewRun.endState({ status: "timeout" }, false)).toBe("failed")
  })
})
