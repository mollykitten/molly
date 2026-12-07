import { describe, expect, test } from "bun:test"
import { isRootTab, parseSettingsView, settingsViewUrl, type SettingsView } from "./route"

const pages = ["appearance", "models", "usage", "environments", "providers", "forges", "extensions", "shortcuts", "safety", "bench", "about"] as const

describe("settings route", () => {
  test("plain /settings is Appearance, the first page", () => {
    expect(settingsViewUrl({ type: "root", tab: "appearance" })).toBe("/settings")
    expect(parseSettingsView("")).toEqual({ type: "root", tab: "appearance" })
  })

  test("round trips every page", () => {
    pages.forEach((tab) => {
      const view: SettingsView = { type: "root", tab }

      expect(parseSettingsView(new URL(settingsViewUrl(view), "http://localhost").search)).toEqual(view)
    })
  })

  // Settings has no such page any more, and a link, a restored route or a plugin may still name one.
  test("a link to a page that is gone opens Appearance", () => {
    const gone = ["general", "notifications", "projects", "workspaces", "servers", "experimental"]

    gone.forEach((tab) => expect(parseSettingsView(`?tab=${tab}`)).toEqual({ type: "root", tab: "appearance" }))
    expect(parseSettingsView("?tab=some-plugin-page")).toEqual({ type: "root", tab: "appearance" })
    expect(parseSettingsView("?server=wsl%3ADebian&project=%2Fwork&tab=general")).toEqual({ type: "root", tab: "appearance" })
    expect(parseSettingsView("?tab=constructor")).toEqual({ type: "root", tab: "appearance" })
  })

  test("knows exactly the eight pages", () => {
    pages.forEach((tab) => expect(isRootTab(tab)).toBe(true))
    expect(isRootTab("general")).toBe(false)
    expect(isRootTab("toString")).toBe(false)
  })
})
