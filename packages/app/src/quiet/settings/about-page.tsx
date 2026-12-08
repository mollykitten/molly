import { createMemo, createSignal, onCleanup, Show, untrack } from "solid-js"
import { writeClipboard } from "@opencode/session-ui/copy"
import { useDialog } from "@opencode/ui/context/dialog"
import {
  INITIAL_ABOUT_COPY_STATE,
  selectAboutCopyView,
  transitionAboutCopy,
  type AboutCopyEffect,
  type AboutCopyEvent,
} from "@/settings/about/machine"
import { useLanguage } from "@/runtime/i18n/language"
import { usePlatform } from "@/runtime/platform/platform"
import { Contribution } from "@/runtime/plugin/render"
import { QuietUpdates } from "@opencode/gui-plugins/updater/quiet"
import { showToast } from "@/shell/notifications/toast"
import { claudeImportClient, type ClaudeImportApi } from "../claude-import/client"
import { openClaudeImport } from "../claude-import/open"
import { requestOnboarding } from "../onboarding/open"
import { Button, Inline, LinkButton, Section, SettingsPage } from "@molly/quiet-kit"
import { messageOf, useSettingsRpc } from "./data"
// The license dialog this page opens is styled by the upstream settings sheet (`settings-notices*`).
import "@/settings/settings.css"

/**
 * Settings, About: Molly's name, the version and the one line that credits OpenCode and opens its license. The licenses
 * of what Molly ships are owed to their authors, so this page stays whatever else Settings drops. Under it, the way back
 * into the setup: bringing a Claude Code setup over, which the first run offers once.
 *
 * The name, the version (press to copy it) and the two links are what upstream's `SettingsAbout` shows, rebuilt from the
 * kit with its copy state machine and its notices dialog so the page sits on the same grid as every other.
 */
export function AboutPage() {
  const language = useLanguage()
  const t = language.t
  const platform = usePlatform()
  const dialog = useDialog()
  const { ctx } = useSettingsRpc()

  const [copyState, setCopyState] = createSignal(INITIAL_ABOUT_COPY_STATE)
  const copy = createMemo(() => selectAboutCopyView(copyState()))
  const version = () => platform.version ?? t("settings.about.devVersion")
  const versionLabel = () => t("settings.about.version", { version: version() })
  let copyTimer: ReturnType<typeof setTimeout> | undefined

  const dispatchCopy = (event: AboutCopyEvent) =>
    untrack(() => {
      const previous = copyState()
      const next = transitionAboutCopy(previous, event)

      if (next.state !== previous) setCopyState(next.state)
      next.effects.forEach(runCopyEffect)
    })

  function runCopyEffect(effect: AboutCopyEffect) {
    if (effect.type === "timer.clear") return clearTimeout(copyTimer)

    if (effect.type === "timer.schedule") {
      clearTimeout(copyTimer)
      copyTimer = setTimeout(() => dispatchCopy({ type: effect.event, attempt: effect.attempt }), effect.delayMs)

      return
    }

    if (effect.type === "toast.failed") return showToast({ variant: "error", title: t("settings.about.copyVersionFailed") })

    const attempt = effect.attempt
    // Plain-HTTP LAN origins have no `navigator.clipboard`; `writeClipboard` falls back to a selected textarea there.
    void Promise.try(() =>
      platform.writeClipboardText ? platform.writeClipboardText(effect.text).then(() => true) : writeClipboard(effect.text),
    ).then(
      (written) => dispatchCopy({ type: written ? "copy.succeeded" : "copy.failed", attempt }),
      () => dispatchCopy({ type: "copy.failed", attempt }),
    )
  }

  onCleanup(() => dispatchCopy({ type: "disposed" }))

  const showNotices = async () => {
    // The license texts load only when someone reads them.
    const loaded = await import("@/settings/about/notices/dialog").catch(() => undefined)

    if (!loaded) {
      showToast({ variant: "error", title: t("settings.about.notices.loadFailed") })

      return
    }

    void dialog.show(() => <loaded.default />)
  }

  // The license files sit in the app's Resources, next to Electron's and Chromium's. Only the desktop app has them.
  const openLicenses = async () => {
    const opened = await Promise.try(() => platform.openLicenses?.()).catch(() => false)

    if (!opened) showToast({ variant: "error", title: t("settings.about.licenses.failed") })
  }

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
    <SettingsPage
      page="about"
      width="prose"
      title={t("settings.about.title")}
      description={
        <Inline gap={3}>
          <span>
            {language.rich("settings.about.version", {
              version: <bdi dir="ltr">{version()}</bdi>,
            })}
          </span>
          <LinkButton
            disabled={copy().disabled}
            onClick={() => dispatchCopy({ type: "copy.requested", text: versionLabel() })}
          >
            {t(copy().copied ? "common.copied" : "ui.message.copy")}
          </LinkButton>
        </Inline>
      }
    >
      <Inline gap={5} wrap quiet="aboutCredits">
        <LinkButton onClick={() => void showNotices()}>{t("settings.about.basedOn")}</LinkButton>
        <LinkButton onClick={() => void showNotices()}>{t("settings.about.notices.title")}</LinkButton>
        <Show when={platform.openLicenses}>
          <LinkButton onClick={() => void openLicenses()}>{t("settings.about.licenses.open")}</LinkButton>
        </Show>
      </Inline>

      {/* The updater's own rows (desktop only): the Quiet shell shows no plugin settings sections. */}
      <Contribution plugin="updater">{() => <QuietUpdates />}</Contribution>

      <Section
        quiet="aboutSetup"
        title={t("quiet.claudeImport.setup.title")}
        description={t("quiet.claudeImport.setup.hint")}
        gap={3}
      >
        <Inline gap={2} wrap>
          <Button quiet="importFromClaudeCode" onClick={openClaudeImport}>
            {t("quiet.claudeImport.setup.action")}
          </Button>
          <Button quiet="runSetupAgain" disabled={!ctx()} onClick={() => void runSetupAgain()}>
            {t("quiet.onboarding.about.rerun")}
          </Button>
        </Inline>
      </Section>
    </SettingsPage>
  )
}
