import { describe, expect, test } from "bun:test"
import {
  bufferLines,
  findMatches,
  isFindShortcut,
  matchFrom,
  revealMatch,
  stepMatch,
  type FindCell,
  type FindTerm,
} from "./find"

/** A row of text as cells; characters in `wide` take two columns, as CJK and emoji do. */
const row = (text: string, wide = /[\u3040-\u30ff\u4e00-\u9fff\u{1f300}-\u{1faff}]/u) => {
  let column = 0

  return Array.from(text).map((char) => {
    const width = wide.test(char) ? 2 : 1
    const cell: FindCell = { column, width, folded: char.toLowerCase() }
    column += width

    return cell
  })
}

describe("findMatches", () => {
  const lines = ["$ echo hello", "hello", "", "Hello hello"].map((text) => row(text))

  test("finds every hit in reading order, ignoring case", () => {
    expect(findMatches(lines, "hello")).toEqual([
      { row: 0, column: 7, length: 5 },
      { row: 1, column: 0, length: 5 },
      { row: 3, column: 0, length: 5 },
      { row: 3, column: 6, length: 5 },
    ])
  })

  test("does not overlap hits", () => {
    expect(findMatches([row("aaaa")], "aa")).toEqual([
      { row: 0, column: 0, length: 2 },
      { row: 0, column: 2, length: 2 },
    ])
  })

  test("finds nothing for an empty query or a missing word", () => {
    expect(findMatches(lines, "")).toEqual([])
    expect(findMatches(lines, "absent")).toEqual([])
  })

  test("counts columns, not text positions, after wide characters", () => {
    // 日本語 takes six columns, so "ok" starts at column 7 although it is the fifth character.
    expect(findMatches([row("日本語 ok")], "ok")).toEqual([{ row: 0, column: 7, length: 2 }])
    // A hit that includes a wide character covers both of its columns.
    expect(findMatches([row("a日本b")], "日本")).toEqual([{ row: 0, column: 1, length: 4 }])
    // An emoji is two columns and two UTF-16 units: the next hit is not off by either.
    expect(findMatches([row("🙂 done")], "done")).toEqual([{ row: 0, column: 3, length: 4 }])
  })

  test("keeps a hit on its column when a lower case is longer than the character", () => {
    // "İ".toLowerCase() is two units long ("i" and a combining dot); the hit after it must still be at column 1.
    expect(findMatches([row("İx")], "x")).toEqual([{ row: 0, column: 1, length: 1 }])
  })
})

describe("stepMatch", () => {
  test("wraps at both ends", () => {
    expect(stepMatch(2, 3, 1)).toBe(0)
    expect(stepMatch(0, 3, -1)).toBe(2)
    expect(stepMatch(0, 3, 1)).toBe(1)
  })

  test("starts a fresh search at the first hit forward and the last backward", () => {
    expect(stepMatch(-1, 3, 1)).toBe(0)
    expect(stepMatch(-1, 3, -1)).toBe(2)
  })

  test("has no hit to step to when there are none", () => {
    expect(stepMatch(-1, 0, 1)).toBe(-1)
    expect(stepMatch(0, 0, -1)).toBe(-1)
  })
})

describe("matchFrom", () => {
  const matches = [
    { row: 1, column: 0, length: 1 },
    { row: 5, column: 0, length: 1 },
  ]

  test("picks the hit at or below the row the reader is at, or the first", () => {
    expect(matchFrom(matches, 2)).toBe(1)
    expect(matchFrom(matches, 5)).toBe(1)
    expect(matchFrom(matches, 9)).toBe(0)
  })
})

function fake(rows: string[], height = 10) {
  const calls: string[] = []

  const term: FindTerm = {
    rows: height,
    buffer: {
      active: {
        length: rows.length,
        getLine: (index) => {
          const text = rows[index]

          if (text === undefined) return undefined
          const cells = Array.from(text)

          return {
            length: cells.length + 2,
            getCell: (column) => (column < cells.length ? { getChars: () => cells[column]!, getWidth: () => 1 } : { getChars: () => "", getWidth: () => 1 }),
          }
        },
      },
    },
    select: (column, row, length) => calls.push(`select ${column},${row},${length}`),
    scrollToLine: (line) => calls.push(`scroll ${line}`),
  }

  return { term, calls }
}

describe("bufferLines and revealMatch", () => {
  test("reads every row, scrollback included, as cells without the blank ones at the end", () => {
    const lines = bufferLines(fake(["ab", "c", ""]).term)

    expect(lines.map((cells) => cells.map((cell) => cell.folded).join(""))).toEqual(["ab", "c", ""])
    expect(lines[0]!.map((cell) => cell.column)).toEqual([0, 1])
  })

  test("skips the empty second column of a wide character and reads its width", () => {
    const wide = {
      rows: 1,
      buffer: {
        active: {
          length: 1,
          getLine: () => ({
            length: 3,
            getCell: (column: number) =>
              [
                { getChars: () => "日", getWidth: () => 2 },
                { getChars: () => "", getWidth: () => 0 },
                { getChars: () => "x", getWidth: () => 1 },
              ][column],
          }),
        },
      },
    }

    expect(bufferLines(wide)).toEqual([[{ column: 0, width: 2, folded: "日" }, { column: 2, width: 1, folded: "x" }]])
  })

  test("selects the hit and puts its row in the middle of the screen, never above the top", () => {
    const deep = fake([], 10)
    revealMatch(deep.term, { row: 100, column: 3, length: 4 })
    expect(deep.calls).toEqual(["select 3,100,4", "scroll 95"])

    const top = fake([], 10)
    revealMatch(top.term, { row: 2, column: 0, length: 1 })
    expect(top.calls).toEqual(["select 0,2,1", "scroll 0"])
  })
})

describe("isFindShortcut", () => {
  const press = (key: string, modifiers: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>>) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  })

  test("is Cmd+F on a Mac and nothing else there", () => {
    expect(isFindShortcut(press("f", { metaKey: true }), true)).toBe(true)
    expect(isFindShortcut(press("F", { metaKey: true }), true)).toBe(true)
    expect(isFindShortcut(press("f", { ctrlKey: true }), true)).toBe(false)
    expect(isFindShortcut(press("f", { metaKey: true, shiftKey: true }), true)).toBe(false)
  })

  test("is Ctrl+Shift+F elsewhere, leaving Ctrl+F to the shell", () => {
    expect(isFindShortcut(press("F", { ctrlKey: true, shiftKey: true }), false)).toBe(true)
    expect(isFindShortcut(press("f", { ctrlKey: true }), false)).toBe(false)
    expect(isFindShortcut(press("f", { metaKey: true }), false)).toBe(false)
    expect(isFindShortcut(press("f", { ctrlKey: true, shiftKey: true, altKey: true }), false)).toBe(false)
  })
})
