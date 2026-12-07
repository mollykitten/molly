import { MollyUsage } from "@opencode/schema/molly-usage"
import type { UsageRow, UsageState, UsageWindow } from "./client"

// View models of the usage meters. Pure: they take the server's answer and the clock and return the words and numbers the
// picker's line, the Settings page and the warnings show, so the same text runs on the real screens and on the Lab's fixtures,
// and the rules (which window a line names, when a reset reads as minutes, where the warning levels are) are tested without a screen.

export type Translate = (key: string, params?: Record<string, string | number>) => string

export type Level = "ok" | "warn" | "high"

/** `warn` from the first warning level (80%), `high` from the second (95%). */
export const levelOf = (share: number): Level => (share >= MollyUsage.WARN_LEVELS[1] ? "high" : share >= MollyUsage.WARN_LEVELS[0] ? "warn" : "ok")

const clamp = (share: number) => Math.min(1, Math.max(0, share))

/** A whole percent, 0 to 100. */
export const percentOf = (share: number) => Math.round(clamp(share) * 100)

/** How much of its limit a window has used (0 to 1), or undefined when the source gave no share. */
export function shareOf(window: UsageWindow): number | undefined {
  if (window.unit === "fraction") return window.used === undefined ? undefined : clamp(window.used)

  if (window.limit === undefined || window.limit <= 0 || window.used === undefined) return undefined

  return clamp(window.used / window.limit)
}

/** What the source says about a window apart from its share: `rejected` is a limit that is reached, `warning` one that is close. */
export function statusLevel(window: UsageWindow): Level {
  if (window.status === "rejected") return "high"

  return window.status === "warning" ? "warn" : "ok"
}

const LEVEL_RANK: Record<Level, number> = { ok: 0, warn: 1, high: 2 }

/** The level of a window: the worse of what its share says and what its status says (a warning with no share still warns). */
export function levelOfWindow(window: UsageWindow): Level {
  const share = shareOf(window)
  const byShare = share === undefined ? "ok" : levelOf(share)
  const byStatus = statusLevel(window)

  return LEVEL_RANK[byStatus] > LEVEL_RANK[byShare] ? byStatus : byShare
}

/**
 * The bar of a window. A window that has a share draws it. One that only has a status draws what the status means: a reached
 * limit is full, a close one stands at the first warning level.
 */
export function barShareOf(window: UsageWindow): number | undefined {
  const share = shareOf(window)

  if (share !== undefined) return share

  if (window.status === "rejected") return 1

  return window.status === "warning" ? MollyUsage.WARN_LEVELS[0] : undefined
}

// ---- time ------------------------------------------------------------------------------------------------------------------

/** How the app writes a clock time and a day. `Intl` in the real window, a plain function in a test. */
export type Clock = {
  time(ms: number): string
  /** A weekday inside the next week, a date beyond it. */
  day(ms: number, now: number): string
}

export type Reset =
  | { readonly kind: "minutes"; readonly minutes: number }
  | { readonly kind: "time"; readonly time: string }
  | { readonly kind: "later"; readonly day: string; readonly time: string }

const sameDay = (a: number, b: number) => {
  const x = new Date(a)
  const y = new Date(b)

  return x.getFullYear() === y.getFullYear() && x.getMonth() === y.getMonth() && x.getDate() === y.getDate()
}

/**
 * When a window starts over, in the way a person says it: "in 25 min" under an hour, "18:40" later today, "Mon 09:00" after.
 * Undefined when the source gave no time, and for a time that has passed (the window is already over).
 */
export function resetOf(resetsAt: number | undefined, now: number, clock: Clock): Reset | undefined {
  if (resetsAt === undefined || resetsAt <= now) return undefined
  const minutes = Math.ceil((resetsAt - now) / 60_000)

  if (minutes < 60) return { kind: "minutes", minutes: Math.max(1, minutes) }

  if (sameDay(resetsAt, now)) return { kind: "time", time: clock.time(resetsAt) }

  return { kind: "later", day: clock.day(resetsAt, now), time: clock.time(resetsAt) }
}

/** The reset as the fragment of a sentence: "in 25 min", "18:40", "Mon 09:00". */
export function resetText(reset: Reset | undefined, t: Translate): string | undefined {
  if (!reset) return undefined

  if (reset.kind === "minutes") return t("quiet.usage.reset.minutes", { minutes: reset.minutes })

  if (reset.kind === "time") return t("quiet.usage.reset.time", { time: reset.time })

  return t("quiet.usage.reset.later", { day: reset.day, time: reset.time })
}

// ---- words -----------------------------------------------------------------------------------------------------------------

const WINDOW_LABELS = new Map([
  ["five_hour", "quiet.usage.window.five_hour"],
  ["seven_day", "quiet.usage.window.seven_day"],
  ["seven_day_opus", "quiet.usage.window.seven_day_opus"],
  ["seven_day_sonnet", "quiet.usage.window.seven_day_sonnet"],
  ["seven_day_overage_included", "quiet.usage.window.seven_day_overage_included"],
  ["overage", "quiet.usage.window.overage"],
  ["subscription", "quiet.usage.window.subscription"],
  ["key", "quiet.usage.window.key"],
  ["day", "quiet.usage.window.day"],
  ["month", "quiet.usage.window.month"],
])

/** The name of a window. One the app does not know (a new plan window) is named by its id, not hidden. */
export const windowLabel = (id: string, t: Translate) => {
  const key = WINDOW_LABELS.get(id)

  return key ? t(key) : id.replaceAll("_", " ")
}

const PROVIDER_NAMES = new Map([
  ["claude-agent", "Claude"],
  ["openrouter", "OpenRouter"],
  ["molly", "Molly"],
])

export const providerName = (id: string) => PROVIDER_NAMES.get(id) ?? id

/** Dollars, the way the app writes money. Under a cent is not shown as zero. */
export function money(value: number, format: (amount: number) => string): string {
  return value > 0 && value < 0.01 ? `<${format(0.01)}` : format(value)
}

// ---- the picker's line -----------------------------------------------------------------------------------------------------

/** The window a one-line summary names: the one closest to its limit, the first of equals (the plan lists the short window first). */
export function primaryWindow(row: UsageRow): UsageWindow | undefined {
  let best: { window: UsageWindow; share: number } | undefined

  for (const window of row.windows) {
    const share = barShareOf(window)

    if (share === undefined) continue

    if (!best || share > best.share) best = { window, share }
  }

  return best?.window ?? row.windows[0]
}

export type LineInput = {
  row: UsageRow
  now: number
  t: Translate
  clock: Clock
  money: (amount: number) => string
}

/**
 * One short line for a provider, where the user picks a model: "42% of 5-hour window, resets 18:40", "$12.30 left". The
 * group's header above it already names the provider. Undefined when there is nothing honest to say (a row without meters).
 */
export function lineOf(input: LineInput): string | undefined {
  const { row, now, t } = input

  if (row.state === "error") return t("quiet.usage.line.error")

  if (row.state === "unknown") return t("quiet.usage.line.unknown")

  const window = primaryWindow(row)

  if (!window) return undefined

  if (window.unit === "usd") {
    const amount = window.remaining !== undefined && window.window === "key" ? window.remaining : window.used

    if (amount === undefined) return undefined

    const text = money(amount, input.money)

    if (window.window === "key") return t("quiet.usage.line.left", { amount: text })

    if (window.window === "day") return t("quiet.usage.line.spentDay", { amount: text })

    return window.window === "month" ? t("quiet.usage.line.spentMonth", { amount: text }) : undefined
  }

  if (window.status === "rejected") return t("quiet.usage.line.rejected", { window: windowLabel(window.window, t) })

  const share = shareOf(window)

  if (share === undefined) {
    return window.status === "warning" ? t("quiet.usage.line.warning", { window: windowLabel(window.window, t) }) : t("quiet.usage.line.unknown")
  }

  const reset = resetText(resetOf(window.resetsAt, now, input.clock), t)

  return reset
    ? t("quiet.usage.line.window", { percent: percentOf(share), window: windowLabel(window.window, t), reset })
    : t("quiet.usage.line.windowNoReset", { percent: percentOf(share), window: windowLabel(window.window, t) })
}

// ---- the page --------------------------------------------------------------------------------------------------------------

export type MeterLine = {
  readonly key: string
  readonly title: string
  readonly percent: number
  readonly level: Level
  /** The value in words for a screen reader: the amounts and, when the window is not fine, what the level means. */
  readonly valueText: string
  readonly left: string
  readonly right: string
  readonly source: UsageWindow["source"]
}

/** One bar of the Settings page, or undefined for a window with nothing to draw (a spend-only meter has no bar). */
export function meterOf(window: UsageWindow, now: number, t: Translate, clock: Clock, format: (amount: number) => string): MeterLine | undefined {
  const share = barShareOf(window)

  if (share === undefined) return undefined
  const reset = resetText(resetOf(window.resetsAt, now, clock), t)
  const exact = shareOf(window) !== undefined
  const level = levelOfWindow(window)

  const left =
    window.unit === "usd" && window.used !== undefined
      ? t("quiet.usage.meter.usedOf", { used: money(window.used, format), limit: money(window.limit ?? 0, format) })
      : exact
        ? t("quiet.usage.meter.percent", { percent: percentOf(share) })
        : t(window.status === "rejected" ? "quiet.usage.meter.rejected" : "quiet.usage.meter.warning")

  const right =
    window.unit === "usd" && window.remaining !== undefined
      ? t("quiet.usage.meter.left", { amount: money(window.remaining, format) })
      : reset
        ? t("quiet.usage.meter.resets", { reset })
        : ""

  const levelText =
    window.status === "rejected"
      ? t("quiet.usage.level.reached")
      : level === "ok"
        ? ""
        : t(level === "high" ? "quiet.usage.level.high" : "quiet.usage.level.warn")

  return {
    key: `${window.provider}:${window.window}`,
    title: `${providerName(window.provider)} · ${windowLabel(window.window, t)}`,
    percent: percentOf(share),
    level,
    valueText: [left, right, levelText].filter((part, index, all) => part !== "" && all.findIndex((other) => other.toLowerCase() === part.toLowerCase()) === index).join(", "),
    left,
    right,
    source: window.source,
  }
}

/** Every bar of the page: the windows that have a share, in the server's order. */
export const metersOf = (state: UsageState, now: number, t: Translate, clock: Clock, format: (amount: number) => string): MeterLine[] =>
  state.rows.flatMap((row) => row.windows.flatMap((window) => meterOf(window, now, t, clock, format) ?? []))

/** The rows that have nothing to draw as a bar: unknown until a reply, or an error. */
export const quietRows = (state: UsageState): UsageRow[] =>
  state.rows.filter((row) => row.provider !== "molly" && (row.state !== "ready" || row.windows.every((window) => barShareOf(window) === undefined)))

// ---- the real formatters -----------------------------------------------------------------------------------------------------

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

const weekday = new Intl.DateTimeFormat(undefined, { weekday: "short" })

const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" })

const dollars = new Intl.NumberFormat(undefined, { style: "currency", currency: "USD" })

export const clock: Clock = {
  time: (ms) => timeFormat.format(ms),
  day: (ms, now) => (ms - now < 6 * 86_400_000 ? weekday.format(ms) : date.format(ms)),
}

export const formatDollars = (amount: number) => dollars.format(amount)

export const dayLabel = (day: string): string => {
  const [year, month, dom] = day.split("-").map(Number)

  return year && month && dom ? date.format(new Date(year, month - 1, dom)) : day
}

