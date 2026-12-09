import { createMemo, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { serverPagesConnection } from "@/settings/servers/machine"
import { SettingsServerDataScope } from "@/settings/server-scope"
import { useSettingsSurface } from "@/settings/surface"
import { EmptyState, SettingsPage } from "@molly/quiet-kit"
import { createClaudeImportData } from "./data"
import { claudeImportTab, closeClaudeImport } from "./open"
import { QuietClaudeImport } from "./panel"

function Status() {
  const t = useLanguage().t

  return (
    <SettingsPage page="claude-import" title={t("quiet.claudeImport.title")}>
      <EmptyState tone="loading">{t("quiet.settings.loading")}</EmptyState>
    </SettingsPage>
  )
}

function ClaudeImportBody() {
  const data = createClaudeImportData()

  return <QuietClaudeImport {...data} initialTab={claudeImportTab()} onClose={closeClaudeImport} />
}

/**
 * Settings, Import from Claude Code, in place of the page it was opened from. It is mounted only while it is open, and the
 * panel reads Claude's files when it mounts: opening Settings, or any other page of it, reads nothing.
 */
export function ClaudeImportPage() {
  const surface = useSettingsSurface()

  const reachable = createMemo(() => {
    const entry = surface.server()

    return entry && serverPagesConnection(entry.availability)
  })

  return (
    <Show when={reachable()} keyed fallback={<Status />}>
      {(server) => (
        <SettingsServerDataScope server={server}>
          <ClaudeImportBody />
        </SettingsServerDataScope>
      )}
    </Show>
  )
}
