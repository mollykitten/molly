// The sidebar's pure logic: how a text with highlight ranges becomes runs, and how the arrow keys move through a list of results.

export type Range = readonly [number, number]

export type Run = { text: string; mark: boolean }

/**
 * Cuts `text` into runs along `ranges` (`[start, end)` offsets into `text`). Ranges may arrive unsorted, overlapping or out of
 * bounds (the server counts in the text it indexed, the window in what it shows): they are clamped, sorted and merged, and an
 * empty or inverted one is dropped. The runs always join back into `text`.
 */
export function runs(text: string, ranges: readonly Range[] | undefined): Run[] {
  if (!text) return []

  const sorted = (ranges ?? [])
    .map(([start, end]) => [Math.max(0, Math.min(start, text.length)), Math.max(0, Math.min(end, text.length))] as const)
    .filter(([start, end]) => end > start)
    .sort((left, right) => left[0] - right[0])

  const merged: [number, number][] = []

  for (const [start, end] of sorted) {
    const last = merged[merged.length - 1]

    if (last && start <= last[1]) last[1] = Math.max(last[1], end)
    else merged.push([start, end])
  }

  const out: Run[] = []
  let at = 0

  for (const [start, end] of merged) {
    if (start > at) out.push({ text: text.slice(at, start), mark: false })

    out.push({ text: text.slice(start, end), mark: true })
    at = end
  }

  if (at < text.length) out.push({ text: text.slice(at), mark: false })

  return out
}

/** The index the arrow keys move to in a list of `count` rows: no wrap (the list has a field above it that Up returns to). `-1` is "before the first". */
export function stepIn(current: number, key: "ArrowDown" | "ArrowUp" | "Home" | "End", count: number): number {
  if (count <= 0) return -1
  if (key === "Home") return 0
  if (key === "End") return count - 1
  if (key === "ArrowDown") return Math.min(count - 1, current + 1)

  return current <= 0 ? -1 : current - 1
}
