import { describe, expect, test } from "bun:test"
import { formatCost, formatTokens } from "./format"

describe("formatCost", () => {
  test("keeps small runs visible and rounds larger ones", () => {
    expect(formatCost(0)).toBe("$0.00")
    expect(formatCost(0.004)).toBe("<$0.01")
    expect(formatCost(0.47)).toBe("$0.47")
    expect(formatCost(3.456)).toBe("$3.46")
    expect(formatCost(250.4)).toBe("$250")
  })
})

describe("formatTokens", () => {
  test("abbreviates thousands and millions", () => {
    expect(formatTokens(0)).toBe("0")
    expect(formatTokens(842)).toBe("842")
    expect(formatTokens(12_400)).toBe("12.4k")
    expect(formatTokens(64_000)).toBe("64k")
    expect(formatTokens(250_000)).toBe("250k")
    expect(formatTokens(1_300_000)).toBe("1.3M")
  })
})
