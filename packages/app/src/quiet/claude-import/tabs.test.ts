import { describe, expect, test } from "bun:test"
import { isTabKey, tabAfter } from "./tabs"

describe("tabAfter", () => {
  test("the arrows go round the tabs and Home and End go to the ends", () => {
    expect(tabAfter("instructions", "ArrowRight")).toBe("agent")
    expect(tabAfter("presets", "ArrowRight")).toBe("instructions")
    expect(tabAfter("instructions", "ArrowLeft")).toBe("presets")
    expect(tabAfter("skill", "ArrowLeft")).toBe("agent")
    expect(tabAfter("skill", "Home")).toBe("instructions")
    expect(tabAfter("skill", "End")).toBe("presets")
  })

  test("only the keys of a tab list are taken", () => {
    expect(isTabKey("ArrowLeft")).toBe(true)
    expect(isTabKey("Enter")).toBe(false)
    expect(isTabKey("ArrowDown")).toBe(false)
  })
})
