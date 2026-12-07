export * as RoutingSpend from "./spend.js"

import { SCOPES, type Caps, type Scope } from "./config.js"

/**
 * One line of the ledger. `session` lines are the growth of a session's recorded cost (each carries the cumulative
 * value it saw, so a restart can tell what is already counted); `background` lines are model calls that belong to no
 * session, such as the judge's review or a learn review.
 */
export interface Entry {
  /** Milliseconds since the epoch. */
  readonly t: number
  readonly kind: "session" | "background"
  readonly cost: number
  /** The session that spent, and the root of its tree, which is what a session cap counts. */
  readonly session?: string
  readonly root?: string
  /** For `session` lines, the session's cumulative cost after this line. */
  readonly cumulative?: number
  readonly model?: string
}

const pad = (value: number) => String(value).padStart(2, "0")

/** The local calendar day of a time: a user's "today" is their own. */
export const dayKey = (t: number) => {
  const date = new Date(t)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}
export const monthKey = (t: number) => dayKey(t).slice(0, 7)

/** What has been spent, by window. Cheap to update line by line and to read. */
export class Totals {
  private readonly days = new Map<string, number>()
  private readonly months = new Map<string, number>()
  private readonly roots = new Map<string, number>()
  /** When each root session last spent, for the usage page's list of sessions. */
  private readonly rootAt = new Map<string, number>()
  private readonly seen = new Map<string, number>()
  /** Spend of calls that belong to no session, by day, so the Team section can show it apart. */
  private readonly background = new Map<string, number>()

  add(entry: Entry) {
    if (!Number.isFinite(entry.cost) || entry.cost < 0) return
    const day = dayKey(entry.t)
    const month = monthKey(entry.t)
    this.days.set(day, (this.days.get(day) ?? 0) + entry.cost)
    this.months.set(month, (this.months.get(month) ?? 0) + entry.cost)
    if (entry.root !== undefined) {
      this.roots.set(entry.root, (this.roots.get(entry.root) ?? 0) + entry.cost)
      this.rootAt.set(entry.root, Math.max(this.rootAt.get(entry.root) ?? 0, entry.t))
    }
    if (entry.kind === "background") this.background.set(day, (this.background.get(day) ?? 0) + entry.cost)
    if (entry.session !== undefined && entry.cumulative !== undefined)
      this.seen.set(entry.session, Math.max(this.seen.get(entry.session) ?? 0, entry.cumulative))
  }

  day(t: number) {
    return this.days.get(dayKey(t)) ?? 0
  }
  month(t: number) {
    return this.months.get(monthKey(t)) ?? 0
  }
  root(id: string) {
    return this.roots.get(id) ?? 0
  }
  /** The days with spend, newest first: `[local day, dollars]`. */
  dayList(): Array<[string, number]> {
    return [...this.days.entries()].toSorted((a, b) => b[0].localeCompare(a[0]))
  }
  /** Every root session with spend, most recent spend first. */
  rootList(): Array<{ readonly id: string; readonly cost: number; readonly at: number }> {
    return [...this.roots.entries()]
      .map(([id, cost]) => ({ id, cost, at: this.rootAt.get(id) ?? 0 }))
      .toSorted((a, b) => b.at - a.at)
  }
  backgroundDay(t: number) {
    return this.background.get(dayKey(t)) ?? 0
  }
  /** The cumulative cost already counted for a session, or undefined if it was never seen. */
  lastSeen(session: string) {
    return this.seen.get(session)
  }
}

/** How much a session grew since it was last counted. A cost that went down (a fork, a rollback) counts as zero. */
export function growth(cumulative: number, seen: number | undefined): number {
  if (!Number.isFinite(cumulative)) return 0
  return Math.max(0, cumulative - (seen ?? 0))
}

export type Level = "ok" | "warn" | "stop"

export interface ScopeState {
  readonly scope: Scope
  /** The cap in config. */
  readonly cap: number
  /** The cap now: `cap` times one more for every "raise once" the user gave in this window. */
  readonly limit: number
  readonly spent: number
  readonly ratio: number
  readonly level: Level
}

export interface Evaluation {
  readonly scopes: ReadonlyArray<ScopeState>
  /** The worst level of any scope. */
  readonly level: Level
  /** The scope the header shows: the one that is stopped, else the one closest to its limit, else the session's. */
  readonly shown: ScopeState | undefined
}

export interface Windows {
  readonly spent: Readonly<Record<Scope, number>>
  /** How many times the user raised each scope's cap once, in its current window. */
  readonly raised: Readonly<Record<Scope, number>>
}

/**
 * Where every capped scope stands. A scope with no cap is not in the result. `level` is `warn` from `warnAt` of the
 * limit and `stop` from the limit itself, so a call that would start at exactly 100% is already refused.
 */
export function evaluate(caps: Caps, windows: Windows, warnAt: number): Evaluation {
  const scopes: ScopeState[] = []
  for (const scope of SCOPES) {
    const cap = caps[scope]
    if (cap === undefined) continue
    const limit = cap * (1 + (windows.raised[scope] ?? 0))
    const spent = windows.spent[scope] ?? 0
    const ratio = limit > 0 ? spent / limit : 1
    scopes.push({ scope, cap, limit, spent, ratio, level: ratio >= 1 ? "stop" : ratio >= warnAt ? "warn" : "ok" })
  }
  const rank = { ok: 0, warn: 1, stop: 2 } as const
  const level = scopes.reduce<Level>((worst, item) => (rank[item.level] > rank[worst] ? item.level : worst), "ok")
  const shown =
    scopes.filter((item) => item.level === "stop").toSorted((a, b) => b.ratio - a.ratio)[0] ??
    scopes.toSorted((a, b) => b.ratio - a.ratio).find((item) => item.ratio > 0 && item.level === "warn") ??
    scopes.find((item) => item.scope === "session") ??
    scopes[0]
  return { scopes, level, shown }
}

export interface Notice {
  readonly scope: Scope
  /** The warning amount that was passed. */
  readonly amount: number
  readonly spent: number
}

/**
 * Scopes whose built-in warning amount (`Config.warnAbove`, only for scopes with no cap) has been passed. This never stops
 * anything: `stoppedBy` only looks at `evaluate`, which sees caps.
 */
export function notices(warnAbove: Caps, windows: Pick<Windows, "spent">): ReadonlyArray<Notice> {
  return SCOPES.flatMap((scope) => {
    const amount = warnAbove[scope]
    const spent = windows.spent[scope] ?? 0
    return amount !== undefined && spent >= amount ? [{ scope, amount, spent }] : []
  })
}

const WINDOW_TEXT = { session: "this session", day: "today", month: "this month" } as const
/** "$5.40 spent today": the header text for a warning that is not a cap. */
export const noticeText = (item: Pick<Notice, "scope" | "spent">) => `${money(item.spent)} spent ${WINDOW_TEXT[item.scope]}`

/** The scope that stops a call: the first one at its limit, session before day before month. */
export const stoppedBy = (evaluation: Evaluation): ScopeState | undefined =>
  SCOPES.map((scope) => evaluation.scopes.find((item) => item.scope === scope)).find((item) => item?.level === "stop")

/** `$0.41`: cents below ten dollars, whole dollars above, since a header has no room for more. */
export function money(value: number): string {
  if (value >= 100) return `$${Math.round(value)}`
  if (value >= 10) return `$${value.toFixed(1).replace(/\.0$/, "")}`
  return `$${value.toFixed(2)}`
}
/** "$0.41 of $2": what the header shows when a cap is set. */
export const headerText = (state: Pick<ScopeState, "spent" | "limit">) => `${money(state.spent)} of ${money(state.limit).replace(/\.00$/, "")}`
