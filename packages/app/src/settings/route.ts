// molly: Settings has these pages, all drawn by `quiet/settings/`. This is their route: `/settings?tab=<page>`.
export type SettingsRootTab = "appearance" | "models" | "usage" | "projects" | "providers" | "servers" | "forges" | "extensions" | "shortcuts" | "safety" | "bench" | "about"

/** What Settings shows: one of its pages. */
/** The providers a link may open the key form of: the ones Molly's own screens send a person to. */
const CONNECTABLE = ["openrouter"]

export type SettingsView = {
  type: "root"
  tab: SettingsRootTab
  /** The server the per-server pages show, when another than the one Settings opened from. */
  server?: string
  /** A provider whose key form the Providers page opens at once (the Models page sends a person there for OpenRouter). */
  connect?: string
}

const rootTabs: Record<SettingsRootTab, true> = {
  appearance: true,
  models: true,
  usage: true,
  projects: true,
  providers: true,
  servers: true,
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

/** The pages that do not say which server they show. */
const WITHOUT_SERVER: Partial<Record<SettingsRootTab, true>> = { appearance: true, servers: true, shortcuts: true, about: true }

/**
 * The server a page was told to show. A page without the server choice has none, so what it does (running the setup again
 * from About) stays on the server Settings opened from; the address keeps the choice for the next per-server page.
 */
export function chosenServer(view: SettingsView) {
  return WITHOUT_SERVER[view.tab] ? undefined : view.server
}

/** The Providers page with a provider's key form open, on the server the person is looking at. */
export function connectView(from: SettingsView, provider: string): SettingsView {
  const view: SettingsView = { type: "root", tab: "providers", connect: provider }

  if (from.server) view.server = from.server

  return view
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
  const view: SettingsView = { type: "root", tab: page }
  const server = params.get("server")

  // Only a link that names a page of its own keeps its server: one to a page that is gone starts over.
  if (server && tab && isRootTab(tab)) view.server = server

  if (page === "providers" && connect) view.connect = connect

  return view
}

export function settingsViewUrl(view: SettingsView) {
  const params = new URLSearchParams()

  // A server is read only next to the name of a page, so Appearance names itself when it carries one.
  if (view.tab !== "appearance" || view.server) params.set("tab", view.tab)

  if (view.server) params.set("server", view.server)

  if (view.connect && view.tab === "providers") params.set("connect", view.connect)
  const search = params.toString()

  return search ? `/settings?${search}` : "/settings"
}
