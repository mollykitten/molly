import { describe, expect, test } from "bun:test"
import { copiesMessage, rovingStop, rovingTarget, selectionAnchor, tabsIntoBar, visibleIn } from "./message-logic"

const key = (key: string, mods: Partial<{ metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }> = {}) => ({
  key,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
})

const empty = { selectionEmpty: true, onMessage: true }

describe("copiesMessage", () => {
  test("⌘C and Ctrl+C copy a focused message with nothing selected", () => {
    expect(copiesMessage(key("c", { metaKey: true }), empty)).toBe(true)
    expect(copiesMessage(key("c", { ctrlKey: true }), empty)).toBe(true)
    expect(copiesMessage(key("C", { metaKey: true }), empty)).toBe(true)
  })

  test("a selection keeps the browser's own copy", () => {
    expect(copiesMessage(key("c", { metaKey: true }), { selectionEmpty: false, onMessage: true })).toBe(false)
  })

  test("a field or a button inside the message keeps its own copy", () => {
    expect(copiesMessage(key("c", { metaKey: true }), { selectionEmpty: true, onMessage: false })).toBe(false)
  })

  test("other keys and chords do not copy", () => {
    expect(copiesMessage(key("c"), empty)).toBe(false)
    expect(copiesMessage(key("v", { metaKey: true }), empty)).toBe(false)
    expect(copiesMessage(key("c", { metaKey: true, shiftKey: true }), empty)).toBe(false)
    expect(copiesMessage(key("c", { metaKey: true, altKey: true }), empty)).toBe(false)
  })
})

describe("selectionAnchor", () => {
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom })

  test("hangs from the last line the selection covers", () => {
    expect(selectionAnchor([box(10, 10, 300, 30), box(10, 30, 120, 50)])).toEqual(box(10, 30, 120, 50))
  })

  test("skips the empty boxes a line break leaves", () => {
    expect(selectionAnchor([box(10, 10, 300, 30), box(10, 30, 10, 50)])).toEqual(box(10, 10, 300, 30))
  })

  test("nothing drawn, nothing to hang from", () => {
    expect(selectionAnchor([])).toBeUndefined()
    expect(selectionAnchor([box(5, 5, 5, 5)])).toBeUndefined()
  })
})

describe("visibleIn", () => {
  const bounds = { left: 0, top: 100, right: 800, bottom: 700 }

  test("a line inside the scrolling box shows its bar", () => {
    expect(visibleIn({ left: 10, top: 300, right: 200, bottom: 320 }, bounds)).toBe(true)
  })

  test("a line scrolled out above or below hides it", () => {
    expect(visibleIn({ left: 10, top: 60, right: 200, bottom: 90 }, bounds)).toBe(false)
    expect(visibleIn({ left: 10, top: 720, right: 200, bottom: 740 }, bounds)).toBe(false)
  })
})

describe("rovingTarget", () => {
  test("the arrows move one message, Home and End go to the ends", () => {
    expect(rovingTarget(key("ArrowDown"), 1, 4)).toBe(2)
    expect(rovingTarget(key("ArrowUp"), 1, 4)).toBe(0)
    expect(rovingTarget(key("Home"), 2, 4)).toBe(0)
    expect(rovingTarget(key("End"), 1, 4)).toBe(3)
  })

  test("the ends do not wrap, and a key that goes nowhere is left alone", () => {
    expect(rovingTarget(key("ArrowUp"), 0, 4)).toBeUndefined()
    expect(rovingTarget(key("ArrowDown"), 3, 4)).toBeUndefined()
    expect(rovingTarget(key("Home"), 0, 4)).toBeUndefined()
    expect(rovingTarget(key("End"), 3, 4)).toBeUndefined()
  })

  test("other keys, a modifier and an empty column are not the column's", () => {
    expect(rovingTarget(key("ArrowLeft"), 1, 4)).toBeUndefined()
    expect(rovingTarget(key("Tab"), 1, 4)).toBeUndefined()
    expect(rovingTarget(key("ArrowDown", { shiftKey: true }), 1, 4)).toBeUndefined()
    expect(rovingTarget(key("ArrowUp", { metaKey: true }), 1, 4)).toBeUndefined()
    expect(rovingTarget(key("End", { ctrlKey: true }), 1, 4)).toBeUndefined()
    expect(rovingTarget(key("ArrowDown", { altKey: true }), 1, 4)).toBeUndefined()
    expect(rovingTarget(key("ArrowDown"), 0, 0)).toBeUndefined()
  })

  test("a message the column no longer knows moves from the nearest end", () => {
    expect(rovingTarget(key("ArrowDown"), -1, 3)).toBe(1)
    expect(rovingTarget(key("End"), -1, 3)).toBe(2)
  })

  test("J and K move a list of rows, not a conversation", () => {
    expect(rovingTarget(key("j"), 1, 4, { letters: true })).toBe(2)
    expect(rovingTarget(key("k"), 1, 4, { letters: true })).toBe(0)
    expect(rovingTarget(key("j"), 1, 4)).toBeUndefined()
    expect(rovingTarget(key("J", { shiftKey: true }), 1, 4, { letters: true })).toBeUndefined()
    expect(rovingTarget(key("j", { metaKey: true }), 1, 4, { letters: true })).toBeUndefined()
  })
})

describe("rovingStop", () => {
  test("the focused message keeps the stop while it is there", () => {
    expect(rovingStop(1, 4)).toBe(1)
  })

  test("a list read from the top gives it to the first row", () => {
    expect(rovingStop(-1, 4, "first")).toBe(0)
    expect(rovingStop(2, 4, "first")).toBe(2)
  })

  test("otherwise the latest message has it", () => {
    expect(rovingStop(-1, 4)).toBe(3)
    expect(rovingStop(7, 4)).toBe(3)
  })

  test("an empty column has none", () => {
    expect(rovingStop(-1, 0)).toBeUndefined()
  })
})

describe("tabsIntoBar", () => {
  const open = { open: true, inBar: false, elsewhere: false }

  test("plain Tab from the page or the conversation goes into the open bar", () => {
    expect(tabsIntoBar(key("Tab"), open)).toBe(true)
  })

  test("Shift+Tab, a modifier and another key stay the browser's", () => {
    expect(tabsIntoBar(key("Tab", { shiftKey: true }), open)).toBe(false)
    expect(tabsIntoBar(key("Tab", { altKey: true }), open)).toBe(false)
    expect(tabsIntoBar(key("Tab", { ctrlKey: true }), open)).toBe(false)
    expect(tabsIntoBar(key("Tab", { metaKey: true }), open)).toBe(false)
    expect(tabsIntoBar(key("Enter"), open)).toBe(false)
  })

  test("a closed bar, Tab inside it, or the focus in a field elsewhere leave Tab alone", () => {
    expect(tabsIntoBar(key("Tab"), { ...open, open: false })).toBe(false)
    expect(tabsIntoBar(key("Tab"), { ...open, inBar: true })).toBe(false)
    expect(tabsIntoBar(key("Tab"), { ...open, elsewhere: true })).toBe(false)
  })
})
