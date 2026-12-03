import { describe, expect, test } from "bun:test"
import { inboxEntries, runsToIngest, unreadCount, type RunObservation, type StoredResult } from "./inbox-map"

const words = { done: (name: string) => `${name}: done`, time: (ms: number) => `t${ms}` }

const run = (patch: Partial<RunObservation> = {}): RunObservation => ({
  id: "aut_1",
  name: "Shift ticket triage",
  project: "lumea-app",
  runCount: 4,
  lastRunAt: 1000,
  lastOutcome: "fired",
  lastOutput: "14 handled, 2 need a reply\nTwo clients wrote again after the first answer.",
  ...patch,
})

describe("runsToIngest", () => {
  test("a run after the cursor becomes a result: first line is the title, the rest the body", () => {
    const { items, cursor } = runsToIngest([run()], 500, words)

    expect(items).toEqual([
      {
        key: "aut_1:4",
        title: "14 handled, 2 need a reply",
        source: "Shift ticket triage · t1000",
        project: "lumea-app",
        body: "Two clients wrote again after the first answer.",
        time: 1000,
      },
    ])
    expect(cursor).toBe(1000)
  })

  test("a shell run's exit code line is not the title", () => {
    const item = runsToIngest([run({ lastOutput: "Exit code: 0\nbuild ok\n3 warnings" })], 0, words).items[0]

    expect(item).toMatchObject({ title: "build ok", body: "3 warnings" })
  })

  test("a run that printed nothing but its exit code still says it ran", () => {
    expect(runsToIngest([run({ lastOutput: "Exit code: 0" })], 0, words).items[0]?.title).toBe("Shift ticket triage: done")
  })

  test("a run without output still says it ran", () => {
    expect(runsToIngest([run({ lastOutput: undefined })], 0, words).items[0]?.title).toBe("Shift ticket triage: done")
  })

  test("runs at or before the cursor are not seen again, so a restart adds nothing", () => {
    expect(runsToIngest([run()], 1000, words)).toEqual({ items: [], cursor: 1000 })
  })

  test("a failed run is not a result, but it moves the cursor", () => {
    const result = runsToIngest([run({ lastOutcome: "failed" })], 0, words)

    expect(result.items).toEqual([])
    expect(result.cursor).toBe(1000)
  })

  test.each(["skipped", "disabled", "expired"] as const)("a %s run is not a result", (lastOutcome) => {
    expect(runsToIngest([run({ lastOutcome })], 0, words).items).toEqual([])
  })

  test("a long first line is cut, and the key is the automation and its run count", () => {
    const long = "x".repeat(300)
    const item = runsToIngest([run({ lastOutput: long, runCount: 9 })], 0, words).items[0]

    expect(item?.title.length).toBeLessThanOrEqual(90)
    expect(item?.title.endsWith("…")).toBe(true)
    expect(item?.key).toBe("aut_1:9")
  })
})

describe("inboxEntries", () => {
  const stored = (patch: Partial<StoredResult>): StoredResult => ({
    id: "r1",
    key: "aut_1:1",
    title: "Result",
    source: "Auto · 09:00",
    project: "p",
    body: "Body",
    time: 100,
    read: false,
    ...patch,
  })

  const make = (items: StoredResult[], waiting: { key: string }[] = []) =>
    inboxEntries({
      stored: items,
      waiting: waiting.map((item) => ({ key: item.key, title: `wait ${item.key}`, source: "src", body: "ask", open() {} })),
      words: { new: "New", waiting: "Waiting for you" },
      open() {},
      dismiss() {},
    })

  test("waiting work comes first, then results newest first", () => {
    const entries = make([stored({ id: "old", time: 1 }), stored({ id: "new", time: 9 })], [{ key: "s1" }])

    expect(entries.map((entry) => entry.key)).toEqual(["waiting:s1", "new", "old"])
    expect(entries[0]?.badge).toEqual({ text: "Waiting for you", tone: "accent" })
    expect(entries[0]?.dismiss).toBeUndefined()
  })

  test("an unread result says New and a read one fades", () => {
    const [unread, read] = make([stored({ id: "a", time: 2 }), stored({ id: "b", time: 1, read: true })])

    expect(unread?.badge?.text).toBe("New")
    expect(read?.badge).toBeUndefined()
    expect(unreadCount([unread!, read!])).toBe(1)
  })

  test("opening and dismissing act on the stored result", () => {
    const calls: string[] = []

    const [entry] = inboxEntries({
      stored: [stored({ id: "r9" })],
      waiting: [],
      words: { new: "New", waiting: "Waiting for you" },
      open: (item) => calls.push(`open ${item.id}`),
      dismiss: (item) => calls.push(`dismiss ${item.id}`),
    })

    entry?.open?.()
    entry?.dismiss?.()

    expect(calls).toEqual(["open r9", "dismiss r9"])
  })
})
