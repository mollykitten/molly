import { describe, expect, test } from "bun:test"
import { NAV_WIDTH, WIDTH_KEY, navWidth } from "./width"

describe("the sidebar's width", () => {
  test("a kept width within the range is used as it is, rounded to a pixel", () => {
    expect(navWidth("300")).toBe(300)
    expect(navWidth("251.6")).toBe(252)
  })

  test("a width out of the range is held at its edge", () => {
    expect(navWidth("120")).toBe(NAV_WIDTH.min)
    expect(navWidth("9000")).toBe(NAV_WIDTH.max)
    expect(navWidth("-40")).toBe(NAV_WIDTH.min)
  })

  test("nothing kept, or something that is not a width, gives the default", () => {
    for (const raw of [null, "", "  ", "wide", "NaN", "Infinity", "1px"]) expect(navWidth(raw)).toBe(NAV_WIDTH.initial)
  })

  test("the key the width is kept under", () => {
    expect(WIDTH_KEY).toBe("quiet.nav.width")
  })
})
