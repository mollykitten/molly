import { useLanguage } from "@/runtime/i18n/language"
import { createClaudeImportData } from "./data"
import { claudeImportTab, closeClaudeImport } from "./open"
import { QuietClaudeImport } from "./panel"
import { PerServer } from "../settings/per-server"

function ClaudeImportBody() {
  const data = createClaudeImportData()

  return <QuietClaudeImport {...data} initialTab={claudeImportTab()} onClose={closeClaudeImport} />
}

/**
 * Settings, Import from Claude Code, in place of the page it was opened from. It is mounted only while it is open, and the
 * panel reads Claude's files when it mounts: opening Settings, or any other page of it, reads nothing.
 */
export function ClaudeImportPage() {
  const t = useLanguage().t

  return <PerServer title={t("quiet.claudeImport.title")}>{() => <ClaudeImportBody />}</PerServer>
}
