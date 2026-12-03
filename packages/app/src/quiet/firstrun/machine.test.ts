import { describe, expect, test } from "bun:test"
import { INITIAL_FIRST_RUN, selectCanClone, transitionFirstRun, type FirstRunEvent, type FirstRunState } from "./machine"

const run = (events: FirstRunEvent[], from: FirstRunState = INITIAL_FIRST_RUN) =>
  events.reduce(
    (acc, event) => {
      const next = transitionFirstRun(acc.state, event)

      return { state: next.state, effects: [...acc.effects, ...next.effects] }
    },
    // SAFETY: an empty list; the element type is the effect union the transitions return.
    { state: from, effects: [] as ReturnType<typeof transitionFirstRun>["effects"][number][] },
  )

const filled: FirstRunEvent[] = [
  { type: "clone.opened" },
  { type: "url.changed", url: " https://example.com/a/b.git " },
  { type: "parent.chosen", parent: "/work" },
]

describe("first run clone", () => {
  test("a filled form clones once, with the trimmed address", () => {
    const result = run([...filled, { type: "clone.submitted", attempt: 1 }, { type: "clone.submitted", attempt: 2 }])

    expect(result.effects).toEqual([
      { type: "clone.start", attempt: 1, url: "https://example.com/a/b.git", parent: "/work" },
    ])
    expect(result.state).toMatchObject({ status: "cloning", attempt: 1 })
  })

  test("a form without an address or a folder does not clone", () => {
    expect(selectCanClone(run([{ type: "clone.opened" }]).state)).toBe(false)
    expect(selectCanClone(run([{ type: "clone.opened" }, { type: "url.changed", url: "x" }]).state)).toBe(false)
    expect(run([{ type: "clone.opened" }, { type: "clone.submitted", attempt: 1 }]).effects).toEqual([])
    expect(selectCanClone(run(filled).state)).toBe(true)
  })

  test("a finished clone opens the project and returns to the choice", () => {
    const result = run([...filled, { type: "clone.submitted", attempt: 1 }, { type: "clone.succeeded", attempt: 1, directory: "/work/b" }])

    expect(result.state).toEqual(INITIAL_FIRST_RUN)
    expect(result.effects.at(-1)).toEqual({ type: "project.open", directory: "/work/b" })
  })

  test("a failure goes back to the form with what the user typed, and says why", () => {
    const result = run([...filled, { type: "clone.submitted", attempt: 1 }, { type: "clone.failed", attempt: 1, message: "no such repo" }])

    expect(result.state).toEqual({ status: "form", url: "https://example.com/a/b.git", parent: "/work", error: "no such repo" })
  })

  test("a result of an earlier attempt, or after dispose, changes nothing", () => {
    const cloning = run([...filled, { type: "clone.submitted", attempt: 2 }]).state

    expect(transitionFirstRun(cloning, { type: "clone.succeeded", attempt: 1, directory: "/x" }).state).toBe(cloning)
    expect(transitionFirstRun(cloning, { type: "clone.failed", attempt: 1, message: "late" }).state).toBe(cloning)

    const gone = transitionFirstRun(cloning, { type: "disposed" }).state

    expect(transitionFirstRun(gone, { type: "clone.succeeded", attempt: 2, directory: "/x" })).toEqual({
      state: gone,
      effects: [],
    })
  })

  test("typing clears the last error; back leaves the form", () => {
    const failed: FirstRunState = { status: "form", url: "u", parent: "/p", error: "bad" }

    expect(transitionFirstRun(failed, { type: "url.changed", url: "v" }).state).toEqual({
      status: "form",
      url: "v",
      parent: "/p",
      error: undefined,
    })
    expect(transitionFirstRun(failed, { type: "form.closed" }).state).toEqual(INITIAL_FIRST_RUN)
  })
})
