// molly: Settings has ten pages, all drawn by `quiet/settings/`. This is their route: `/settings?tab=<page>`.
export type SettingsRootTab = "appearance" | "models" | "usage" | "environments" | "providers" | "forges" | "extensions" | "shortcuts" | "safety" | "bench" | "about"

/** What Settings shows: one of its pages. */
export type SettingsView = { type: "root"; tab: SettingsRootTab }

const rootTabs: Record<SettingsRootTab, true> = {
  appearance: true,
  models: true,
  usage: true,
  environments: true,
  providers: true,
  forges: true,
  extensions: true,
  shortcuts: true,
  safety: true,
  bench: true,
  about: true,
}

export function isRootTab(value: string): value is SettingsRootTab {
  return Object.hasOwn(rootTabs, value)
}

/**
 * The page a link names. Plain `/settings` and a link to a page Settings no longer has (an old `?tab=general`, a saved
 * route) open Appearance, the first page.
 */
export function parseSettingsView(search: string): SettingsView {
  const tab = new URLSearchParams(search).get("tab")

  return { type: "root", tab: tab && isRootTab(tab) ? tab : "appearance" }
}

export function settingsViewUrl(view: SettingsView) {
  return view.tab === "appearance" ? "/settings" : `/settings?tab=${view.tab}`
}
