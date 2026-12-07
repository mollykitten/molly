import { describe, expect, test } from "bun:test"
import { copiesMessage, selectionAnchor, visibleIn } from "./message-logic"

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
