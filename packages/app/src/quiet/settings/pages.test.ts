import { describe, expect, test } from "bun:test"
import { quietSettingsNav, quietSettingsPage } from "./pages"

describe("quietSettingsPage", () => {
  test("names the pages molly draws", () => {
    expect(quietSettingsPage({ type: "root", tab: "appearance" })).toBe("appearance")
    expect(quietSettingsPage({ type: "root", tab: "safety" })).toBe("safety")
    expect(quietSettingsPage({ type: "root", tab: "bench" })).toBe("bench")
    expect(quietSettingsPage({ type: "root", tab: "models" })).toBe("models")
  })

  test("leaves every other tab and a project view to upstream", () => {
    expect(quietSettingsPage({ type: "root", tab: "general" })).toBeUndefined()
    expect(quietSettingsPage({ type: "root", tab: "providers" })).toBeUndefined()
    expect(quietSettingsPage({ type: "project", tab: "appearance" })).toBeUndefined()
  })
})

describe("quietSettingsNav", () => {
  const nav = quietSettingsNav("safety", (key) => key)
  const items = nav.type === "settings" ? nav.items : []

  test("marks only the open page", () => {
    expect(items.filter((item) => item.active).map((item) => item.key)).toEqual(["safety"])

    const models = quietSettingsNav("models", (key) => key)

    expect((models.type === "settings" ? models.items : []).filter((item) => item.active).map((item) => item.key)).toEqual(["models"])
  })

  test("puts Bench under Developer and ends with the way back", () => {
    const bench = items.findIndex((item) => item.indent)

    expect(items[bench - 1]?.label).toBe("developer")
    expect(items[bench]?.key).toBe("bench")
    expect(items.at(-1)).toMatchObject({ key: "back", back: true })
  })

  test("every key but the way back is a settings tab", () => {
    const tabs = new Set(["appearance", "models", "safety", "bench", "providers"])

    expect(items.filter((item) => !item.back).every((item) => tabs.has(item.key))).toBe(true)
  })
})
