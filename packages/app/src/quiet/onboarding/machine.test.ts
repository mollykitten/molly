import { describe, expect, test } from "bun:test"
import { DEFAULT_MODE, STEPS, completed, initial, isFirst, isLast, progress, stepOf, transition, type Event, type State } from "./machine"

const run = (events: Event[], from: State = initial()) => events.reduce(transition, from)

describe("onboarding machine", () => {
  test("starts on the welcome screen with the safe mode and the visited trail of one", () => {
    const state = initial()
    expect(stepOf(state)).toBe("welcome")
    expect(state).toMatchObject({ status: "running", mode: DEFAULT_MODE, skipped: [], visited: ["welcome"], theme: "system" })
    expect(DEFAULT_MODE).toBe("manual")
    expect(isFirst(state)).toBe(true)
    expect(progress(state)).toEqual({ position: 1, total: 7 })
  })

  test("next walks the seven steps in order, and next on the last one finishes", () => {
    let state = initial()

    for (const step of STEPS.slice(1)) {
      state = transition(state, { type: "next" })
      expect(stepOf(state)).toBe(step)
    }

    expect(isLast(state)).toBe(true)
    expect(transition(state, { type: "next" }).status).toBe("finished")
  })

  test("back goes up but never below the first step", () => {
    expect(stepOf(run([{ type: "next" }, { type: "next" }, { type: "back" }]))).toBe("models")
    expect(stepOf(run([{ type: "back" }]))).toBe("welcome")
  })

  test("skip leaves a step as it is, remembers it, and moves on; the welcome screen has nothing to skip", () => {
    const state = run([{ type: "next" }, { type: "skip" }])
    expect(stepOf(state)).toBe("folders")
    expect(state.skipped).toEqual(["models"])
    expect(stepOf(run([{ type: "skip" }]))).toBe("welcome")
    // coming back to a skipped step and pressing Next takes it off the skipped list's meaning: it was visited and is not skipped again
    expect(run([{ type: "next" }, { type: "skip" }, { type: "back" }, { type: "next" }]).skipped).toEqual(["models"])
  })

  test("skip on the last step finishes", () => {
    const state = run([{ type: "goto", step: "import" }, { type: "skip" }])
    expect(state.status).toBe("finished")
    expect(state.skipped).toEqual(["import"])
  })

  test("skip all ends it at once, from any step; nothing moves after it ended", () => {
    const ended = run([{ type: "next" }, { type: "skipAll" }])
    expect(ended.status).toBe("skipped")
    expect(transition(ended, { type: "next" })).toBe(ended)
    expect(transition(ended, { type: "back" })).toBe(ended)
  })

  test("goto jumps to a step and records it as visited", () => {
    const state = run([{ type: "goto", step: "theme" }])
    expect(stepOf(state)).toBe("theme")
    expect(state.visited).toEqual(["welcome", "theme"])
  })

  test("the mode and the theme are decisions that stay while the person moves", () => {
    const state = run([{ type: "mode", mode: "plan" }, { type: "theme", theme: "dark" }, { type: "next" }, { type: "back" }])
    expect(state).toMatchObject({ mode: "plan", theme: "dark" })
  })

  test("completed lists steps that were passed without skipping", () => {
    const state = run([{ type: "next" }, { type: "skip" }, { type: "next" }])
    expect(completed(state)).toEqual(["welcome", "folders"])
  })
})
