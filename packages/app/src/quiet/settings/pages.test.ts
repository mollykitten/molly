import { describe, expect, test } from "bun:test"
import type { SettingsRootTab } from "@/settings/route"
import { QUIET_SETTINGS_TABS, quietSettingsNav, quietSettingsPage } from "./pages"

describe("quietSettingsPage", () => {
  test("names the pages molly draws", () => {
    expect(quietSettingsPage({ type: "root", tab: "appearance" })).toBe("appearance")
    expect(quietSettingsPage({ type: "root", tab: "safety" })).toBe("safety")
    expect(quietSettingsPage({ type: "root", tab: "bench" })).toBe("bench")
    expect(quietSettingsPage({ type: "root", tab: "models" })).toBe("models")
    expect(quietSettingsPage({ type: "root", tab: "providers" })).toBe("providers")
    expect(quietSettingsPage({ type: "root", tab: "about" })).toBe("about")
  })

  // The settings screen redirects whatever this does not name, so Settings never shows a page that is not Quiet's.
  test("names nothing for a tab Settings no longer has, a plugin page or a project view", () => {
    const gone = ["general", "notifications", "shortcuts", "projects", "workspaces", "extensions", "servers", "experimental"]

    gone.forEach((tab) => expect(quietSettingsPage({ type: "root", tab })).toBeUndefined())
    expect(quietSettingsPage({ type: "root", tab: "some-plugin-page" })).toBeUndefined()
    expect(quietSettingsPage({ type: "project", tab: "appearance" })).toBeUndefined()
  })

  test("the pages are exactly the tabs in QUIET_SETTINGS_TABS", () => {
    const every: Record<SettingsRootTab, true> = {
      general: true,
      appearance: true,
      notifications: true,
      shortcuts: true,
      projects: true,
      workspaces: true,
      providers: true,
      models: true,
      extensions: true,
      servers: true,
      experimental: true,
      about: true,
      safety: true,
      bench: true,
    }

    Object.keys(every).forEach((tab) =>
      expect(quietSettingsPage({ type: "root", tab })).toBe(
        QUIET_SETTINGS_TABS.find((quiet) => quiet === tab),
      ),
    )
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
    expect(items.map((item) => item.key)).toEqual(["appearance", "models", "providers", "safety", "bench", "bench", "about", "back"])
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
