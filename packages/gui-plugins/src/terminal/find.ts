/** One hit of a search: the buffer row it is on (counted from the top of the scrollback) and where in the row. */
export type FindMatch = { row: number; column: number; length: number }

/** What a search needs of the emulator, which `ghostty-web` shares with xterm. */
export type FindTerm = {
  rows: number
  buffer: { active: { length: number; getLine(row: number): { translateToString(trimRight?: boolean): string } | undefined } }
  select(column: number, row: number, length: number): void
  scrollToLine(line: number): void
}

/** Every row of the scrollback and the screen, without the blank cells at the end of each. */
export function bufferLines(term: Pick<FindTerm, "buffer">) {
  const buffer = term.buffer.active

  return Array.from({ length: buffer.length }, (_, row) => buffer.getLine(row)?.translateToString(true) ?? "")
}

/**
 * Where `query` occurs, in reading order. Case does not matter, hits do not overlap, and a hit does not cross a line:
 * a wrapped line is searched as the rows it was drawn in.
 */
export function findMatches(lines: readonly string[], query: string): FindMatch[] {
  if (query.length === 0) return []

  const needle = query.toLowerCase()
  const matches: FindMatch[] = []

  lines.forEach((line, row) => {
    const haystack = line.toLowerCase()
    let from = 0

    for (;;) {
      const column = haystack.indexOf(needle, from)

      if (column === -1) return
      matches.push({ row, column, length: needle.length })
      from = column + needle.length
    }
  })

  return matches
}

/** The hit after or before `current`, wrapping at the ends; -1 when there are no hits. A fresh search starts at -1. */
export function stepMatch(current: number, count: number, direction: 1 | -1) {
  if (count === 0) return -1

  if (current < 0) return direction === 1 ? 0 : count - 1

  return (current + direction + count) % count
}

/** The hit at or after a row, so a search starts from what the reader is looking at; the first hit when none is. */
export function matchFrom(matches: readonly FindMatch[], row: number) {
  const index = matches.findIndex((match) => match.row >= row)

  return index === -1 ? 0 : index
}

/** Selects a hit and scrolls so it sits in the middle of the screen. */
export function revealMatch(term: FindTerm, match: FindMatch) {
  term.select(match.column, match.row, match.length)
  term.scrollToLine(Math.max(0, match.row - Math.floor(term.rows / 2)))
}

/** Cmd+F on a Mac, Ctrl+Shift+F elsewhere, where Ctrl+F belongs to the shell. */
export function isFindShortcut(event: Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">, mac: boolean) {
  if (event.key.toLowerCase() !== "f" || event.altKey) return false

  return mac ? event.metaKey && !event.ctrlKey && !event.shiftKey : event.ctrlKey && event.shiftKey && !event.metaKey
}
