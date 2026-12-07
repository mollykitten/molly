import { Option, Schema } from "effect"
import { MollyUsage } from "@opencode/schema/molly-usage"
import type { UsageState } from "./client"
import { percentOf, shareOf } from "./view"

// The warnings at 80% and 95% of a window: one per level per window. A window is told apart by its provider, its name and its
// reset time, so when it starts over (a new reset time) the levels count again. What has been announced is kept by the window
// (`Seen`), so a reload does not repeat a warning.

export type Alert = {
  /** The window's identity: provider, name and reset time. */
  readonly key: string
  readonly provider: string
  readonly window: string
  /** `0` is the first warning level (80%), `1` the second (95%). */
  readonly level: number
  /** The share in whole percent, or undefined when the source only said the window is close to its limit. */
  readonly percent?: number | undefined
  readonly unit: "fraction" | "usd"
  readonly resetsAt?: number | undefined
}

/** The highest level announced for each window. */
export type Seen = Readonly<Record<string, number>>

const MAX_SEEN = 100

const DAY = 86_400_000

const keyOf = (window: { provider: string; window: string; resetsAt?: number }) => `${window.provider}:${window.window}:${window.resetsAt ?? "none"}`

/** The highest warning level a share has reached, or -1. */
export const reachedLevel = (share: number): number => MollyUsage.WARN_LEVELS.reduce((reached, level, index) => (share >= level ? index : reached), -1)

/** The level a status alone puts a window at: a warning is the first level, a reached limit the second. */
const statusReached = (status: string | undefined): number => {
  if (status === "rejected") return 1

  return status === "warning" ? 0 : -1
}

/**
 * The warnings this state owes, and what has been announced afterwards. A window that jumps over both levels in one step is
 * announced once, at the higher level, and both are remembered. Molly's own spend meters are not limits and never warn. A
 * window's status counts as well as its share: a warning with no share still warns once, at the first level.
 */
export function alertsFor(state: UsageState, seen: Seen, now: number) {
  const next = new Map(Object.entries(seen))
  const alerts: Alert[] = []

  for (const row of state.rows) {
    if (row.provider === "molly") continue

    for (const window of row.windows) {
      const share = shareOf(window)
      const level = Math.max(share === undefined ? -1 : reachedLevel(share), statusReached(window.status))
      const key = keyOf(window)

      if (level < 0 || level <= (next.get(key) ?? -1)) continue

      next.set(key, level)

      alerts.push({
        key,
        provider: window.provider,
        window: window.window,
        level,
        percent: share === undefined ? undefined : percentOf(share),
        unit: window.unit,
        resetsAt: window.resetsAt,
      })
    }
  }

  return { alerts, seen: prune(Object.fromEntries(next), now) }
}

/** Forgets windows that started over a day ago, and the oldest ones beyond a hundred: the map must not grow for ever. */
export function prune(seen: Seen, now: number): Seen {
  const kept = Object.entries(seen).filter(([key]) => {
    const reset = Number(key.slice(key.lastIndexOf(":") + 1))

    return !Number.isFinite(reset) || reset > now - DAY
  })

  return Object.fromEntries(kept.slice(-MAX_SEEN))
}

export const STORAGE_KEY = "molly.usage.warned.v1"

const decodeSeen = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Number))

/** What this device has announced. Storage that is missing, full or damaged is an empty memory, never a failure. */
export function loadSeen(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): Seen {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(STORAGE_KEY) ?? "{}")

    return Array.isArray(parsed) ? {} : Option.getOrElse(decodeSeen(parsed), () => ({}))
  } catch {
    return {}
  }
}

export function saveSeen(seen: Seen, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(seen))
  } catch {
    // Without storage the same warning may show again after a reload. That is all it costs.
  }
}
