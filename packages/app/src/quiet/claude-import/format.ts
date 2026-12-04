/** Small words for the numbers and the dates of the import screen; no window in them. */

const UNITS = ["B", "KB", "MB"] as const

/** "812 B", "1.2 KB", "3 MB": one decimal under ten of a unit, none above. */
export function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return ""

  let value = bytes
  let unit = 0

  while (value >= 1024 && unit < UNITS.length - 1) {
    value /= 1024
    unit += 1
  }

  const text = unit === 0 || value >= 10 ? String(Math.round(value)) : value.toFixed(1).replace(/\.0$/, "")

  return `${text} ${UNITS[unit]}`
}

/** A day for "changed since you imported it": "Dec 2", with the year only when it is not this one. */
export function formatDay(ms: number, now = Date.now(), locale?: string): string {
  const date = new Date(ms)
  const sameYear = date.getFullYear() === new Date(now).getFullYear()

  return date.toLocaleDateString(
    locale,
    sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" },
  )
}

/** How much of a preview shows before "Show more": a few lines, as the screen's block is clamped to. */
export const PREVIEW_LINES = 3

const WIDE = 96

/** Whether a preview is longer than the clamped block shows: more lines than fit, or a line that wraps past them. */
export function isLong(preview: string): boolean {
  const lines = preview.split("\n")

  if (lines.length > PREVIEW_LINES) return true

  return lines.reduce((rows, line) => rows + Math.max(1, Math.ceil(line.length / WIDE)), 0) > PREVIEW_LINES
}
