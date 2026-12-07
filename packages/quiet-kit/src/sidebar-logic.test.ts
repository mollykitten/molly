import { describe, expect, test } from "bun:test"
import { runs, stepIn } from "./sidebar-logic"

const join = (list: ReturnType<typeof runs>) => list.map((run) => run.text).join("")

describe("runs", () => {
  test("an empty text has no runs", () => {
    expect(runs("", [[0, 3]])).toEqual([])
  })

  test("no ranges is one plain run", () => {
    expect(runs("hello", undefined)).toEqual([{ text: "hello", mark: false }])
    expect(runs("hello", [])).toEqual([{ text: "hello", mark: false }])
  })

  test("a range in the middle splits into three", () => {
    expect(runs("a search hit here", [[2, 8]])).toEqual([
      { text: "a ", mark: false },
      { text: "search", mark: true },
      { text: " hit here", mark: false },
    ])
  })

  test("a range at either edge leaves no empty run", () => {
    expect(runs("abcdef", [[0, 3]])).toEqual([
      { text: "abc", mark: true },
      { text: "def", mark: false },
    ])
    expect(runs("abcdef", [[3, 6]])).toEqual([
      { text: "abc", mark: false },
      { text: "def", mark: true },
    ])
  })

  test("unsorted, overlapping and touching ranges merge", () => {
    expect(runs("abcdefghij", [[6, 8], [0, 2], [1, 3], [3, 4]])).toEqual([
      { text: "abcd", mark: true },
      { text: "ef", mark: false },
      { text: "gh", mark: true },
      { text: "ij", mark: false },
    ])
  })

  test("out-of-bounds, empty and inverted ranges are clamped or dropped", () => {
    expect(runs("abc", [[-5, 1], [2, 99], [1, 1], [3, 2]])).toEqual([
      { text: "a", mark: true },
      { text: "b", mark: false },
      { text: "c", mark: true },
    ])
  })

  test("the runs always join back into the text", () => {
    const text = "Привет, мир: sidebar search"

    expect(join(runs(text, [[0, 6], [13, 20], [40, 50]]))).toBe(text)
  })
})

describe("stepIn", () => {
  test("Down moves forward and stops at the last row", () => {
    expect(stepIn(-1, "ArrowDown", 3)).toBe(0)
    expect(stepIn(1, "ArrowDown", 3)).toBe(2)
    expect(stepIn(2, "ArrowDown", 3)).toBe(2)
  })

  test("Up from the first row leaves the list", () => {
    expect(stepIn(1, "ArrowUp", 3)).toBe(0)
    expect(stepIn(0, "ArrowUp", 3)).toBe(-1)
  })

  test("Home and End jump", () => {
    expect(stepIn(1, "Home", 4)).toBe(0)
    expect(stepIn(1, "End", 4)).toBe(3)
  })

  test("an empty list has nowhere to go", () => {
    expect(stepIn(0, "ArrowDown", 0)).toBe(-1)
  })
})
