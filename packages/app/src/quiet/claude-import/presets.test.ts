import { describe, expect, test } from "bun:test"
import { PRESETS_CLOSED, presetsTransition, type PresetsEvent, type PresetsPhase } from "./presets"
import { presets } from "../environments/fixture"

function run(events: PresetsEvent[], from: PresetsPhase = PRESETS_CLOSED) {
  let state = from
  const effects: unknown[] = []

  for (const event of events) {
    const step = presetsTransition(state, event)

    state = step.state
    effects.push(...step.effects)
  }

  return { state, effects }
}

const [work, docs, old] = presets.presets

/** The keys ticked, or none when there is no list to tick on. */
const ticked = (state: PresetsPhase) => (state.type === "ready" ? state.selection : new Set<string>())

const loaded = () => run([{ type: "load" }, { type: "loaded", attempt: 1, presets }]).state

describe("the presets tab", () => {
  test("nothing is read until the tab opens, and opening twice reads once", () => {
    const { state, effects } = run([{ type: "load" }, { type: "load" }])

    expect(state).toMatchObject({ type: "loading", attempt: 1 })
    expect(effects).toEqual([{ type: "presets", attempt: 1 }])
  })

  test("they arrive with nothing ticked", () => {
    expect(loaded()).toMatchObject({ type: "ready" })
    expect(ticked(loaded()).size).toBe(0)
  })

  test("a preset with a problem cannot be ticked", () => {
    const state = run([{ type: "toggle", preset: old! }], loaded()).state

    expect(ticked(state).size).toBe(0)
  })

  test("Import sends the ticked keys in the order they are listed, and the outcome counts them", () => {
    const { state, effects } = run([{ type: "toggle", preset: docs! }, { type: "toggle", preset: work! }, { type: "import" }], loaded())

    expect(effects.at(-1)).toEqual({ type: "import", attempt: 2, keys: [work!.key, docs!.key] })

    const done = run([{ type: "imported", attempt: 2, result: { imported: [], skipped: [{ key: docs!.key, name: "Docs site", reason: "Taken." }] } }], state).state

    expect(done).toMatchObject({ type: "done", imported: 0, skipped: [{ name: "Docs site", reason: "Taken." }] })
  })

  test("with nothing ticked Import asks for nothing", () => {
    expect(run([{ type: "import" }], loaded()).effects).toEqual([])
  })

  test("a failed import keeps the ticks; a late answer from before closing is dropped", () => {
    const importing = run([{ type: "toggle", preset: work! }, { type: "import" }], loaded()).state
    const failed = run([{ type: "import.failed", attempt: 2, reason: "locked" }], importing).state

    expect(failed).toMatchObject({ type: "ready", error: "locked" })
    expect(ticked(failed).has(work!.key)).toBe(true)

    const closed = run([{ type: "close" }, { type: "loaded", attempt: 1, presets }], PRESETS_CLOSED)

    expect(closed.state.type).toBe("idle")
    expect(run([{ type: "load" }, { type: "close" }, { type: "load" }, { type: "loaded", attempt: 1, presets }]).state.type).toBe("loading")
  })

  test("a failed read can be tried again", () => {
    const { state, effects } = run([{ type: "load" }, { type: "load.failed", attempt: 1, reason: "no file" }, { type: "again" }])

    expect(state).toMatchObject({ type: "loading", attempt: 2 })
    expect(effects.at(-1)).toEqual({ type: "presets", attempt: 2 })
  })
})
