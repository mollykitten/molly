import { describe, expect, test } from "bun:test"
import { NOW, almostOut, noData, plenty, some, withRow } from "../fixture/usage"
import { STORAGE_KEY, alertsFor, loadSeen, prune, reachedLevel, saveSeen } from "./alerts"
import type { UsageState } from "./client"

const withFive = (state: UsageState, used: number, resetsAt?: number): UsageState => {
  const patch = resetsAt === undefined ? { used } : { used, resetsAt }

  return {
    ...state,
    rows: state.rows.map((row) =>
      row.provider === "claude-agent" ? { ...row, windows: row.windows.map((window) => (window.window === "five_hour" ? { ...window, ...patch } : window)) } : row,
    ),
  }
}

describe("the levels a share has reached", () => {
  test("none below 80%, the first from 80%, the second from 95%", () => {
    expect([0, 0.79, 0.8, 0.94, 0.95, 1].map(reachedLevel)).toEqual([-1, -1, 0, 0, 1, 1])
  })
})

describe("the warnings a state owes", () => {
  test("nothing for plenty left, no data, or Molly's own spend", () => {
    expect(alertsFor(plenty(), {}, NOW).alerts).toEqual([])
    expect(alertsFor(noData(), {}, NOW).alerts).toEqual([])
  })

  test("one warning per level: 80% speaks once, 95% speaks once more, and neither repeats", () => {
    let seen = {}

    const at = (used: number) => {
      const result = alertsFor(withFive(some(), used), seen, NOW)
      seen = result.seen

      return result.alerts.map((alert) => `${alert.window}:${alert.level}:${alert.percent}`)
    }

    expect(at(0.5)).toEqual([])
    expect(at(0.81)).toEqual(["five_hour:0:81"])
    expect(at(0.83)).toEqual([])
    expect(at(0.96)).toEqual(["five_hour:1:96"])
    expect(at(0.99)).toEqual([])
    expect(at(0.81)).toEqual([])
  })

  test("a jump over both levels warns once, at the higher one, and remembers both", () => {
    const first = alertsFor(withFive(some(), 0.97), {}, NOW)
    expect(first.alerts.map((alert) => alert.level)).toEqual([1])
    expect(alertsFor(withFive(some(), 0.85), first.seen, NOW).alerts).toEqual([])
  })

  test("when the window starts over, the levels count again", () => {
    const first = alertsFor(withFive(some(), 0.9, NOW + 3_600_000), {}, NOW)
    expect(first.alerts).toHaveLength(1)
    const again = alertsFor(withFive(some(), 0.9, NOW + 6 * 3_600_000), first.seen, NOW + 4 * 3_600_000)
    expect(again.alerts.map((alert) => alert.window)).toEqual(["five_hour"])
  })

  test("a key's credit warns like a window, by the share of its limit", () => {
    const result = alertsFor(almostOut(), {}, NOW)
    expect(result.alerts.map((alert) => `${alert.provider}:${alert.window}:${alert.level}`)).toEqual(["claude-agent:five_hour:1", "claude-agent:seven_day:0", "openrouter:key:1"])
  })

  test("a warning with no share still warns, once, at the first level and without a percent", () => {
    const state = withRow(some(), 0, { provider: "claude-agent", state: "ready", windows: [{ provider: "claude-agent", window: "five_hour", unit: "fraction", status: "warning", source: "sdk-stream", updatedAt: NOW }] })
    const first = alertsFor(state, {}, NOW)

    expect(first.alerts.map((alert) => [alert.window, alert.level, alert.percent])).toEqual([["five_hour", 0, undefined]])
    expect(alertsFor(state, first.seen, NOW).alerts).toEqual([])
  })

  test("a reached limit with no share warns at the second level", () => {
    const state = withRow(some(), 0, { provider: "claude-agent", state: "ready", windows: [{ provider: "claude-agent", window: "five_hour", unit: "fraction", status: "rejected", source: "sdk-stream", updatedAt: NOW }] })

    expect(alertsFor(state, {}, NOW).alerts.map((alert) => alert.level)).toEqual([1])
  })

  test("a window with neither a share nor a status cannot warn", () => {
    const state = withRow(some(), 0, { provider: "claude-agent", state: "ready", windows: [{ provider: "claude-agent", window: "five_hour", unit: "fraction", source: "sdk-stream", updatedAt: NOW }] })
    expect(alertsFor(state, {}, NOW).alerts).toEqual([])
  })
})

describe("what is remembered", () => {
  test("a window that started over a day ago is forgotten; the memory has a size", () => {
    const old = `claude-agent:five_hour:${NOW - 2 * 86_400_000}`
    const live = `claude-agent:five_hour:${NOW + 3_600_000}`
    expect(Object.keys(prune({ [old]: 1, [live]: 0, "x:y:none": 0 }, NOW)).sort()).toEqual([live, "x:y:none"].sort())
    const many = Object.fromEntries(Array.from({ length: 150 }, (_, index) => [`p:w:${NOW + index}`, 0]))
    expect(Object.keys(prune(many, NOW))).toHaveLength(100)
  })

  test("storage that is missing, damaged or full is an empty memory, not a failure", () => {
    expect(loadSeen(undefined)).toEqual({})
    expect(loadSeen({ getItem: () => "not json" })).toEqual({})
    expect(loadSeen({ getItem: () => "[1,2]" })).toEqual({})
    expect(loadSeen({ getItem: () => JSON.stringify({ a: 1, b: "x" }) })).toEqual({})
    expect(loadSeen({ getItem: () => JSON.stringify({ a: 1, b: 0 }) })).toEqual({ a: 1, b: 0 })
    expect(() => saveSeen({ a: 1 }, { setItem: () => { throw new Error("full") } })).not.toThrow()
  })

  test("what was announced survives a reload", () => {
    const store = new Map<string, string>()
    const storage = { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => void store.set(key, value) }
    const first = alertsFor(withFive(some(), 0.9), {}, NOW)
    saveSeen(first.seen, storage)
    expect(store.has(STORAGE_KEY)).toBe(true)
    expect(alertsFor(withFive(some(), 0.9), loadSeen(storage), NOW).alerts).toEqual([])
  })
})
