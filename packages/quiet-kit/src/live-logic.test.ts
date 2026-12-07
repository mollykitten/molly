import { describe, expect, test } from "bun:test"
import { createSwapTracker, elapsedSeconds } from "./live-logic"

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
