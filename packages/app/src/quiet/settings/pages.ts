import type { QuietNav, QuietSettingsPage } from "../shell/model"

/**
 * The settings pages molly draws itself (the Quiet screens 09, 16 and 15, and Models), by the tab that opens them. Every
 * other tab stays upstream's page in upstream's settings screen.
 */
export const QUIET_SETTINGS_TABS = ["appearance", "models", "safety", "bench"] as const

export function quietSettingsPage(view: { type: string; tab?: string }): QuietSettingsPage | undefined {
  if (view.type !== "root") return undefined

  return QUIET_SETTINGS_TABS.find((tab) => tab === view.tab)
}

/**
 * The navigation of the real settings screen: the artboards' items (Appearance, Models, Safety, Developer with Bench
 * under it) with the two the screens do not have pages for yet left out (Memory, Flags), then "More settings", which opens upstream's settings (its own
 * navigation lists every other page), and the way back. The keys are settings tab ids, except `back`.
 */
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
      item("safety", { active: page === "safety" }),
      { ...item("bench"), key: "bench", label: label("developer"), active: false },
      item("bench", { active: page === "bench", indent: true }),
      item("providers"),
      item("back", { back: true }),
    ],
  }
}
