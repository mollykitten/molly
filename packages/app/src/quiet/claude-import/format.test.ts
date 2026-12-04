import { describe, expect, test } from "bun:test"
import { formatDay, formatSize, isLong, PREVIEW_LINES } from "./format"

describe("formatSize", () => {
  test("bytes, then one decimal of a unit under ten, then whole numbers", () => {
    expect(formatSize(0)).toBe("0 B")
    expect(formatSize(812)).toBe("812 B")
    expect(formatSize(1024)).toBe("1 KB")
    expect(formatSize(1480)).toBe("1.4 KB")
    expect(formatSize(9840)).toBe("9.6 KB")
    expect(formatSize(52_000)).toBe("51 KB")
    expect(formatSize(3 * 1024 * 1024)).toBe("3 MB")
  })

  test("a number that is not a size is nothing", () => {
    expect(formatSize(-1)).toBe("")
    expect(formatSize(Number.NaN)).toBe("")
  })
})

describe("formatDay", () => {
  const now = Date.UTC(2026, 11, 5, 12)

  test("this year has no year, another has", () => {
    expect(formatDay(Date.UTC(2026, 10, 26, 12), now, "en-US")).toBe("Nov 26")
    expect(formatDay(Date.UTC(2025, 10, 26, 12), now, "en-US")).toBe("Nov 26, 2025")
  })
})

describe("isLong", () => {
  test("a few short lines fit; more lines or a long wrapping line do not", () => {
    expect(isLong("one\ntwo\nthree")).toBe(false)
    expect(isLong(Array.from({ length: PREVIEW_LINES + 1 }, () => "x").join("\n"))).toBe(true)
    expect(isLong("x".repeat(96 * PREVIEW_LINES + 1))).toBe(true)
    expect(isLong("x".repeat(96 * PREVIEW_LINES))).toBe(false)
    expect(isLong("")).toBe(false)
  })
})
