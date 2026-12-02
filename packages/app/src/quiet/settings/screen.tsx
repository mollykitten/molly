import { Match, Show, Switch } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { PluginSettingsSections } from "@/runtime/plugin/settings-page-view"
import { useSettingsSurface } from "@/settings/surface"
import { useQuietScreen, useQuietSettings, useQuietTopbar } from "../shell/layout"
import { QuietBench } from "./bench"
import { createBenchData, createSafetyData } from "./data"
import { quietSettingsNav, quietSettingsPage } from "./pages"
import { QuietSafety } from "./safety"
import "./settings.css"

/** The muted tail of the top bar: screens 15 and 16 name their section, 09 has none. */
const SUFFIX = {
  appearance: undefined,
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

  const page = () => quietSettingsPage(surface.view()) ?? "appearance"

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
