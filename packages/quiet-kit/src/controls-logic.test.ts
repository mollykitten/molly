import { describe, expect, test } from "bun:test"
import { commitOnce, dataAttributes, edgeEnabled, isSubmitKey, nextEnabled } from "./controls-logic"

describe("isSubmitKey", () => {
  test("a plain Enter submits", () => {
    expect(isSubmitKey({ key: "Enter" })).toBe(true)
  })

  test("an Enter that ends an IME composition does not", () => {
    expect(isSubmitKey({ key: "Enter", isComposing: true })).toBe(false)
    expect(isSubmitKey({ key: "Enter", keyCode: 229 })).toBe(false)
  })

  test("Shift+Enter and other keys do not", () => {
    expect(isSubmitKey({ key: "Enter", shiftKey: true })).toBe(false)
    expect(isSubmitKey({ key: "Enter", shiftKey: true }, true)).toBe(true)
    expect(isSubmitKey({ key: "Enter", shiftKey: true, isComposing: true }, true)).toBe(false)
    expect(isSubmitKey({ key: "a" })).toBe(false)
  })
})

describe("nextEnabled", () => {
  const items = [{}, { disabled: true }, {}, { disabled: true }]

  test("skips disabled items and wraps", () => {
    expect(nextEnabled(items, 0, 1)).toBe(2)
    expect(nextEnabled(items, 2, 1)).toBe(0)
    expect(nextEnabled(items, 0, -1)).toBe(2)
    expect(nextEnabled(items, 2, -1)).toBe(0)
  })

  test("returns -1 when nothing can take the focus", () => {
    expect(nextEnabled([{ disabled: true }], 0, 1)).toBe(-1)
    expect(nextEnabled([], 0, 1)).toBe(-1)
  })

  test("a single enabled item is its own next", () => {
    expect(nextEnabled([{}], 0, 1)).toBe(0)
  })
})

describe("edgeEnabled", () => {
  test("finds the first and last that are enabled", () => {
    const items = [{ disabled: true }, {}, {}, { disabled: true }]

    expect(edgeEnabled(items, "first")).toBe(1)
    expect(edgeEnabled(items, "last")).toBe(2)
    expect(edgeEnabled([{ disabled: true }], "first")).toBe(-1)
  })
})

describe("dataAttributes", () => {
  test("prefixes the keys and drops undefined", () => {
    expect(dataAttributes({ action: "x", skip: undefined })).toEqual({ "data-action": "x" })
    expect(dataAttributes(undefined)).toEqual({})
  })
})

describe("commitOnce", () => {
  test("commits once until reset", () => {
    const gate = commitOnce()

    expect(gate.take()).toBe(true)
    expect(gate.take()).toBe(false)
    gate.reset()
    expect(gate.take()).toBe(true)
  })
})
