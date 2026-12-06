import { createSignal } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { useTheme } from "@opencode/ui/theme/context"
// oxlint-disable-next-line no-restricted-imports -- Lab fixture for the app's Quiet shell, which is the app's own code
import { ui } from "@/runtime/plugin/ui"
import { Frame } from "../../../app/src/quiet/fixture/frame"
import { settingsNav } from "../../../app/src/quiet/fixture/mockup"
import appCatalog from "../../../app/src/runtime/i18n/en"
import { SettingsPage } from "../../../app/src/quiet/kit"
import { QuietAppearanceBlock } from "../../../app/src/quiet/settings/appearance-block"
import { QuietInterface } from "../../../app/src/quiet/settings/interface"
import { QuietNotifications } from "../../../app/src/quiet/settings/notifications"
import { quietSettingsNav } from "../../../app/src/quiet/settings/pages"
import { defaults } from "./defaults"
import en from "./i18n/en"

// Screen 09 on the mockup's defaults: the real Appearance page of the Quiet settings screen, one kit column: the Quiet
// block (drawn by the app from the `ambient` plugin's data), Interface and Notifications. The plugin's store is stood in
// for here; the Lab gives the page its stylesheet and catalog. The shell is the app's.

const dictionary: Readonly<Record<string, string>> = en

const template = (text: string, params?: Record<string, string | number>) =>
  text.replace(/{{\s*([^}]+?)\s*}}/g, (_, key: string) => String(params?.[key] ?? ""))

function AppearanceLab(props: { interface?: boolean }) {
  const theme = useTheme()

  const [look, setLook] = createStore({
    ...defaults,
    enabled: true,
    creature: "cats" as const,
    field: 0.11,
    density: 0.45,
    creatureOpacity: 0.42,
  })

  const ctx = {
    stores: {
      look: {
        get value() {
          return look
        },
        update: (change: (draft: typeof look) => void) => setLook(produce(change)),
        set: (next: typeof look) => setLook({ ...next }),
      },
    },
    t: (key: string, params?: Record<string, string | number>) => template(dictionary[key] ?? key, params),
    appearance: { mode: theme.mode, font: () => '"JetBrains Mono", ui-monospace, monospace' },
    ui,
  }

  // SAFETY: the page reads only the look store, `t`, the appearance and `ui` from its context, which is all this stands in for.
  const pageCtx = ctx as never

  return (
    <SettingsPage page="appearance" title={ctx.t("appearance.title")} description={ctx.t("appearance.description")}>
      <QuietAppearanceBlock ctx={pageCtx} />
      {props.interface ? (
        <>
          <InterfaceLab />
          <NotificationsLab />
        </>
      ) : null}
    </SettingsPage>
  )
}

/** The rest of Appearance on its own memory: the controls change it, the real section writes the app's settings. */
function InterfaceLab() {
  const [motion, setMotion] = createSignal<"system" | "on" | "off">("system")
  const [zoom, setZoom] = createSignal(1)
  const [fonts, setFonts] = createStore({ ui: "", code: "", terminal: "" })

  const font = (id: "ui" | "code" | "terminal", action: string, title: string, hint: string, placeholder: string) => ({
    action,
    title,
    hint,
    get value() {
      return fonts[id]
    },
    placeholder,
    family: "inherit",
    onInput: (value: string) => setFonts(id, value),
  })

  return (
    <QuietInterface
      title="Interface"
      hint="Language, fonts, zoom and motion of the app window."
      motion={{
        title: "Reduce motion",
        hint: "Reduce animations or match your system",
        items: [
          { value: "system", label: "System" },
          { value: "on", label: "On" },
          { value: "off", label: "Off" },
        ],
        get value() {
          return motion()
        },
        onChange: setMotion,
      }}
      zoom={{
        title: "Zoom",
        hint: "Make text and controls larger across the app",
        options: [0.75, 0.9, 1, 1.1, 1.25, 1.5].map((value) => ({ value, label: `${Math.round(value * 100)}%` })),
        get value() {
          return zoom()
        },
        onChange: setZoom,
      }}
      fonts={[
        font("ui", "settings-ui-font", "UI Font", "Customize the font used throughout the interface", "Inter"),
        font("code", "settings-code-font", "Code Font", "Customize the font used in code blocks", "JetBrains Mono"),
        font("terminal", "settings-terminal-font", "Terminal Font", "Customize the font used in the terminal", "JetBrains Mono"),
      ]}
    />
  )
}

/** Notifications on a memory of their own: the switches change it, the real section writes the app's settings. */
function NotificationsLab() {
  const [on, setOn] = createStore<Record<string, boolean>>({
    notifyFinished: true,
    notifyAttention: true,
    notifyFailed: true,
    notifyNames: true,
    notifySound: false,
  })

  const row = (quiet: string, key: string) => ({
    quiet,
    title: appStrings[`quiet.settings.notifications.${key}.title`] ?? key,
    hint: appStrings[`quiet.settings.notifications.${key}.hint`] ?? key,
    get checked() {
      return on[quiet] ?? false
    },
    onChange: (checked: boolean) => setOn(quiet, checked),
  })

  return (
    <QuietNotifications
      title={appStrings["quiet.settings.notifications.title"] ?? "Notifications"}
      hint={appStrings["quiet.settings.notifications.hint"] ?? ""}
      rows={[
        row("notifyFinished", "finished"),
        row("notifyAttention", "attention"),
        row("notifyFailed", "failed"),
        row("notifyNames", "names"),
        row("notifySound", "sound"),
      ]}
    />
  )
}

export default {
  title: "Quiet/Appearance",
  id: "quiet-appearance",
  parameters: { layout: "fullscreen" },
}

export const Appearance = {
  render: () => (
    <Frame screen="settings" topbar={{ type: "title", text: "Settings" }} nav={settingsNav}>
      <AppearanceLab />
    </Frame>
  ),
}

const appStrings: Readonly<Record<string, string>> = appCatalog

/**
 * Screen 09 as the real window renders it: the real navigation of the Quiet settings screen (the mockup's differs, and
 * the fidelity state above keeps the mockup's), the Quiet block and, under it, fonts, zoom and reduced motion.
 */
export const AppearanceWithInterface = {
  render: () => (
    <Frame
      screen="settings"
      topbar={{ type: "title", text: "Settings" }}
      nav={quietSettingsNav("appearance", (key) => appStrings[`quiet.settings.nav.${key}`] ?? key)}
    >
      <AppearanceLab interface />
    </Frame>
  ),
}
