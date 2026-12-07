// molly: Settings has ten pages, all drawn by `quiet/settings/`. This is their route: `/settings?tab=<page>`.
export type SettingsRootTab = "appearance" | "models" | "usage" | "environments" | "providers" | "forges" | "extensions" | "shortcuts" | "safety" | "bench" | "about"

/** What Settings shows: one of its pages. */
/** The providers a link may open the key form of: the ones Molly's own screens send a person to. */
const CONNECTABLE = ["openrouter"]

export type SettingsView = {
  type: "root"
  tab: SettingsRootTab
  /** A provider whose key form the Providers page opens at once (the Models page sends a person there for OpenRouter). */
  connect?: string
}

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
  const params = new URLSearchParams(search)
  const tab = params.get("tab")
  const connect = CONNECTABLE.find((id) => id === params.get("connect"))
  const page = tab && isRootTab(tab) ? tab : "appearance"

  return page === "providers" && connect ? { type: "root", tab: page, connect } : { type: "root", tab: page }
}

export function settingsViewUrl(view: SettingsView) {
  if (view.tab === "appearance") return "/settings"

  return view.connect && view.tab === "providers"
    ? `/settings?tab=providers&connect=${encodeURIComponent(view.connect)}`
    : `/settings?tab=${view.tab}`
}
