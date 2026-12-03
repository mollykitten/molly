import type { QuietNav, QuietSettingsPage } from "../shell/model"

/**
 * The settings pages molly draws itself (the Quiet screens 09, 16 and 15, Models, Providers and About), by the tab that opens
 * them. Settings has no other pages: upstream's settings shell is gone, so a tab that names one (a saved link, a plugin
 * page, a project's settings) lands on Appearance.
 */
export const QUIET_SETTINGS_TABS = ["appearance", "models", "providers", "safety", "bench", "about"] as const

/** The page a view shows, or `undefined` for a view that names a page Settings does not have. */
export function quietSettingsPage(view: { type: string; tab?: string }): QuietSettingsPage | undefined {
  if (view.type !== "root") return undefined

  return QUIET_SETTINGS_TABS.find((tab) => tab === view.tab)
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
      item("providers", { active: page === "providers" }),
      item("safety", { active: page === "safety" }),
      { ...item("bench"), key: "bench", label: label("developer"), active: false },
      item("bench", { active: page === "bench", indent: true }),
      item("about", { active: page === "about" }),
      item("back", { back: true }),
    ],
  }
}
