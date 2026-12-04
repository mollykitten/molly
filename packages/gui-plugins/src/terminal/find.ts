/** One hit of a search: the buffer row it is on (counted from the top of the scrollback) and the columns it covers. */
export type FindMatch = { row: number; column: number; length: number }

/** A cell the search reads: its column, how many columns it takes (a wide character takes two) and its text, case folded. */
export type FindCell = { column: number; width: number; folded: string }

/** What a search needs of the emulator, which `ghostty-web` shares with xterm. */
export type FindTerm = {
  rows: number
  buffer: {
    active: {
      length: number
      getLine(row: number):
        | { length: number; getCell(column: number): { getChars(): string; getWidth(): number } | undefined }
        | undefined
    }
  }
  select(column: number, row: number, length: number): void
  scrollToLine(line: number): void
}

/**
 * Every row of the scrollback and the screen as the cells it is drawn in. A wide character is one cell of two columns
 * (its second column holds no text), and blank cells read as spaces, so a hit's column is where it is on the screen and
 * not an index into the row's text.
 */
export function bufferLines(term: Pick<FindTerm, "buffer">): FindCell[][] {
  const buffer = term.buffer.active

  return Array.from({ length: buffer.length }, (_, row) => {
    const line = buffer.getLine(row)
    const cells: FindCell[] = []

    for (let column = 0; line && column < line.length; column++) {
      const cell = line.getCell(column)
      const width = cell?.getWidth() ?? 1

      // The second half of a wide character and a combining mark hold no text of their own.
      if (!cell || width === 0) continue
      cells.push({ column, width, folded: (cell.getChars() || " ").toLowerCase() })
    }

    // Trailing blanks are not text to find.
    while (cells.length > 0 && cells.at(-1)!.folded.trim() === "") cells.pop()

    return cells
  })
}

/**
 * Where `query` occurs, in reading order. Case does not matter, hits do not overlap, and a hit does not cross a line:
 * a wrapped line is searched as the rows it was drawn in. Case is folded cell by cell, so a character whose lower case
 * is longer or shorter than itself never moves a hit off its column.
 */
export function findMatches(lines: readonly (readonly FindCell[])[], query: string): FindMatch[] {
  if (query.length === 0) return []

  const needle = query.toLowerCase()
  const matches: FindMatch[] = []

  lines.forEach((cells, row) => {
    const starts: number[] = []
    let haystack = ""

    for (const cell of cells) {
      starts.push(haystack.length)
      haystack += cell.folded
    }

    // The cell a text offset falls in: the last one that starts at or before it.
    const cellAt = (offset: number) => {
      let low = 0
      let high = starts.length - 1

      while (low < high) {
        const middle = Math.ceil((low + high) / 2)

        if (starts[middle]! <= offset) low = middle
        else high = middle - 1
      }

      return cells[low]!
    }

    let from = 0

    for (;;) {
      const index = haystack.indexOf(needle, from)

      if (index === -1) return
      const first = cellAt(index)
      const last = cellAt(index + needle.length - 1)
      matches.push({ row, column: first.column, length: last.column + last.width - first.column })
      from = index + needle.length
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
