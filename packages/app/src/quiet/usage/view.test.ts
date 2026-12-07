import { describe, expect, test } from "bun:test"
import { dict } from "@/runtime/i18n/en"
import { NOW, almostOut, keyError, noData, plenty, rejected, resetsSoon, some, withRow } from "../fixture/usage"
import { barShareOf, levelOf, levelOfWindow, lineOf, metersOf, money, percentOf, providerName, quietRows, resetOf, resetText, shareOf, windowLabel, type Clock, type Translate } from "./view"

// The English strings with their placeholders filled, the way the app's translator does it.
const t: Translate = (key, params = {}) => {
  // SAFETY: the English dictionary is a flat object of strings; a key it lacks is the failure this throws on.
  const text = (dict as Record<string, string>)[key]

  if (text === undefined) throw new Error(`missing string ${key}`)

  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name]))
}

const clock: Clock = {
  time: (ms) => {
    const date = new Date(ms)

    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`
  },
  day: (ms) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(ms).getDay()]!,
}

const dollars = (amount: number) => `$${amount.toFixed(2)}`

const row = (state: ReturnType<typeof some>, provider: string) => state.rows.find((item) => item.provider === provider)!

const line = (state: ReturnType<typeof some>, provider: string) => lineOf({ row: row(state, provider), now: NOW, t, clock, money: dollars })

describe("the warning levels", () => {
  test("ok below 80%, warn from 80%, high from 95%", () => {
    expect([0, 0.79, 0.8, 0.94, 0.95, 1].map(levelOf)).toEqual(["ok", "ok", "warn", "warn", "high", "high"])
  })

  test("a percent is whole and held between 0 and 100", () => {
    expect([0.004, 0.425, 1, 1.7, -3].map(percentOf)).toEqual([0, 43, 100, 100, 0])
  })
})

describe("how a window's share is read", () => {
  test("a fraction is its own share; dollars are the share of the limit; no limit, no share", () => {
    expect(shareOf({ provider: "claude-agent", window: "five_hour", unit: "fraction", used: 0.42, source: "sdk-stream", updatedAt: 0 })).toBe(0.42)
    expect(shareOf({ provider: "openrouter", window: "key", unit: "usd", used: 12, limit: 48, source: "openrouter-key", updatedAt: 0 })).toBe(0.25)
    expect(shareOf({ provider: "openrouter", window: "month", unit: "usd", used: 12, source: "openrouter-key", updatedAt: 0 })).toBeUndefined()
    expect(shareOf({ provider: "claude-agent", window: "five_hour", unit: "fraction", source: "sdk-stream", updatedAt: 0 })).toBeUndefined()
  })
})

describe("when a window starts over", () => {
  test("under an hour it is minutes, at least one", () => {
    expect(resetOf(NOW + 14 * 60_000, NOW, clock)).toEqual({ kind: "minutes", minutes: 14 })
    expect(resetOf(NOW + 5_000, NOW, clock)).toEqual({ kind: "minutes", minutes: 1 })
    expect(resetOf(NOW + 59 * 60_000, NOW, clock)).toEqual({ kind: "minutes", minutes: 59 })
    // An hour or more is a time of day, even when it is the same hour's remainder rounded up.
    expect(resetOf(NOW + 60 * 60_000, NOW, clock)).toEqual({ kind: "time", time: "15:00" })
  })

  test("later today it is a clock time", () => {
    // 14:00 now; 18:40 the same day.
    expect(resetOf(new Date(2026, 11, 8, 18, 40).getTime(), NOW, clock)).toEqual({ kind: "time", time: "18:40" })
  })

  test("another day it is the day and the time", () => {
    // 2026-12-14 is a Monday.
    expect(resetOf(new Date(2026, 11, 14, 9, 0).getTime(), NOW, clock)).toEqual({ kind: "later", day: "Mon", time: "09:00" })
    // Past midnight, the next day, even within 24 hours.
    expect(resetOf(new Date(2026, 11, 9, 1, 15).getTime(), NOW, clock)).toEqual({ kind: "later", day: "Wed", time: "01:15" })
  })

  test("a time that has passed, or none, says nothing", () => {
    expect(resetOf(NOW - 1, NOW, clock)).toBeUndefined()
    expect(resetOf(NOW, NOW, clock)).toBeUndefined()
    expect(resetOf(undefined, NOW, clock)).toBeUndefined()
  })

  test("the fragment reads in a sentence", () => {
    expect(resetText({ kind: "minutes", minutes: 14 }, t)).toBe("in 14 min")
    expect(resetText({ kind: "time", time: "18:40" }, t)).toBe("18:40")
    expect(resetText({ kind: "later", day: "Mon", time: "09:00" }, t)).toBe("Mon 09:00")
    expect(resetText(undefined, t)).toBeUndefined()
  })
})

describe("the line under a provider in the model picker", () => {
  test("Claude: the share, the window and when it resets", () => {
    // `some`: 42% of the 5-hour window, the reset 4.7 hours away, which is 18:42 on the same day.
    expect(line(some(), "claude-agent")).toBe("42% of 5-hour window, resets 18:42")
  })

  test("Claude names the window closest to its limit, not the first one", () => {
    const base = almostOut()
    const claude = base.rows[0]!
    const state = withRow(base, 0, { ...claude, windows: [{ ...claude.windows[0]!, used: 0.2 }, { ...claude.windows[1]!, used: 0.9 }] })
    expect(line(state, "claude-agent")).toContain("90% of 7-day window")
  })

  test("a window that resets in minutes says so", () => {
    expect(line(resetsSoon(), "claude-agent")).toBe("83% of 5-hour window, resets in 14 min")
  })

  test("before the first reply it says it does not know", () => {
    expect(line(noData(), "claude-agent")).toBe("unknown until the first reply")
  })

  test("OpenRouter: what is left of the key's credit", () => {
    expect(line(some(), "openrouter")).toBe("$12.30 left")
    expect(line(rejected(), "openrouter")).toBe("$0.00 left")
  })

  test("a key without a limit says what it spent", () => {
    const base = some()
    const state = withRow(base, 1, { ...base.rows[1]!, windows: base.rows[1]!.windows.filter((window) => window.window !== "key") })
    expect(line(state, "openrouter")).toBe("$1.50 spent today, UTC")
  })

  test("a window that only has a status still speaks: close to the limit, or reached", () => {
    const base = noData()
    const only = (status: "warning" | "rejected") => ({ ...base.rows[0]!, state: "ready" as const, windows: [{ provider: "claude-agent", window: "five_hour", unit: "fraction" as const, status, source: "sdk-stream" as const, updatedAt: NOW }] })

    expect(line(withRow(base, 0, only("warning")), "claude-agent")).toBe("5-hour window: close to the limit")
    expect(line(withRow(base, 0, only("rejected")), "claude-agent")).toBe("5-hour window: limit reached")
  })

  test("a key that could not be asked says so, without the reason", () => {
    expect(line(keyError(), "openrouter")).toBe("usage unavailable")
  })

  test("a row without meters says nothing", () => {
    expect(lineOf({ row: { provider: "openrouter", state: "ready", windows: [] }, now: NOW, t, clock, money: dollars })).toBeUndefined()
  })
})

describe("the bars of the Settings page", () => {
  test("every window with a share is a bar, in the server's order, with its level", () => {
    const bars = metersOf(almostOut(), NOW, t, clock, dollars)
    expect(bars.map((bar) => [bar.key, bar.percent, bar.level])).toEqual([
      ["claude-agent:five_hour", 96, "high"],
      ["claude-agent:seven_day", 88, "warn"],
      ["openrouter:key", 98, "high"],
    ])
    expect(bars[0]).toMatchObject({ title: "Claude · 5-hour window", left: "96% used", right: "Resets 16:00" })
    expect(bars[2]).toMatchObject({ title: "OpenRouter · Key limit", left: "$48.90 of $50.00 used", right: "$1.10 left" })
  })

  test("a window with only a status is a bar at its meaning, and says it in words", () => {
    const base = noData()
    const only = (status: "warning" | "rejected") => ({ ...base.rows[0]!, state: "ready" as const, windows: [{ provider: "claude-agent", window: "five_hour", unit: "fraction" as const, status, source: "sdk-stream" as const, updatedAt: NOW }] })
    const warn = metersOf(withRow(base, 0, only("warning")), NOW, t, clock, dollars)[0]!
    const full = metersOf(withRow(base, 0, only("rejected")), NOW, t, clock, dollars)[0]!

    expect([warn.percent, warn.level, warn.left, warn.valueText]).toEqual([80, "warn", "Close to the limit", "Close to the limit"])
    expect([full.percent, full.level, full.left, full.valueText]).toEqual([100, "high", "Limit reached", "Limit reached"])
  })

  test("the value text for a screen reader carries the level, not only the color", () => {
    const bars = metersOf(almostOut(), NOW, t, clock, dollars)

    expect(bars[0]!.valueText).toBe("96% used, Resets 16:00, almost out")
    expect(bars[1]!.valueText).toContain("close to the limit")
    expect(metersOf(plenty(), NOW, t, clock, dollars)[0]!.valueText).not.toMatch(/limit|out/)
  })

  test("the level is the worse of the share and the status", () => {
    const window = { provider: "claude-agent", window: "five_hour", unit: "fraction" as const, used: 0.3, source: "sdk-stream" as const, updatedAt: NOW }

    expect(levelOfWindow(window)).toBe("ok")
    expect(levelOfWindow({ ...window, status: "warning" })).toBe("warn")
    expect(levelOfWindow({ ...window, used: 0.97, status: "warning" })).toBe("high")
    expect(levelOfWindow({ ...window, status: "rejected" })).toBe("high")
    expect(barShareOf({ ...window, used: undefined })).toBeUndefined()
  })

  test("spend-only windows and Molly's own meters are not bars", () => {
    expect(metersOf(plenty(), NOW, t, clock, dollars).map((bar) => bar.key)).toEqual(["claude-agent:five_hour", "claude-agent:seven_day", "openrouter:key"])
  })

  test("a provider with nothing to draw is listed as quiet: unknown, or an error", () => {
    expect(quietRows(noData()).map((item) => item.provider)).toEqual(["claude-agent"])
    expect(quietRows(keyError()).map((item) => `${item.provider}:${item.state}`)).toEqual(["openrouter:error"])
    expect(quietRows(plenty())).toEqual([])
  })
})

describe("words", () => {
  test("a window the app does not know is named by its id", () => {
    expect(windowLabel("five_hour", t)).toBe("5-hour window")
    expect(windowLabel("seven_day_haiku", t)).toBe("seven day haiku")
  })

  test("provider names, and dollars under a cent", () => {
    expect([providerName("claude-agent"), providerName("openrouter"), providerName("codex")]).toEqual(["Claude", "OpenRouter", "codex"])
    expect(money(0.004, dollars)).toBe("<$0.01")
    expect(money(0, dollars)).toBe("$0.00")
    expect(money(3.4, dollars)).toBe("$3.40")
  })
})
