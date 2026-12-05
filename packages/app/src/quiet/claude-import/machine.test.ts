import { describe, expect, test } from "bun:test"
import { CLOSED, errorOf, failureOf, isBusy, isLoading, scanOf, selectionOf, transition, type Event, type Phase } from "./machine"
import { bridge, filesystem, linear, postgres, reviewer, scan, scout, triage } from "./fixture"
import { NOTHING, count } from "./view"

// The events the way the driver sends them; a test replays a sequence and keeps the effects it was asked for.
function run(events: Event[], from: Phase = CLOSED) {
  let state = from
  const effects: unknown[] = []

  for (const event of events) {
    const step = transition(state, event)

    state = step.state
    effects.push(...step.effects)
  }

  return { state, effects }
}

const opened = (): Phase => run([{ type: "open" }, { type: "scanned", attempt: 1, scan }]).state

describe("opening", () => {
  test("nothing is read until it opens, and opening asks for one scan", () => {
    expect(CLOSED.type).toBe("idle")

    const { state, effects } = run([{ type: "open" }])

    expect(state).toMatchObject({ type: "scanning", attempt: 1 })
    expect(effects).toEqual([{ type: "scan", attempt: 1 }])
  })

  test("a second open while it is open asks for nothing", () => {
    const { effects } = run([{ type: "open" }, { type: "open" }])

    expect(effects).toHaveLength(1)
  })

  test("the answer makes it ready, with nothing ticked", () => {
    const state = opened()

    expect(state.type).toBe("ready")
    expect(count(selectionOf(state))).toBe(0)
    expect(scanOf(state)).toBe(scan)
  })

  test("a failed first read is a failure with its reason, and Try again reads once more", () => {
    const { state, effects } = run([{ type: "open" }, { type: "scan.failed", attempt: 1, reason: "no rpc" }, { type: "rescan" }])

    expect(state).toMatchObject({ type: "scanning", attempt: 2 })
    expect(effects).toEqual([
      { type: "scan", attempt: 1 },
      { type: "scan", attempt: 2 },
    ])
    expect(failureOf(run([{ type: "open" }, { type: "scan.failed", attempt: 1, reason: "no rpc" }]).state)).toBe("no rpc")
  })

  test("the screen is loading before the first answer and not after", () => {
    expect(isLoading(CLOSED)).toBe(true)
    expect(isLoading(run([{ type: "open" }]).state)).toBe(true)
    expect(isLoading(opened())).toBe(false)
  })
})

describe("stale answers", () => {
  test("an answer to a scan from before it was closed and opened again is dropped", () => {
    const { state } = run([{ type: "open" }, { type: "close" }, { type: "open" }, { type: "scanned", attempt: 1, scan }])

    expect(state).toMatchObject({ type: "scanning" })
    expect(state.attempt).toBeGreaterThan(1)
  })

  test("an answer after it was closed changes nothing", () => {
    const { state } = run([{ type: "open" }, { type: "close" }, { type: "scanned", attempt: 1, scan }])

    expect(state.type).toBe("idle")
  })

  test("only the last of two scans counts", () => {
    const state = run([{ type: "rescan" }, { type: "scanned", attempt: 2, scan }, { type: "rescan" }], opened()).state

    expect(state).toMatchObject({ type: "scanning", attempt: 3 })

    const late = transition(state, { type: "scanned", attempt: 2, scan: { ...scan, items: [] } }).state

    expect(late).toBe(state)
  })
})

describe("ticking", () => {
  test("a tick, an action and select all go through the view model, and do nothing outside a ready list", () => {
    const state = run([{ type: "toggle", item: reviewer }, { type: "toggle", item: scout }], opened()).state

    expect(selectionOf(state).picked).toEqual({ [reviewer.key]: "import", [scout.key]: "keep-both" })

    const replaced = run([{ type: "action", item: scout, action: "replace" }], state).state

    // a built-in agent is never replaced: asking for it changes nothing
    expect(selectionOf(replaced).picked[scout.key]).toBe("keep-both")
    expect(run([{ type: "toggle", item: reviewer }], CLOSED).state).toBe(CLOSED)
  })

  test("an item that cannot be ticked leaves the state as it was", () => {
    const state = opened()

    expect(transition(state, { type: "toggle", item: bridge }).state).toBe(state)
    expect(transition(state, { type: "toggle", item: triage }).state).toBe(state)
  })

  test("a scan again keeps the ticks of items that are still there and drops the rest", () => {
    const ticked = run([{ type: "toggle", item: reviewer }, { type: "toggle", item: filesystem }], opened()).state
    const without = { ...scan, items: scan.items.filter((entry) => entry.key !== filesystem.key) }
    const state = run([{ type: "rescan" }, { type: "scanned", attempt: 2, scan: without }], ticked).state

    expect(Object.keys(selectionOf(state).picked)).toEqual([reviewer.key])
  })

  test("a scan again that fails keeps the list and the ticks and says why", () => {
    const ticked = run([{ type: "toggle", item: reviewer }], opened()).state
    const state = run([{ type: "rescan" }, { type: "scan.failed", attempt: 2, reason: "gone" }], ticked).state

    expect(state.type).toBe("ready")
    expect(errorOf(state)).toBe("gone")
    expect(count(selectionOf(state))).toBe(1)
    expect(errorOf(run([{ type: "dismiss" }], state).state)).toBeUndefined()
  })
})

describe("applying", () => {
  const withTicks = () => run([{ type: "toggle", item: reviewer }, { type: "toggle", item: postgres }], opened()).state

  test("with nothing ticked there is nothing to apply", () => {
    const { effects } = run([{ type: "apply" }], opened())

    expect(effects).toEqual([])
  })

  test("it sends each ticked item with the hash the screen showed", () => {
    const { state, effects } = run([{ type: "apply" }], withTicks())

    expect(state).toMatchObject({ type: "applying" })
    expect(isBusy(state)).toBe(true)
    expect(effects).toEqual([
      {
        type: "apply",
        attempt: state.attempt,
        choices: [
          { key: reviewer.key, hash: reviewer.hash, action: "import" },
          { key: postgres.key, hash: postgres.hash, action: "import" },
        ],
      },
    ])
  })

  test("a second Import while it works asks for nothing, and ticks wait", () => {
    const applying = run([{ type: "apply" }], withTicks()).state
    const again = run([{ type: "apply" }, { type: "toggle", item: linear }], applying)

    expect(again.effects).toEqual([])
    expect(again.state).toBe(applying)
  })

  test("the report arrives, and the list is read again behind it", () => {
    const applying = run([{ type: "apply" }], withTicks()).state
    const attempt = applying.attempt
    const report = { imported: [], skipped: [] }
    const { state, effects } = run([{ type: "applied", attempt, report }], applying)

    expect(state).toMatchObject({ type: "report", report })
    expect(effects).toEqual([{ type: "scan", attempt: attempt + 1 }])

    const fresh = run([{ type: "scanned", attempt: attempt + 1, scan }], state).state

    expect(fresh).toMatchObject({ type: "report", scan })
  })

  test("a failed read behind the report does not take the report away, and Import more reads again", () => {
    const applying = run([{ type: "apply" }], withTicks()).state
    const attempt = applying.attempt
    const reported = run([{ type: "applied", attempt, report: { imported: [], skipped: [] } }, { type: "scan.failed", attempt: attempt + 1, reason: "x" }], applying)

    expect(reported.state.type).toBe("report")

    const more = run([{ type: "more" }], reported.state)

    expect(more.state.type).toBe("scanning")
    expect(more.effects).toEqual([{ type: "scan", attempt: attempt + 2 }])
  })

  test("Import more with a fresh list goes straight to it, with nothing ticked", () => {
    const applying = run([{ type: "apply" }], withTicks()).state
    const attempt = applying.attempt

    const state = run(
      [
        { type: "applied", attempt, report: { imported: [], skipped: [] } },
        { type: "scanned", attempt: attempt + 1, scan },
        { type: "more" },
      ],
      applying,
    ).state

    expect(state.type).toBe("ready")
    expect(count(selectionOf(state))).toBe(0)
  })

  test("a failed apply keeps the list and the ticks, with the reason", () => {
    const applying = run([{ type: "apply" }], withTicks()).state
    const attempt = applying.attempt
    const state = run([{ type: "apply.failed", attempt, reason: "disk full" }], applying).state

    expect(state.type).toBe("ready")
    expect(errorOf(state)).toBe("disk full")
    expect(count(selectionOf(state))).toBe(2)
  })

  test("an answer of an apply that is not the current one is dropped", () => {
    const applying = run([{ type: "apply" }], withTicks()).state
    const state = transition(applying, { type: "applied", attempt: 99, report: { imported: [], skipped: [] } }).state

    expect(state).toBe(applying)
  })
})

describe("closing", () => {
  test("it forgets the ticks and the list; the next opening reads again", () => {
    const state = run([{ type: "toggle", item: reviewer }, { type: "close" }], opened()).state

    expect(state.type).toBe("idle")
    expect(selectionOf(state)).toBe(NOTHING)
    expect(scanOf(state)).toBeUndefined()
  })
})
