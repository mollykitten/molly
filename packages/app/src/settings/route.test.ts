import { describe, expect, test } from "bun:test"
import { chosenServer, connectView, isRootTab, parseSettingsView, settingsViewUrl, type SettingsView } from "./route"

const pages = ["appearance", "models", "usage", "projects", "providers", "servers", "forges", "extensions", "shortcuts", "safety", "bench", "about"] as const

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

  test("Providers can name a provider whose key form opens, and no other page keeps it", () => {
    const view: SettingsView = { type: "root", tab: "providers", connect: "openrouter" }

    expect(settingsViewUrl(view)).toBe("/settings?tab=providers&connect=openrouter")
    expect(parseSettingsView(new URL(settingsViewUrl(view), "http://localhost").search)).toEqual(view)
    expect(parseSettingsView("?tab=models&connect=openrouter")).toEqual({ type: "root", tab: "models" })
    expect(settingsViewUrl({ type: "root", tab: "models", connect: "openrouter" })).toBe("/settings?tab=models")
    // A link cannot open the form of any other provider.
    expect(parseSettingsView("?tab=providers&connect=openai")).toEqual({ type: "root", tab: "providers" })
  })

  test("a page keeps the server it shows", () => {
    const views: SettingsView[] = [
      { type: "root", tab: "models", server: "ssh:build" },
      { type: "root", tab: "appearance", server: "ssh:build" },
      { type: "root", tab: "providers", server: "http://build.example:4096", connect: "openrouter" },
    ]

    views.forEach((view) =>
      expect(parseSettingsView(new URL(settingsViewUrl(view), "http://localhost").search)).toEqual(view),
    )
  })

  test("sending a person to a provider's key form stays on the server they chose", () => {
    expect(connectView({ type: "root", tab: "models", server: "ssh:build" }, "openrouter")).toEqual({
      type: "root",
      tab: "providers",
      server: "ssh:build",
      connect: "openrouter",
    })
    expect(connectView({ type: "root", tab: "models" }, "openrouter")).toEqual({
      type: "root",
      tab: "providers",
      connect: "openrouter",
    })
  })

  test("a chosen server counts only on the pages that show which one it is", () => {
    const withoutChoice = ["appearance", "servers", "shortcuts", "about"]

    pages.forEach((tab) =>
      expect(chosenServer({ type: "root", tab, server: "ssh:build" })).toBe(
        withoutChoice.includes(tab) ? undefined : "ssh:build",
      ),
    )
  })

  // Settings has no such page any more, and a link, a restored route or a plugin may still name one.
  test("a link to a page that is gone opens Appearance", () => {
    const gone = ["general", "notifications", "environments", "workspaces", "experimental"]

    gone.forEach((tab) => expect(parseSettingsView(`?tab=${tab}`)).toEqual({ type: "root", tab: "appearance" }))
    expect(parseSettingsView("?tab=some-plugin-page")).toEqual({ type: "root", tab: "appearance" })
    expect(parseSettingsView("?server=wsl%3ADebian&project=%2Fwork&tab=general")).toEqual({ type: "root", tab: "appearance" })
    expect(parseSettingsView("?tab=constructor")).toEqual({ type: "root", tab: "appearance" })
  })

  test("knows exactly these pages", () => {
    pages.forEach((tab) => expect(isRootTab(tab)).toBe(true))
    expect(isRootTab("general")).toBe(false)
    expect(isRootTab("toString")).toBe(false)
  })
})
