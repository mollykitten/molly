import { SettingsAbout } from "@/settings/about/about"
import { useLanguage } from "@/runtime/i18n/language"
import { openClaudeImport } from "../claude-import/open"
import { SectionHead } from "./parts"
import "@/settings/settings.css"
import "./settings.css"
import "../claude-import/claude-import.css"

/**
 * Settings, About: Molly's name, the version and the one line that credits OpenCode and opens its license. The licenses
 * of what Molly ships are owed to their authors, so this page stays whatever else Settings drops. Under it, the way back
 * into the setup: bringing a Claude Code setup over, which the first run offers once.
 */
export function AboutPage() {
  const t = useLanguage().t

  return (
    <div class="qs-page settings-about" data-page="about">
      <SettingsAbout active />
      <section class="qs-section qs-about-setup" data-quiet="aboutSetup">
        <SectionHead title={t("quiet.claudeImport.setup.title")} hint={t("quiet.claudeImport.setup.hint")} />
        <div class="qs-bench-buttons">
          <button type="button" data-quiet="importFromClaudeCode" onClick={openClaudeImport}>
            {t("quiet.claudeImport.setup.action")}
          </button>
        </div>
      </section>
    </div>
  )
}
