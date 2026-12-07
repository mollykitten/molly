import { describe, expect, test } from "bun:test"
import { inboxQuiet, inboxRows, inboxSections, type InboxSessionFact, type InboxScreenWords } from "./model"

const fact = (key: string, status: InboxSessionFact["status"], since?: number, extra: Partial<InboxSessionFact> = {}): InboxSessionFact => ({
  key,
  title: `Session ${key}`,
  project: "molly",
  status,
  since,
  updated: 1_000,
  ...extra,
})

const words: InboxScreenWords = {
  approval: "Needs approval",
  input: "Question",
  working: "Running",
  ago: (ms) => `${Math.round(ms / 60_000)} min ago`,
  running: (ms) => `for ${Math.round(ms / 60_000)} min`,
  progress: (done, total) => `${done} of ${total} steps done`,
}

const keys = (rows: readonly { key: string }[]) => rows.map((row) => row.key)

describe("inboxSections", () => {
  test("splits the sessions that ask from those at work and leaves the rest out", () => {
    const sections = inboxSections([
      fact("a", "approval", 10),
      fact("b", "working", 10),
      fact("c", "input", 20),
      fact("d", "done", 10),
      fact("e", "failed", 10),
      fact("f", "ready", 10),
    ])

    expect(keys(sections.waiting)).toEqual(["a", "c"])
    expect(keys(sections.working)).toEqual(["b"])
  })

  test("the session that has waited longest comes first", () => {
    const sections = inboxSections([fact("new", "approval", 300), fact("old", "input", 100), fact("mid", "approval", 200)])

    expect(keys(sections.waiting)).toEqual(["old", "mid", "new"])
  })

  test("the session that started last comes first among those at work", () => {
    const sections = inboxSections([fact("early", "working", 100), fact("late", "working", 300), fact("mid", "working", 200)])

    expect(keys(sections.working)).toEqual(["late", "mid", "early"])
  })

  test("a row keeps its place when the session changes: the order reads when it started, not its last change", () => {
    const before = inboxSections([fact("a", "working", 100, { updated: 5 }), fact("b", "working", 200, { updated: 6 })])
    const after = inboxSections([fact("a", "working", 100, { updated: 9_999 }), fact("b", "working", 200, { updated: 6 })])

    expect(keys(after.working)).toEqual(keys(before.working))
  })

  test("without a start time a session sorts by its last change, and equal times by key", () => {
    const sections = inboxSections([
      fact("z", "approval", undefined, { updated: 50 }),
      fact("y", "approval", 50),
      fact("x", "approval", 10),
    ])

    expect(keys(sections.waiting)).toEqual(["x", "y", "z"])
  })

  test("archived sessions are not listed", () => {
    const sections = inboxSections([fact("a", "approval", 1, { archived: true }), fact("b", "working", 1, { archived: true })])

    expect(sections.waiting).toEqual([])
    expect(sections.working).toEqual([])
  })
})

describe("inboxRows", () => {
  const now = 60 * 60_000

  test("a waiting row says what it waits for and how long ago it asked", () => {
    const rows = inboxRows([fact("a", "approval", now - 5 * 60_000, { ask: "rm -rf dist" }), fact("b", "input", now)], now, words, () => () => {})

    expect(rows.waiting[0]).toMatchObject({ state: "Needs approval", tone: "warn", ask: "rm -rf dist", time: "5 min ago" })
    expect(rows.waiting[1]).toMatchObject({ state: "Question", ask: undefined, time: "0 min ago" })
  })

  test("a running row says how long it has run and how far its plan is", () => {
    const rows = inboxRows(
      [fact("a", "working", now - 18 * 60_000, { ask: "ignored", progress: { done: 3, total: 6, live: true } })],
      now,
      words,
      () => () => {},
    )

    expect(rows.working[0]).toMatchObject({
      state: "Running",
      tone: "accent",
      ask: undefined,
      time: "for 18 min",
      progress: { text: "3/6", label: "3 of 6 steps done" },
    })
  })

  test("opening a row opens its session", () => {
    const opened: string[] = []
    const rows = inboxRows([fact("a", "approval", 1)], now, words, (key) => () => opened.push(key))

    rows.waiting[0]!.open()
    expect(opened).toEqual(["a"])
  })
})

describe("inboxQuiet", () => {
  const results = { unread: 0, items: [], onDismissAll() {} }

  test("is quiet only when every list is empty and loaded", () => {
    expect(inboxQuiet({ loading: false, waiting: [], working: [], results })).toBe(true)
    expect(inboxQuiet({ loading: false, waiting: [], working: [] })).toBe(true)
    expect(inboxQuiet({ loading: true, waiting: [], working: [], results })).toBe(false)
    expect(
      inboxQuiet({ loading: false, waiting: [], working: [], results: { ...results, items: [{ key: "r", title: "r", source: "", body: "", unread: true }] } }),
    ).toBe(false)
  })
})
