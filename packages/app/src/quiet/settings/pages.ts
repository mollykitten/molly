import type { SettingsView } from "@/settings/route"
import type { QuietNav, QuietSettingsPage } from "../shell/model"

/**
 * The settings pages molly draws itself (the Quiet screens 09, 16 and 15, Models, Providers, Servers, Extensions, Shortcuts and About).
 * Settings has no other pages: upstream's settings shell is gone, and the route (`settings/route.ts`) maps a link to a page that no
 * longer exists to Appearance.
 */
export const QUIET_SETTINGS_TABS = ["appearance", "models", "usage", "projects", "providers", "servers", "forges", "extensions", "shortcuts", "safety", "bench", "about"] as const

export function quietSettingsPage(view: SettingsView): QuietSettingsPage {
  return view.tab
}

export function quietSettingsNav(page: QuietSettingsPage, label: (key: string) => string): QuietNav {
  const item = (key: string, extra?: { active?: boolean; indent?: boolean; back?: boolean }) => ({
    key,
    label: label(key),
    active: extra?.active ?? false,
    indent: extra?.indent,
    back: extra?.back,
  })

  return {
    type: "settings",
    items: [
      item("appearance", { active: page === "appearance" }),
      item("models", { active: page === "models" }),
      item("usage", { active: page === "usage" }),
      item("projects", { active: page === "projects" }),
      item("providers", { active: page === "providers" }),
      item("servers", { active: page === "servers" }),
      item("forges", { active: page === "forges" }),
      item("extensions", { active: page === "extensions" }),
      item("shortcuts", { active: page === "shortcuts" }),
      item("safety", { active: page === "safety" }),
      { ...item("bench"), key: "bench", label: label("developer"), active: false },
      item("bench", { active: page === "bench", indent: true }),
      item("about", { active: page === "about" }),
      item("back", { back: true }),
    ],
  }
}
