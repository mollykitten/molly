import { describe, expect, test } from "bun:test"
import { UsageClaude } from "./claude"
import { UsageOpenRouter } from "./openrouter"
import { UsageState } from "./state"
import { RoutingSpend } from "../routing/spend"

// 2026-12-08 14:00 UTC.
const NOW = Date.UTC(2026, 11, 8, 14, 0, 0)
const IN_HOURS = (hours: number) => Math.round((NOW + hours * 3_600_000) / 1000)

describe("Claude limits from the SDK's rate_limit_event", () => {
  test("a Unix time in seconds and in milliseconds both become milliseconds", () => {
    expect(UsageClaude.toMillis(1_796_000_000)).toBe(1_796_000_000_000)
    expect(UsageClaude.toMillis(1_796_000_000_000)).toBe(1_796_000_000_000)
  })

  test("a share is a fraction from 0 to 1 and nothing else: no guessing that a bigger number is a percent", () => {
    expect([0, 0.42, 1].map(UsageClaude.toFraction)).toEqual([0, 0.42, 1])
    expect([42, 1.5, -0.1, Number.NaN, Number.POSITIVE_INFINITY].map(UsageClaude.toFraction)).toEqual([undefined, undefined, undefined, undefined, undefined])
  })

  test("a share outside 0 to 1 is left out of the window and reported, and the window keeps its status and reset", () => {
    const invalid: string[] = []
    const [window] = UsageClaude.windowsFromEvent({ status: "allowed_warning", rateLimitType: "five_hour", utilization: 42, resetsAt: IN_HOURS(2) }, NOW, invalid)

    expect(window).toMatchObject({ window: "five_hour", status: "warning", resetsAt: IN_HOURS(2) * 1000 })
    expect(window?.used).toBeUndefined()
    expect(invalid).toEqual(["five_hour: utilization 42 is not a fraction from 0 to 1, left out"])
  })

  test("an allowed_warning with no share is a warning window with no number", () => {
    const windows = UsageClaude.windowsFromEvent({ status: "allowed_warning", rateLimitType: "seven_day" }, NOW)

    expect(windows).toEqual([{ provider: "claude-agent", window: "seven_day", unit: "fraction", status: "warning", source: "sdk-stream", updatedAt: NOW }])
  })

  test("an event with a share, a reset and a window name becomes one window", () => {
    const [window, ...rest] = UsageClaude.windowsFromEvent({ status: "allowed_warning", rateLimitType: "five_hour", utilization: 0.82, resetsAt: IN_HOURS(2) }, NOW)
    expect(rest).toEqual([])
    expect(window).toEqual({
      provider: "claude-agent",
      window: "five_hour",
      unit: "fraction",
      used: 0.82,
      resetsAt: IN_HOURS(2) * 1000,
      status: "warning",
      source: "sdk-stream",
      updatedAt: NOW,
    })
  })

  test("a rejected event without a share is the limit itself", () => {
    expect(UsageClaude.windowsFromEvent({ status: "rejected", rateLimitType: "seven_day", resetsAt: IN_HOURS(30) }, NOW)[0]).toMatchObject({ window: "seven_day", used: 1, status: "rejected" })
  })

  test("an allowed event that says nothing shows nothing", () => {
    expect(UsageClaude.windowsFromEvent({ status: "allowed" }, NOW)).toEqual([])
    expect(UsageClaude.windowsFromEvent({}, NOW)).toEqual([])
  })

  test("an event that does not name its window is the plain subscription window", () => {
    expect(UsageClaude.windowsFromEvent({ status: "allowed_warning", utilization: 0.9 }, NOW)[0]?.window).toBe("subscription")
  })

  test("garbage numbers are ignored, not shown", () => {
    expect(UsageClaude.windowsFromEvent({ status: "allowed", utilization: Number.NaN, resetsAt: Number.POSITIVE_INFINITY }, NOW)).toEqual([])
  })

  // The event as the SDK's CLI sent it in a recorded session (`recordings/controls.jsonl`, line 14): the share lives in
  // `unifiedWindows`, the top level has a status, a reset and a window name only.
  const RECORDED = {
    status: "allowed",
    resetsAt: 1792833000,
    rateLimitType: "five_hour",
    overageStatus: "rejected",
    overageDisabledReason: "org_level_disabled",
    isUsingOverage: false,
    unifiedWindows: { five_hour: { utilization: 0.05, resetsAt: 1792833000 } },
  }

  test("a recorded event: the share comes from unifiedWindows, the reset in seconds becomes milliseconds", () => {
    expect(UsageClaude.windowsFromEvent(RECORDED, NOW)).toEqual([
      { provider: "claude-agent", window: "five_hour", unit: "fraction", used: 0.05, resetsAt: 1_792_833_000_000, status: "ok", source: "sdk-stream", updatedAt: NOW },
    ])
  })

  test("unifiedWindows tells every window it lists, and only the event's own window takes the event's status", () => {
    const windows = UsageClaude.windowsFromEvent(
      { ...RECORDED, status: "allowed_warning", unifiedWindows: { five_hour: { utilization: 0.81, resetsAt: 1792833000 }, seven_day: { utilization: 0.4, resetsAt: 1793200000 } } },
      NOW,
    )
    expect(windows.map((window) => [window.window, window.used, window.status])).toEqual([["five_hour", 0.81, "warning"], ["seven_day", 0.4, undefined]])
  })

  test("before the first event the row says it is unknown until the first reply", () => {
    expect(new UsageClaude.Limits().row(NOW)).toEqual({ provider: "claude-agent", state: "unknown", note: "unknown until the first reply", windows: [] })
  })

  test("windows are kept per kind, in the plan's order, and a later status-only event keeps the share", () => {
    const limits = new UsageClaude.Limits()
    expect(limits.update({ status: "allowed", rateLimitType: "seven_day", utilization: 0.3, resetsAt: IN_HOURS(100) }, NOW)).toBe(true)
    expect(limits.update({ status: "allowed", rateLimitType: "five_hour", utilization: 0.1, resetsAt: IN_HOURS(4) }, NOW)).toBe(true)
    // Same window, same reset, the event carries only a status: the share stays.
    expect(limits.update({ status: "allowed_warning", rateLimitType: "five_hour", resetsAt: IN_HOURS(4) }, NOW + 1000)).toBe(true)
    const row = limits.row(NOW + 1000)
    expect(row.state).toBe("ready")
    expect(row.windows.map((window) => window.window)).toEqual(["five_hour", "seven_day"])
    expect(row.windows[0]).toMatchObject({ used: 0.1, status: "warning" })
    // The same event again changes nothing.
    expect(limits.update({ status: "allowed_warning", rateLimitType: "five_hour", resetsAt: IN_HOURS(4) }, NOW + 1000)).toBe(false)
  })

  test("inside one window a share never goes down: a stale event from a parallel session is ignored", () => {
    const limits = new UsageClaude.Limits()

    limits.update({ status: "allowed", rateLimitType: "five_hour", utilization: 0.6, resetsAt: IN_HOURS(3) }, NOW)
    expect(limits.update({ status: "allowed", rateLimitType: "five_hour", utilization: 0.4, resetsAt: IN_HOURS(3) }, NOW + 1000)).toBe(false)
    expect(limits.row(NOW + 1000).windows[0]).toMatchObject({ used: 0.6 })
    // A higher share still moves it up.
    expect(limits.update({ status: "allowed", rateLimitType: "five_hour", utilization: 0.7, resetsAt: IN_HOURS(3) }, NOW + 2000)).toBe(true)
    expect(limits.row(NOW + 2000).windows[0]).toMatchObject({ used: 0.7 })
  })

  test("a lower share in a window with a later reset time is the new window, not a stale event", () => {
    const limits = new UsageClaude.Limits()

    limits.update({ status: "allowed", rateLimitType: "five_hour", utilization: 0.9, resetsAt: IN_HOURS(1) }, NOW)
    limits.update({ status: "allowed", rateLimitType: "five_hour", utilization: 0.1, resetsAt: IN_HOURS(6) }, NOW + 1000)
    expect(limits.row(NOW + 1000).windows[0]).toMatchObject({ used: 0.1 })
  })

  test("a window that moved to a new reset time starts over instead of keeping the old share", () => {
    const limits = new UsageClaude.Limits()
    limits.update({ status: "allowed", rateLimitType: "five_hour", utilization: 0.9, resetsAt: IN_HOURS(1) }, NOW)
    limits.update({ status: "allowed", rateLimitType: "five_hour", resetsAt: IN_HOURS(6) }, NOW + 2 * 3_600_000)
    expect(limits.row(NOW + 2 * 3_600_000).windows[0]?.used).toBeUndefined()
  })

  test("a window whose reset time has passed is dropped and the row is unknown again", () => {
    const limits = new UsageClaude.Limits()
    limits.update({ status: "allowed", rateLimitType: "five_hour", utilization: 0.5, resetsAt: IN_HOURS(1) }, NOW)
    expect(limits.row(NOW).state).toBe("ready")
    expect(limits.row(NOW + 2 * 3_600_000).state).toBe("unknown")
  })
})

describe("OpenRouter's key endpoint", () => {
  const limited = { data: { label: "sk-or-v1-abc", limit: 50, limit_remaining: 12.3, limit_reset: "monthly", usage: 80, usage_daily: 1.5, usage_monthly: 37.7, is_free_tier: false } }

  test("a key with a limit has what is left, what is spent and when the limit starts over", () => {
    const row = UsageOpenRouter.rowFromKey(limited, NOW)
    expect(row.state).toBe("ready")
    expect(row.windows[0]).toEqual({
      provider: "openrouter",
      window: "key",
      unit: "usd",
      used: 37.7,
      limit: 50,
      remaining: 12.3,
      resetsAt: Date.UTC(2027, 0, 1),
      status: "ok",
      source: "openrouter-key",
      updatedAt: NOW,
    })
    expect(row.windows.map((window) => window.window)).toEqual(["key", "day", "month"])
  })

  test("the row holds no label, no key and nothing else of the answer", () => {
    expect(JSON.stringify(UsageOpenRouter.rowFromKey(limited, NOW))).not.toContain("sk-or")
  })

  test("a key with nothing left is rejected", () => {
    const row = UsageOpenRouter.rowFromKey({ data: { limit: 10, limit_remaining: 0, limit_reset: null } }, NOW)
    expect(row.windows[0]).toMatchObject({ remaining: 0, status: "rejected" })
    expect(row.windows[0]?.resetsAt).toBeUndefined()
  })

  test("a key without a limit has spend only", () => {
    const row = UsageOpenRouter.rowFromKey({ data: { limit: null, limit_remaining: null, usage_daily: 0.4, usage_monthly: 9 } }, NOW)
    expect(row.windows.map((window) => window.window)).toEqual(["day", "month"])
  })

  test("a body that is not the endpoint's is an error row, and a failed ask names no secret", () => {
    expect(UsageOpenRouter.rowFromKey({ nope: 1 }, NOW).state).toBe("error")
    expect(UsageOpenRouter.rowFromKey(null, NOW).state).toBe("error")
    expect(UsageOpenRouter.failedRow(401)).toEqual({ provider: "openrouter", state: "error", note: "OpenRouter refused the key", windows: [] })
    expect(UsageOpenRouter.failedRow(undefined).note).toBe("OpenRouter could not be reached")
    expect(UsageOpenRouter.failedRow(503).note).toBe("OpenRouter answered 503")
  })

  test("a field of the wrong type is skipped, not fatal", () => {
    const row = UsageOpenRouter.rowFromKey({ data: { limit: "50", usage_daily: "x", usage_monthly: 3 } }, NOW)
    expect(row.windows.map((window) => window.window)).toEqual(["month"])
  })

  test("limits start over at UTC midnight, Monday midnight and the first of the month", () => {
    // 2026-12-08 is a Tuesday.
    expect(UsageOpenRouter.nextReset("daily", NOW)).toBe(Date.UTC(2026, 11, 9))
    expect(UsageOpenRouter.nextReset("weekly", NOW)).toBe(Date.UTC(2026, 11, 14))
    expect(UsageOpenRouter.nextReset("monthly", NOW)).toBe(Date.UTC(2027, 0, 1))
    expect(UsageOpenRouter.nextReset("yearly", NOW)).toBeUndefined()
    // A Sunday: the week ends that night.
    expect(UsageOpenRouter.nextReset("weekly", Date.UTC(2026, 11, 13, 10))).toBe(Date.UTC(2026, 11, 14))
  })
})

describe("the usage state", () => {
  const entry = (t: number, cost: number, root: string): RoutingSpend.Entry => ({ t, kind: "session", cost, session: root, root, cumulative: cost })

  test("days newest first, sessions by latest spend, today and month from the ledger", () => {
    const totals = new RoutingSpend.Totals()
    totals.add(entry(NOW - 2 * 86_400_000, 1.25, "ses_a"))
    totals.add(entry(NOW - 3_600_000, 0.5, "ses_b"))
    totals.add(entry(NOW - 1_800_000, 0.25, "ses_b"))
    const state = UsageState.build({ now: NOW, totals, title: (id) => (id === "ses_b" ? "Fix the tunnel" : undefined) })
    expect(state.days.map((day) => day.cost)).toEqual([0.75, 1.25])
    expect(state.sessions.map((session) => session.sessionID)).toEqual(["ses_b", "ses_a"])
    expect(state.sessions[0]).toMatchObject({ title: "Fix the tunnel", cost: 0.75 })
    expect(state.sessions[1]?.title).toBeUndefined()
    expect(state.today).toBe(0.75)
    expect(state.month).toBe(2)
    const molly = state.rows.find((row) => row.provider === "molly")
    expect(molly?.windows.map((window) => window.window)).toEqual(["day", "month"])
  })

  test("a provider with nothing to say has no row", () => {
    const state = UsageState.build({ now: NOW, totals: new RoutingSpend.Totals(), title: () => undefined })
    expect(state.rows.map((row) => row.provider)).toEqual(["molly"])
  })

  test("claude and openrouter rows come first when they are connected", () => {
    const limits = new UsageClaude.Limits()
    const state = UsageState.build({ now: NOW, totals: new RoutingSpend.Totals(), title: () => undefined, claude: limits, openrouter: UsageOpenRouter.failedRow(401) })
    expect(state.rows.map((row) => `${row.provider}:${row.state}`)).toEqual(["claude-agent:unknown", "openrouter:error", "molly:ready"])
  })
})
