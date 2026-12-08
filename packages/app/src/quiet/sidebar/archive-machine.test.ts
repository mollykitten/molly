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

    const failed = run(start.state, { type: "failed", attempt: 2 }).state

    expect(archiveView(failed).note).toBe("failed")

    // A refresh after a failure asks again, with nothing to keep on screen.
    const retry = run(failed, { type: "refresh" })

    expect(retry.effects).toEqual([{ type: "load", attempt: 3 }])
    expect(archiveView(retry.state).note).toBe("loading")
  })

  test("folding while a load is on its way cancels it and drops its answer, and opening again asks again", () => {
    const state = run(initialArchive(true).state, { type: "closed" }, { type: "loaded", attempt: 1, rows: [row("a")] }, { type: "opened" })

    expect(state.effects).toEqual([{ type: "cancel" }, { type: "load", attempt: 2 }])
    expect(archiveView(state.state).note).toBe("loading")
  })

  test("an unarchived row leaves at once, and the last one leaves the empty note", () => {
    const ready = run(initialArchive(true).state, { type: "loaded", attempt: 1, rows: [row("a"), row("b")] }).state
    const after = run(ready, { type: "removed", key: "a" }, { type: "removed", key: "b" }).state

    expect(archiveView(after)).toEqual({ open: true, rows: [], note: "empty" })
    expect(transitionArchive(ready, { type: "removed", key: "zz" }).state).toBe(ready)

    // Unarchived elsewhere while the next list is on its way: the row leaves the list kept on screen.
    const loading = run(ready, { type: "refresh" }, { type: "removed", key: "a" }).state

    expect(archiveView(loading).rows).toEqual([row("b")])
    expect(run(loading, { type: "loaded", attempt: 2, rows: [row("b")] }).state.status).toBe("ready")
  })

  test("an unarchive is claimed at once: a second ask for the same row asks nothing, and a failure lets it ask again", () => {
    const ready = run(initialArchive(true).state, { type: "loaded", attempt: 1, rows: [row("a"), row("b")] }).state
    const asked = run(ready, { type: "unarchive", key: "a" }, { type: "unarchive", key: "a" })

    expect(asked.effects).toEqual([{ type: "unarchive", key: "a" }])
    expect(archiveView(asked.state).rows).toEqual([{ ...row("a"), busy: true }, row("b")])

    const failed = run(asked.state, { type: "unarchiveFailed", key: "a" })

    expect(archiveView(failed.state).rows).toEqual([row("a"), row("b")])
    expect(run(failed.state, { type: "unarchive", key: "a" }).effects).toEqual([{ type: "unarchive", key: "a" }])

    // The claim holds while the section is folded, and a success takes the row away.
    const folded = run(asked.state, { type: "closed" }, { type: "unarchive", key: "a" })

    expect(folded.effects).toEqual([])

    const done = run(asked.state, { type: "unarchived", key: "a" }, { type: "unarchive", key: "b" })

    expect(archiveView(done.state).rows).toEqual([{ ...row("b"), busy: true }])
    expect(done.effects).toEqual([{ type: "unarchive", key: "b" }])
  })
})