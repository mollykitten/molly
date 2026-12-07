import { describe, expect, test } from "bun:test"
import { createSwapTracker, elapsedSeconds, thousands } from "./live-logic"

describe("elapsedSeconds", () => {
  test("whole seconds, rounded down", () => {
    expect(elapsedSeconds(1_000, 1_000)).toBe(0)
    expect(elapsedSeconds(1_000, 1_999)).toBe(0)
    expect(elapsedSeconds(1_000, 13_400)).toBe(12)
  })

  test("a clock behind the start reads zero, not a negative time", () => {
    expect(elapsedSeconds(5_000, 4_000)).toBe(0)
  })
})

describe("createSwapTracker", () => {
  test("the first label is where the button starts, not a swap", () => {
    expect(createSwapTracker().seen("Send")).toBe(false)
  })

  test("Send to Stop and back are two swaps; the same label again is none", () => {
    const swap = createSwapTracker()
    swap.seen("Send")

    expect(swap.seen("Stop")).toBe(true)
    expect(swap.seen("Stop")).toBe(false)
    expect(swap.seen("Send")).toBe(true)
  })

  test("a button that is gone for a moment and comes back with another label still swaps", () => {
    const swap = createSwapTracker()
    swap.seen("Stop")

    expect(swap.seen(null)).toBe(false)
    expect(swap.seen("Send")).toBe(true)
  })
})

describe("thousands", () => {
  test("one decimal under a hundred thousand, as the mockup's 0.3k", () => {
    expect(thousands(340, "en")).toBe("0.3")
    expect(thousands(1_840, "en")).toBe("1.8")
    expect(thousands(18_400, "en")).toBe("18.4")
    expect(thousands(50, "en")).toBe("0.1")
  })

  test("whole thousands from a hundred on, also when the decimal would round up to it", () => {
    expect(thousands(99_960, "en")).toBe("100")
    expect(thousands(245_300, "en")).toBe("245")
    expect(thousands(1_250_000, "en")).toBe("1,250")
  })

  test("nothing written reads 0, not 0.0", () => {
    expect(thousands(0, "en")).toBe("0")
    expect(thousands(Number.NaN, "en")).toBe("0")
  })

  test("a few tokens read as the least the line shows, so it never ticks from 0 to 0.0", () => {
    expect(thousands(1, "en")).toBe("0.1")
    expect(thousands(40, "en")).toBe("0.1")
  })

  test("the decimal mark follows the language", () => {
    expect(thousands(340, "ru")).toBe("0,3")
  })
})

