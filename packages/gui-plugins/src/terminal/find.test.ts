import { describe, expect, test } from "bun:test"
import { bufferLines, findMatches, isFindShortcut, matchFrom, revealMatch, stepMatch, type FindTerm } from "./find"

describe("findMatches", () => {
  const lines = ["$ echo hello", "hello", "", "Hello hello"]

  test("finds every hit in reading order, ignoring case", () => {
    expect(findMatches(lines, "hello")).toEqual([
      { row: 0, column: 7, length: 5 },
      { row: 1, column: 0, length: 5 },
      { row: 3, column: 0, length: 5 },
      { row: 3, column: 6, length: 5 },
    ])
  })

  test("does not overlap hits", () => {
    expect(findMatches(["aaaa"], "aa")).toEqual([
      { row: 0, column: 0, length: 2 },
      { row: 0, column: 2, length: 2 },
    ])
  })

  test("finds nothing for an empty query or a missing word", () => {
    expect(findMatches(lines, "")).toEqual([])
    expect(findMatches(lines, "absent")).toEqual([])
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
    buffer: { active: { length: rows.length, getLine: (row) => (rows[row] === undefined ? undefined : { translateToString: () => rows[row]! }) } },
    select: (column, row, length) => calls.push(`select ${column},${row},${length}`),
    scrollToLine: (line) => calls.push(`scroll ${line}`),
  }

  return { term, calls }
}

describe("bufferLines and revealMatch", () => {
  test("reads every row, scrollback included", () => {
    expect(bufferLines(fake(["a", "b", "c"]).term)).toEqual(["a", "b", "c"])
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
