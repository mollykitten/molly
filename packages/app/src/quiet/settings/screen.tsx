import { Match, onCleanup, onMount, Show, Switch } from "solid-js"
import { useDialog } from "@opencode/ui/context/dialog"
import { useLanguage } from "@/runtime/i18n/language"
import { PluginSettingsSections } from "@/runtime/plugin/settings-page-view"
import { useSettingsSurface } from "@/settings/surface"
import { useQuietScreen, useQuietSettings, useQuietTopbar } from "../shell/layout"
import { QuietBench } from "./bench"
import { createBenchData, createSafetyData } from "./data"
import { QuietInterfaceSection } from "./interface"
import { ModelsPage } from "./models-page"
import { quietSettingsNav, quietSettingsPage } from "./pages"
import { QuietSafety } from "./safety"
import "./settings.css"

/** The muted tail of the top bar: screens 15 and 16 name their section, 09 has none. */
const SUFFIX = {
  appearance: undefined,
  models: "quiet.settings.nav.models",
  safety: "quiet.settings.nav.safety",
  bench: "quiet.settings.nav.developer",
} as const

/**
 * molly's settings screen for the Quiet theme (screens 09, 16 and 15), in place of upstream's tab list: the navigation
 * and the top bar go to the Quiet shell, the page renders into its `main`. Upstream's settings stay as they are for
 * the pages molly does not draw and for every other theme (see `settings/shell.tsx`).
 */
export function QuietSettingsScreen() {
  const language = useLanguage()
  const surface = useSettingsSurface()

  const dialog = useDialog()

  const page = () => quietSettingsPage(surface.view()) ?? "appearance"

  // Escape leaves Settings, as it does upstream, wherever focus is (the screen has no focus root of its own).
  onMount(() => {
    const leave = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || dialog.active) return

      // A control with its own use for Escape (the class mode editor, the project list) handles it first.
      if (event.target instanceof Element && event.target.closest("[role='listbox'], .qs-cell-edit")) return

      event.preventDefault()
      surface.close()
    }

    document.addEventListener("keydown", leave)
    onCleanup(() => document.removeEventListener("keydown", leave))
  })

  useQuietScreen(() => "settings")
  useQuietSettings(page, () => quietSettingsNav(page(), (key) => language.t(`quiet.settings.nav.${key}`)))
  useQuietTopbar(() => ({
    type: "title",
    text: language.t("quiet.settings.title"),
    suffix: SUFFIX[page()] && language.t(SUFFIX[page()]!),
  }))

  return (
    <Switch>
      <Match when={page() === "appearance"}>
        <PluginSettingsSections page="appearance" />
        <QuietInterfaceSection />
      </Match>
      <Match when={page() === "models"}>
        <ModelsPage />
      </Match>
      <Match when={page() === "safety"}>
        <SafetyPage />
      </Match>
      <Match when={page() === "bench"}>
        <BenchPage />
      </Match>
    </Switch>
  )
}

function Status(props: { loading: boolean; failure: string | undefined; retry: () => void; empty?: string }) {
  const t = useLanguage().t

  return (
    <div class="qs-empty" role={props.failure ? "alert" : "status"}>
      {props.failure ? t("quiet.settings.unavailable", { reason: props.failure }) : (props.empty ?? t("quiet.settings.loading"))}
      <Show when={props.failure}>
        {" "}
        <a
          href="#"
          class="qs-link"
          onClick={(event) => {
            event.preventDefault()
            props.retry()
          }}
        >
          {t("quiet.settings.retry")}
        </a>
      </Show>
    </div>
  )
}

function SafetyPage() {
  const data = createSafetyData()

  return (
    <Show when={data.ready()} fallback={<Status loading={data.loading()} failure={data.failure()} retry={data.retry} />}>
      <QuietSafety {...data.props} />
    </Show>
  )
}

function BenchPage() {
  const data = createBenchData()

  return (
    <Show when={data.ready()} fallback={<Status loading={data.loading()} failure={data.failure()} retry={data.retry} />}>
      <QuietBench {...data.props} />
    </Show>
  )
}
