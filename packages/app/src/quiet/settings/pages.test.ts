import { describe, expect, test } from "bun:test"
import { parseSettingsView } from "@/settings/route"
import { QUIET_SETTINGS_TABS, quietSettingsNav, quietSettingsPage } from "./pages"

describe("quietSettingsPage", () => {
  test("every page Settings has is a Quiet page", () => {
    QUIET_SETTINGS_TABS.forEach((tab) => expect(quietSettingsPage({ type: "root", tab })).toBe(tab))
  })

  // Settings never shows anything upstream drew: a link to a page that is gone ends on a Quiet page.
  test("a link to a page that is gone ends on a Quiet page", () => {
    const gone = ["general", "notifications", "projects", "workspaces", "servers", "experimental"]

    gone.forEach((tab) => expect(QUIET_SETTINGS_TABS).toContain(quietSettingsPage(parseSettingsView(`?tab=${tab}`))))
    expect(QUIET_SETTINGS_TABS).toContain(quietSettingsPage(parseSettingsView("?server=local&project=%2Fwork")))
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

  test("has no way into upstream's settings", () => {
    const labels = items.map((item) => item.label)

    expect(labels).not.toContain("More settings")
    expect(items.map((item) => item.key)).toEqual(["appearance", "models", "usage", "environments", "providers", "forges", "extensions", "shortcuts", "safety", "bench", "bench", "about", "back"])
  })

  test("puts Bench under Developer and ends with the way back", () => {
    const bench = items.findIndex((item) => item.indent)

    expect(items[bench - 1]?.label).toBe("developer")
    expect(items[bench]?.key).toBe("bench")
    expect(items.at(-1)).toMatchObject({ key: "back", back: true })
  })

  test("every key but the way back is a settings tab", () => {
    const tabs = new Set<string>(QUIET_SETTINGS_TABS)

    expect(items.filter((item) => !item.back).every((item) => tabs.has(item.key))).toBe(true)
  })
})
