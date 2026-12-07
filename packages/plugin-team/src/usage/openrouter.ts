export * as UsageOpenRouter from "./openrouter.js"

import type { MollyUsage } from "@opencode/schema/molly-usage"

export const PROVIDER = "openrouter"

/**
 * What Molly reads of `GET https://openrouter.ai/api/v1/key` (OpenRouter's "get current API key"), asked with the key
 * the user already connected. The answer has more fields; these are the ones used, each tolerated when missing or of
 * another type, because a field that disappears must not take the meter down.
 */
export interface KeyData {
  readonly limit?: number | null
  readonly limit_remaining?: number | null
  /** `daily`, `weekly` or `monthly`: when the limit starts over. */
  readonly limit_reset?: string | null
  readonly usage?: number
  readonly usage_daily?: number
  readonly usage_monthly?: number
}

const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined)

/** The next UTC midnight, Monday midnight or first of the month after `now`, as OpenRouter's limits start over at those. */
export function nextReset(interval: string, now: number): number | undefined {
  const date = new Date(now)
  const midnight = Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  if (interval === "daily") return midnight + 86_400_000
  if (interval === "weekly") {
    const sinceMonday = (date.getUTCDay() + 6) % 7
    return midnight + (7 - sinceMonday) * 86_400_000
  }
  if (interval === "monthly") return Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1)
  return undefined
}

/** The body of the key endpoint, or undefined when it is not what the endpoint documents. */
export function readKey(body: unknown): KeyData | undefined {
  if (typeof body !== "object" || body === null || !("data" in body)) return undefined
  const data = (body as { data: unknown }).data
  return typeof data === "object" && data !== null ? (data as KeyData) : undefined
}

/**
 * The meters of one key: the credit limit when the key has one (`$12.30 left`), and what the key spent today and this
 * month. A key without a limit has no "left": its row shows spend only.
 */
export function windowsFromKey(data: KeyData, now: number): MollyUsage.Window[] {
  const windows: MollyUsage.Window[] = []
  const limit = num(data.limit)
  if (limit !== undefined) {
    const remaining = num(data.limit_remaining)
    const spent = remaining === undefined ? num(data.usage) : Math.max(0, limit - remaining)
    const reset = typeof data.limit_reset === "string" ? nextReset(data.limit_reset, now) : undefined
    windows.push({
      provider: PROVIDER,
      window: "key",
      unit: "usd",
      ...(spent !== undefined ? { used: spent } : {}),
      limit,
      ...(remaining !== undefined ? { remaining: Math.max(0, remaining) } : {}),
      ...(reset !== undefined ? { resetsAt: reset } : {}),
      status: remaining !== undefined && remaining <= 0 ? "rejected" : "ok",
      source: "openrouter-key",
      updatedAt: now,
    })
  }
  for (const [window, value] of [["day", num(data.usage_daily)], ["month", num(data.usage_monthly)]] as const) {
    if (value === undefined) continue
    windows.push({ provider: PROVIDER, window, unit: "usd", used: value, source: "openrouter-key", updatedAt: now })
  }
  return windows
}

/** The row for one answer of the endpoint. */
export function rowFromKey(body: unknown, now: number): MollyUsage.Row {
  const data = readKey(body)
  if (!data) return { provider: PROVIDER, state: "error", note: "OpenRouter's key endpoint answered in a shape Molly does not know", windows: [] }
  return { provider: PROVIDER, state: "ready", windows: windowsFromKey(data, now) }
}

/** A failed ask, with a reason that holds no key and no header. */
export function failedRow(status: number | undefined): MollyUsage.Row {
  const note =
    status === 401 || status === 403
      ? "OpenRouter refused the key"
      : status === undefined
        ? "OpenRouter could not be reached"
        : `OpenRouter answered ${status}`
  return { provider: PROVIDER, state: "error", note, windows: [] }
}
