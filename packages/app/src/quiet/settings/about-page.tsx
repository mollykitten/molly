import { SettingsAbout } from "@/settings/about/about"
import { useLanguage } from "@/runtime/i18n/language"
import { showToast } from "@/shell/notifications/toast"
import { claudeImportClient, type ClaudeImportApi } from "../claude-import/client"
import { openClaudeImport } from "../claude-import/open"
import { requestOnboarding } from "../onboarding/open"
import { messageOf, useSettingsRpc } from "./data"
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
  const { ctx } = useSettingsRpc()

  // The server forgets that the setup was done; the window then opens it (it also hears the server's own `changed`).
  const runSetupAgain = async () => {
    const entry = ctx()

    if (!entry) return

    try {
      // SAFETY: the real `rpc` is generic over the definition and answers each with its own client; `ClaudeImportApi` spells the two definitions it is called with out as overloads, which TypeScript does not match against a generic.
      // oxlint-disable-next-line anti-slop/no-chained-type-assertions -- the generic-to-overloads gap is the whole reason for the cast
      await claudeImportClient(entry.sdk.api as unknown as ClaudeImportApi).resetOnboarding()
      requestOnboarding()
    } catch (failure) {
      showToast({ title: t("quiet.onboarding.about.failed"), description: messageOf(failure) })
    }
  }

  return (
    <div class="qs-page settings-about" data-page="about">
      <SettingsAbout active />
      <section class="qs-section qs-about-setup" data-quiet="aboutSetup">
        <SectionHead title={t("quiet.claudeImport.setup.title")} hint={t("quiet.claudeImport.setup.hint")} />
        <div class="qs-bench-buttons">
          <button type="button" data-quiet="importFromClaudeCode" onClick={openClaudeImport}>
            {t("quiet.claudeImport.setup.action")}
          </button>
          <button type="button" data-quiet="runSetupAgain" disabled={!ctx()} onClick={() => void runSetupAgain()}>
            {t("quiet.onboarding.about.rerun")}
          </button>
        </div>
      </section>
    </div>
  )
}
