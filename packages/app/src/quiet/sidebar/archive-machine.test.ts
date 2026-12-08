import { describe, expect, test } from "bun:test"
import { archiveView, initialArchive, transitionArchive, type ArchiveEvent, type ArchiveRow, type ArchiveState } from "./archive-machine"

const row = (key: string): ArchiveRow => ({ key, title: key, project: "p", archived: 1 })

const run = (state: ArchiveState, ...events: ArchiveEvent[]) =>
  events.reduce<{ state: ArchiveState; effects: unknown[] }>(
    (acc, event) => {
      const next = transitionArchive(acc.state, event)

      return { state: next.state, effects: [...acc.effects, ...next.effects] }
    },
    { state, effects: [] },
  )

describe("archive machine", () => {
  test("folded asks nothing; opening asks once and shows the answer", () => {
    const folded = initialArchive(false)

    expect(folded.effects).toEqual([])
    expect(transitionArchive(folded.state, { type: "refresh" }).state).toBe(folded.state)

    const opened = run(folded.state, { type: "opened" }, { type: "loaded", attempt: 1, rows: [row("a")] })

    expect(opened.effects).toEqual([{ type: "load", attempt: 1 }])
    expect(archiveView(opened.state)).toEqual({ open: true, rows: [row("a")], note: undefined })
  })

  test("an answer to an older ask is dropped, and the list stays while the next one comes", () => {
    const start = run(initialArchive(true).state, { type: "loaded", attempt: 1, rows: [row("a")] }, { type: "refresh" })

    expect(archiveView(start.state).rows).toEqual([row("a")])

    const late = run(start.state, { type: "loaded", attempt: 1, rows: [row("old")] }, { type: "failed", attempt: 1 })

    expect(late.state).toBe(start.state)
    expect(archiveView(run(start.state, { type: "failed", attempt: 2 }).state).note).toBe("failed")
  })

  test("folding while a load is on its way drops its answer, and opening again asks again", () => {
    const state = run(initialArchive(true).state, { type: "closed" }, { type: "loaded", attempt: 1, rows: [row("a")] }, { type: "opened" })

    expect(state.effects).toEqual([{ type: "load", attempt: 2 }])
    expect(archiveView(state.state).note).toBe("loading")
  })

  test("an unarchived row leaves at once, and the last one leaves the empty note", () => {
    const ready = run(initialArchive(true).state, { type: "loaded", attempt: 1, rows: [row("a"), row("b")] }).state
    const after = run(ready, { type: "removed", key: "a" }, { type: "removed", key: "b" }).state

    expect(archiveView(after)).toEqual({ open: true, rows: [], note: "empty" })
    expect(transitionArchive(ready, { type: "removed", key: "zz" }).state).toBe(ready)
  })
})