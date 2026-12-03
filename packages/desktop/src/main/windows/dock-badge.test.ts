import { describe, expect, test } from "bun:test"
import { createDockBadge, dockBadgeText } from "./dock-badge"

describe("dockBadgeText", () => {
  test("sums the windows' counts", () => {
    expect(dockBadgeText([1, 2, 3])).toBe("6")
  })

  test("is empty when nothing waits", () => {
    expect(dockBadgeText([])).toBe("")
    expect(dockBadgeText([0, 0])).toBe("")
  })

  test("ignores a negative count", () => {
    expect(dockBadgeText([2, -5])).toBe("2")
  })
})

describe("createDockBadge", () => {
  const setup = () => {
    const applied: string[] = []

    return { applied, badge: createDockBadge<string>((text) => applied.push(text)) }
  }

  test("shows the sum over windows and updates as one window changes", () => {
    const { applied, badge } = setup()

    badge.set("a", 2)
    badge.set("b", 1)
    badge.set("a", 4)

    expect(applied).toEqual(["2", "3", "5"])
  })

  test("a closed window takes its share back", () => {
    const { applied, badge } = setup()

    badge.set("a", 2)
    badge.set("b", 1)
    badge.clear("a")
    badge.clear("b")

    expect(applied).toEqual(["2", "3", "1", ""])
  })

  test("zero removes a window's share, and the badge goes when the last one does", () => {
    const { applied, badge } = setup()

    badge.set("a", 1)
    badge.set("a", 0)

    expect(applied).toEqual(["1", ""])
  })

  test("touches the Dock only when the text changes", () => {
    const { applied, badge } = setup()

    badge.set("a", 0)
    badge.clear("a")
    badge.set("a", 2)
    badge.set("a", 2)
    badge.set("b", 0)

    expect(applied).toEqual(["2"])
  })
})
