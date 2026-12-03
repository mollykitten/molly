import { describe, expect, test } from "bun:test"
import { createDockBadge, dockBadgeText } from "./dock-badge"

describe("dockBadgeText", () => {
  // Every window counts the same waiting sessions, so two windows showing 2 must not make 4.
  test("shows the largest count, not the sum", () => {
    expect(dockBadgeText([2, 2])).toBe("2")
    expect(dockBadgeText([1, 3, 2])).toBe("3")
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

  test("shows the largest over windows and updates as one window changes", () => {
    const { applied, badge } = setup()

    badge.set("a", 2)
    badge.set("b", 2)
    badge.set("a", 4)
    badge.set("b", 4)

    expect(applied).toEqual(["2", "4"])
  })

  test("a count that is not a whole number takes the window's share away", () => {
    const { applied, badge } = setup()

    badge.set("a", 2)
    badge.set("a", 2.5)

    expect(applied).toEqual(["2", ""])
  })

  test("a closed window takes its share back", () => {
    const { applied, badge } = setup()

    badge.set("a", 2)
    badge.set("b", 3)
    badge.clear("b")
    badge.clear("a")

    expect(applied).toEqual(["2", "3", "2", ""])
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
