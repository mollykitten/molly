export * as UsageClaude from "./claude.js"

import type { MollyUsage } from "@opencode/schema/molly-usage"

/** The id of the Claude Agent provider, which is the id of its row. */
export const PROVIDER = "claude-agent"

/**
 * What Molly reads of the Claude Agent SDK's `rate_limit_event` (`SDKRateLimitInfo`, `@anthropic-ai/claude-agent-sdk`
 * 0.3.x). The SDK sends it, on its own, when the plan's limit information changes; Molly reads nothing else about the
 * plan: no credentials, no usage endpoint of its own. Every field is optional because older and newer CLIs differ.
 */
export interface SdkRateLimitInfo {
  readonly status?: string
  /** A Unix time. The SDK's types do not say seconds or milliseconds, see `toMillis`. */
  readonly resetsAt?: number
  readonly rateLimitType?: string
  /** The share of the window that is used. The Python SDK's docs say 0.0 to 1.0, see `toFraction`. */
  readonly utilization?: number
  /**
   * Not in the SDK's types, but in the events it sends (recorded in `packages/core/test/plugin/provider/claude-agent/
   * fixtures/recordings/`): one entry per window with its own share and reset, so one event tells every window.
   */
  readonly unifiedWindows?: Readonly<Record<string, { readonly utilization?: number; readonly resetsAt?: number } | undefined>>
}

/** A Unix time in seconds (the CLI's habit) or milliseconds, as milliseconds. Nothing below year 5138 is a second count in ms. */
export const toMillis = (time: number): number => (time < 1e11 ? time * 1000 : time)

/** A fraction from 0 to 1. A number above 1 is read as a percent, since 1.0 is the top of a fraction and 1 percent is rare. */
export const toFraction = (utilization: number): number => Math.min(1, Math.max(0, utilization > 1 ? utilization / 100 : utilization))

const STATUS: Record<string, MollyUsage.Status> = { allowed: "ok", allowed_warning: "warning", rejected: "rejected" }

/** The window name Molly uses when the event does not say which window it is about. */
export const UNNAMED = "subscription"

const finite = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined)

const meter = (name: string, share: number | undefined, reset: number | undefined, status: MollyUsage.Status | undefined, now: number): MollyUsage.Window | undefined => {
  const used = share !== undefined ? toFraction(share) : status === "rejected" ? 1 : undefined
  if (used === undefined && reset === undefined && status !== "warning") return undefined
  return {
    provider: PROVIDER,
    window: name,
    unit: "fraction",
    ...(used !== undefined ? { used } : {}),
    ...(reset !== undefined ? { resetsAt: toMillis(reset) } : {}),
    ...(status !== undefined ? { status } : {}),
    source: "sdk-stream",
    updatedAt: now,
  }
}

/**
 * The windows one event tells about. The event's own `rateLimitType` window takes the event's status, share and reset;
 * `unifiedWindows` adds every window the CLI listed with its own share and reset. An event that says nothing a meter
 * could show (no share, no reset, an allowed status) tells nothing. A `rejected` event with no share is the limit
 * itself: 100%.
 */
export function windowsFromEvent(info: SdkRateLimitInfo, now: number): MollyUsage.Window[] {
  const status = info.status === undefined ? undefined : STATUS[info.status]
  const named = info.rateLimitType && info.rateLimitType !== "" ? info.rateLimitType : UNNAMED
  const windows = new Map<string, MollyUsage.Window>()
  const own = meter(named, finite(info.utilization), finite(info.resetsAt), status, now)
  if (own) windows.set(named, own)
  for (const [name, entry] of Object.entries(info.unifiedWindows ?? {})) {
    if (!entry) continue
    // The event's status is about its own window; the others have shares only.
    const listed = meter(name, finite(entry.utilization), finite(entry.resetsAt), name === named ? status : undefined, now)
    if (listed) windows.set(name, { ...windows.get(name), ...listed })
  }
  return [...windows.values()]
}

/**
 * The last window of each kind that Claude has reported. The SDK sends one event per window that changed, so the
 * five-hour and the weekly one arrive separately and each stays until it is replaced or its reset time has passed:
 * a number from before a reset says nothing about the new window, so it is dropped, not shown as stale.
 */
export class Limits {
  private readonly windows = new Map<string, MollyUsage.Window>()

  /** Takes one event. Returns true when a window changed, so the caller can tell the windows. */
  update(info: SdkRateLimitInfo, now: number): boolean {
    let changed = false
    for (const next of windowsFromEvent(info, now)) {
      const before = this.windows.get(next.window)
      // A later event for the same window may say less (a status only): what it does not say stays from the one before,
      // unless the window itself has moved on to a new reset time.
      const sameWindow = before !== undefined && (next.resetsAt === undefined || before.resetsAt === undefined || next.resetsAt === before.resetsAt)
      const merged: MollyUsage.Window = sameWindow ? { ...before, ...next, updatedAt: before.updatedAt } : next
      const different = !before || JSON.stringify(before) !== JSON.stringify(merged)
      // updatedAt moves only with a change: the same event again must not look like news.
      this.windows.set(next.window, different ? { ...merged, updatedAt: now } : before)
      changed ||= different
    }
    return changed
  }

  /** The windows whose reset time has not passed, in the order the plan lists them (five hours, then the weeks). */
  current(now: number): MollyUsage.Window[] {
    const order = ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet", "seven_day_overage_included", "overage", UNNAMED]
    const live = [...this.windows.values()].filter((window) => window.resetsAt === undefined || window.resetsAt > now)
    const rank = (name: string) => (order.indexOf(name) === -1 ? order.length : order.indexOf(name))
    return live.toSorted((a, b) => rank(a.window) - rank(b.window) || a.window.localeCompare(b.window))
  }

  /** Forgets everything. For tests; a running server never needs it. */
  clear() {
    this.windows.clear()
  }

  row(now: number): MollyUsage.Row {
    const windows = this.current(now)
    return windows.length > 0
      ? { provider: PROVIDER, state: "ready", windows }
      : { provider: PROVIDER, state: "unknown", note: "unknown until the first reply", windows: [] }
  }
}
