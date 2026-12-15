import { useLanguage } from "@/runtime/i18n/language"
import type { CommandPaletteEntry } from "@/shell/commands/palette"
import type { SettingsRootTab } from "./route"
import { useSettingsSurface } from "./surface"

// molly: Settings has these pages and nothing else to search, so the palette lists the pages themselves.
const pages = [
  { tab: "appearance", title: "quiet.settings.nav.appearance" },
  { tab: "models", title: "quiet.settings.nav.models" },
  { tab: "usage", title: "quiet.settings.nav.usage" },
  { tab: "projects", title: "quiet.settings.nav.projects" },
  { tab: "providers", title: "quiet.settings.nav.providers" },
  { tab: "servers", title: "quiet.settings.nav.servers" },
  { tab: "forges", title: "quiet.settings.nav.forges" },
  { tab: "extensions", title: "quiet.settings.nav.extensions" },
  { tab: "shortcuts", title: "quiet.settings.nav.shortcuts" },
  { tab: "safety", title: "quiet.settings.nav.safety" },
  { tab: "bench", title: "quiet.settings.nav.bench" },
  { tab: "about", title: "quiet.settings.nav.about" },
] as const satisfies readonly { tab: SettingsRootTab; title: Parameters<ReturnType<typeof useLanguage>["t"]>[0] }[]

/** The Settings pages whose name contains the query, for the command palette; selecting one opens it. */
export function createSettingsPaletteEntries() {
  const language = useLanguage()
  const surface = useSettingsSurface()

  return {
    items(query: string): CommandPaletteEntry[] {
      const value = query.trim().toLocaleLowerCase()

      if (!value) return []
      const category = language.t("palette.group.settings")

      return pages.flatMap((page) => {
        const title = language.t(page.title)

        if (!title.toLocaleLowerCase().includes(value)) return []

        return [{ id: `setting:${page.tab}`, type: "setting" as const, title, category, setting: { tab: page.tab } }]
      })
    },
    select(entry: CommandPaletteEntry) {
      if (entry.setting) surface.open(entry.setting.tab)
    },
  }
}
