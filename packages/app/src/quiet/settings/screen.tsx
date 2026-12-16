import { createEffect, createMemo, Match, on, onCleanup, onMount, Show, Switch } from "solid-js"
import { useDialog } from "@opencode/ui/context/dialog"
import { useLanguage } from "@/runtime/i18n/language"
import { useSettingsSurface } from "@/settings/surface"
import { useQuietScreen, useQuietSettings, useQuietTopbar } from "../shell/layout"
import { QuietBench } from "./bench"
import { QuietDeveloperSandbox } from "./developer"
import { createBenchData, createDeveloperSandboxData, createSafetyData } from "./data"
import { QuietAppearancePage } from "./interface"
import { AboutPage } from "./about-page"
import { ModelsPage } from "./models-page"
import { ExtensionsPage } from "./extensions-page"
import { ProjectsPage } from "../projects/projects-page"
import { ClaudeImportPage } from "../claude-import/claude-import-page"
import { closeClaudeImport, isClaudeImportOpen } from "../claude-import/open"
import { UsagePage } from "../usage/usage-page"
import { ProvidersPage } from "./providers-page"
import { ForgesPage } from "./forges-page"
import { ServersPage } from "./servers-page"
import { PerServer } from "./per-server"
import { ShortcutsPage } from "./shortcuts-page"
import { quietSettingsNav, quietSettingsPage } from "./pages"
import { QuietSafety } from "./safety"
import { createLearnApply } from "./learning-data"
import { EmptyState, LinkButton, SettingsHeadControl, SettingsPage } from "@molly/quiet-kit"

/** The muted tail of the top bar: screens 15 and 16 name their section, 09 has none. */
const SUFFIX = {
  appearance: undefined,
  models: "quiet.settings.nav.models",
  usage: "quiet.settings.nav.usage",
  projects: "quiet.settings.nav.projects",
  providers: "quiet.settings.nav.providers",
  servers: "quiet.settings.nav.servers",
  forges: "quiet.settings.nav.forges",
  about: "quiet.settings.nav.about",
  safety: "quiet.settings.nav.safety",
  extensions: "quiet.settings.nav.extensions",
  shortcuts: "quiet.settings.nav.shortcuts",
  bench: "quiet.settings.nav.developer",
} as const

/**
 * molly's settings screen (screens 09, 16 and 15, Models, Providers and About): the navigation and the top bar go to the
 * Quiet shell, the page renders into its `main`. It is the only settings screen; upstream's is gone (`settings/shell.tsx`).
 */
export function QuietSettingsScreen() {
  const language = useLanguage()
  const surface = useSettingsSurface()

  const dialog = useDialog()

  // A memo: the import screen closes when the page changes, not when the same page shows another server.
  const page = createMemo(() => quietSettingsPage(surface.view()))

  // Escape leaves Settings, as it does upstream, wherever focus is (the screen has no focus root of its own).
  onMount(() => {
    const leave = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || dialog.active) return

      // A control with its own use for Escape (the class mode editor, the project list) handles it first.
      if (event.target instanceof Element && event.target.closest("[role='listbox']")) return

      event.preventDefault()
      surface.close()
    }

    document.addEventListener("keydown", leave)
    onCleanup(() => document.removeEventListener("keydown", leave))
  })

  // The import screen takes the place of the page it was opened from; going to another page, or out of Settings, ends it.
  createEffect(on(page, closeClaudeImport, { defer: true }))
  onCleanup(closeClaudeImport)

  useQuietScreen(() => "settings")
  useQuietSettings(page, () => quietSettingsNav(page(), (key) => language.t(`quiet.settings.nav.${key}`)))
  useQuietTopbar(() => ({
    type: "title",
    text: language.t("quiet.settings.title"),
    suffix: SUFFIX[page()] && language.t(SUFFIX[page()]!),
  }))

  return (
    <Show when={!isClaudeImportOpen()} fallback={<ClaudeImportPage />}>
      <Switch>
        <Match when={page() === "appearance"}>
          <QuietAppearancePage />
        </Match>
        <Match when={page() === "models"}>
          <ModelsPage />
        </Match>
        <Match when={page() === "usage"}>
          <UsagePage />
        </Match>
        <Match when={page() === "projects"}>
          <ProjectsPage />
        </Match>
        <Match when={page() === "providers"}>
          <ProvidersPage />
        </Match>
        <Match when={page() === "servers"}>
          <ServersPage />
        </Match>
        <Match when={page() === "forges"}>
          <ForgesPage />
        </Match>
        <Match when={page() === "extensions"}>
          <ExtensionsPage />
        </Match>
        <Match when={page() === "shortcuts"}>
          <ShortcutsPage />
        </Match>
        <Match when={page() === "about"}>
          <AboutPage />
        </Match>
        <Match when={page() === "safety"}>
          <PerServer title={language.t("quiet.safety.title")}>{() => <SafetyPage />}</PerServer>
        </Match>
        <Match when={page() === "bench"}>
          <PerServer title={language.t("quiet.settings.nav.bench")}>{() => <BenchPage />}</PerServer>
        </Match>
      </Switch>
    </Show>
  )
}

function Status(props: { loading: boolean; failure: string | undefined; retry: () => void; empty?: string }) {
  const t = useLanguage().t

  return (
    <SettingsPage>
      <EmptyState
        tone={props.failure ? "error" : "loading"}
        action={props.failure ? <LinkButton onClick={props.retry}>{t("quiet.settings.retry")}</LinkButton> : undefined}
      >
        {props.failure ? t("quiet.settings.unavailable", { reason: props.failure }) : (props.empty ?? t("quiet.settings.loading"))}
      </EmptyState>
    </SettingsPage>
  )
}

function SafetyPage() {
  const data = createSafetyData()
  const learning = createLearnApply()

  return (
    <Show when={data.ready()} fallback={<Status loading={data.loading()} failure={data.failure()} retry={data.retry} />}>
      <QuietSafety
        {...data.props}
        learning={
          learning.apply() === undefined ? undefined : { apply: learning.apply()!, error: learning.error(), onApply: learning.set }
        }
      />
    </Show>
  )
}

function BenchPage() {
  const data = createBenchData()
  const sandbox = createDeveloperSandboxData()

  return (
    <>
      <Show when={data.ready()} fallback={<Status loading={data.loading()} failure={data.failure()} retry={data.retry} />}>
        <QuietBench {...data.props} />
      </Show>
      {/* Apart from the runs: shown only when the server answers for safety, so a server without it just has the runs. */}
      <Show when={sandbox.ready()}>
        <SettingsHeadControl control={undefined}>
          <QuietDeveloperSandbox {...sandbox.props} />
        </SettingsHeadControl>
      </Show>
    </>
  )
}
