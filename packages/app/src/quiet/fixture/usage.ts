import type { UsageState } from "../usage/client"

// Sample states of the usage meters, for the Lab and for the tests. Times are relative to `NOW` so the stories read the same
// whenever they are opened. One timestamp for the Lab: 2026-12-08 14:00 local.
export const NOW = new Date(2026, 11, 8, 14, 0, 0).getTime()

const hours = (count: number) => NOW + count * 3_600_000

const base = (partial: Partial<UsageState>): UsageState => ({ rows: [], days: [], sessions: [], today: 0, month: 0, now: NOW, ...partial })

const days = [
  { day: "2026-12-08", cost: 3.42 },
  { day: "2026-12-07", cost: 11.8 },
  { day: "2026-12-06", cost: 0.37 },
  { day: "2026-12-04", cost: 6.05 },
]

const sessions = [
  { sessionID: "ses_a", title: "Fix the tunnel timeout", cost: 2.9, at: hours(-1) },
  { sessionID: "ses_b", title: "Release notes for 0.4.0", cost: 0.52, at: hours(-3) },
  { sessionID: "ses_c", cost: 0.004, at: hours(-26) },
]

const spend = { days, sessions, today: 3.42, month: 21.64 }

const mollyRow = { provider: "molly", state: "ready", windows: [{ provider: "molly", window: "day", unit: "usd", used: 3.42, source: "spend-ledger", updatedAt: NOW }, { provider: "molly", window: "month", unit: "usd", used: 21.64, source: "spend-ledger", updatedAt: NOW }] } as const

const claude = (five: number | undefined, week: number | undefined, resetsFive = hours(4.7), status: "ok" | "warning" | "rejected" = "ok") =>
  ({
    provider: "claude-agent",
    state: "ready",
    windows: [
      ...(five === undefined ? [] : [{ provider: "claude-agent", window: "five_hour", unit: "fraction", used: five, resetsAt: resetsFive, status, source: "sdk-stream", updatedAt: NOW } as const]),
      ...(week === undefined ? [] : [{ provider: "claude-agent", window: "seven_day", unit: "fraction", used: week, resetsAt: hours(96), status: "ok", source: "sdk-stream", updatedAt: NOW } as const]),
    ],
  }) as const

const key = (remaining: number) =>
  ({
    provider: "openrouter",
    state: "ready",
    windows: [
      { provider: "openrouter", window: "key", unit: "usd", used: 50 - remaining, limit: 50, remaining, resetsAt: Date.UTC(2027, 0, 1), status: remaining <= 0 ? "rejected" : "ok", source: "openrouter-key", updatedAt: NOW },
      { provider: "openrouter", window: "day", unit: "usd", used: 1.5, source: "openrouter-key", updatedAt: NOW },
      { provider: "openrouter", window: "month", unit: "usd", used: 50 - remaining, source: "openrouter-key", updatedAt: NOW },
    ],
  }) as const

/** Nothing yet: Claude has not replied, no key is connected, nothing was spent. */
export const noData = (): UsageState => base({ rows: [{ provider: "claude-agent", state: "unknown", note: "unknown until the first reply", windows: [] }, { ...mollyRow, windows: [] }] })

/** Plenty left: 12% of the 5-hour window, 31% of the week, a key with most of its credit. */
export const plenty = (): UsageState => base({ rows: [claude(0.12, 0.31), key(41.2), mollyRow], ...spend })

/** A few hours in: 42% of the 5-hour window, resets this evening. */
export const some = (): UsageState => base({ rows: [claude(0.42, 0.18), key(12.3), mollyRow], ...spend })

/** Almost out: 96% of the 5-hour window, the week at 88%, the key nearly spent. */
export const almostOut = (): UsageState => base({ rows: [claude(0.96, 0.88, hours(2), "warning"), key(1.1), mollyRow], ...spend })

/** The window resets in 14 minutes. */
export const resetsSoon = (): UsageState => base({ rows: [claude(0.83, 0.4, NOW + 14 * 60_000, "warning"), mollyRow], ...spend })

/** The limit itself: 100%, the key refused. */
export const rejected = (): UsageState => base({ rows: [claude(1, 0.6, hours(1.2), "rejected"), key(0), mollyRow], ...spend })

/** The key endpoint did not answer. */
export const keyError = (): UsageState =>
  base({ rows: [claude(0.2, undefined), { provider: "openrouter", state: "error", note: "OpenRouter could not be reached", windows: [] }, mollyRow], ...spend })

/** The same state with one row replaced. */
export const withRow = (state: UsageState, index: number, row: UsageState["rows"][number]): UsageState => ({ ...state, rows: state.rows.map((item, at) => (at === index ? row : item)) })
