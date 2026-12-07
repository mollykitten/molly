import { For, Show } from "solid-js"
import { usePlugin } from "@opencode/plugin/gui"
import type { AmbientDefinition } from "@opencode/gui-plugins/ambient/quiet"
import { useLanguage, type LanguagePreference } from "@/runtime/i18n/language"
import { Contribution } from "@/runtime/plugin/render"
import { createAppearanceSettingsController } from "@/settings/general/controllers"
import type { ReduceMotion } from "@/settings/model"
import { Row, Section, Segmented, Select, SettingsPage, TextField } from "@opencode/quiet-kit"
import { QuietAppearanceBlock } from "./appearance-block"
import { QuietNotificationsFeed } from "./notifications"

// The rest of Appearance: what the window itself looks like, apart from the Quiet block above it (theme, background,
// accent). Fonts, the zoom level and reduced motion were upstream's Appearance rows; they take the page's rows here.
// Presentational: `QuietInterfaceFeed` below feeds it from the real settings.

export type QuietFont = {
  /** The `data-action` of the field, which the settings search jumps to. */
  action: string
  title: string
  hint: string
  value: string
  placeholder: string
  family: string
  onInput: (value: string) => void
}

export type QuietInterfaceProps = {
  title: string
  hint: string
  /** The display language: the system's, or one chosen. */
  language?: {
    title: string
    hint: string
    options: readonly { value: LanguagePreference; label: string }[]
    value: LanguagePreference
    onChange: (value: LanguagePreference) => void
  }
  motion: {
    title: string
    hint: string
    items: readonly { value: ReduceMotion; label: string }[]
    value: ReduceMotion
    onChange: (value: ReduceMotion) => void
  }
  /** Absent where the window has no zoom to set (the web). */
  zoom?: {
    title: string
    hint: string
    options: readonly { value: number; label: string }[]
    value: number
    onChange: (value: number) => void
  }
  fonts: readonly QuietFont[]
}

export function QuietInterface(props: QuietInterfaceProps) {
  return (
    <Section quiet="interfaceSection" title={props.title} description={props.hint}>
      <Show when={props.language}>
        {(language) => (
          <Row title={language().title} description={language().hint}>
            <Select
              label={language().title}
              action="settings-language"
              items={language().options}
              value={language().value}
              onChange={language().onChange}
            />
          </Row>
        )}
      </Show>

      <Row title={props.motion.title} description={props.motion.hint}>
        <Segmented
          label={props.motion.title}
          items={props.motion.items}
          value={props.motion.value}
          onChange={props.motion.onChange}
        />
      </Row>

      <Show when={props.zoom}>
        {(zoom) => (
          <Row title={zoom().title} description={zoom().hint}>
            <Select
              label={zoom().title}
              action="settings-zoom"
              items={zoom().options}
              value={zoom().value}
              onChange={zoom().onChange}
            />
          </Row>
        )}
      </Show>

      <For each={props.fonts}>
        {(font) => (
          <Row title={font.title} description={font.hint}>
            <TextField
              action={font.action}
              label={font.title}
              value={font.value}
              placeholder={font.placeholder}
              autocorrect="off"
              autocapitalize="off"
              style={{ "font-family": font.family }}
              onInput={font.onInput}
            />
          </Row>
        )}
      </For>
    </Section>
  )
}

/** The real thing: the same stores upstream's Appearance page wrote to. */
export function QuietInterfaceFeed() {
  const language = useLanguage()
  const t = language.t
  const appearance = createAppearanceSettingsController()

  const motion = [
    { value: "system", label: t("settings.appearance.row.reduceMotion.system") },
    { value: "on", label: t("settings.appearance.row.reduceMotion.on") },
    { value: "off", label: t("settings.appearance.row.reduceMotion.off") },
  ] as const

  const font = (
    id: "ui" | "code" | "terminal",
    action: string,
    key: "uiFont" | "font" | "terminalFont",
    set: (value: string) => void,
  ): QuietFont => ({
    action,
    title: t(`settings.general.row.${key}.title`),
    hint: t(`settings.general.row.${key}.description`),
    get value() {
      return appearance.fonts[id]().value
    },
    get placeholder() {
      return appearance.fonts[id]().placeholder
    },
    get family() {
      return appearance.fonts[id]().family
    },
    onInput: set,
  })

  // The two languages Molly is written in, and whatever else is already chosen (an older setting can name another).
  const languages = (value: LanguagePreference) =>
    [
      { value: "system", label: t("quiet.settings.interface.language.system") },
      { value: "en", label: language.label("en") },
      { value: "ru", label: language.label("ru") },
      ...(value === "system" || value === "en" || value === "ru" ? [] : [{ value, label: language.label(value) }]),
    ] satisfies { value: LanguagePreference; label: string }[]

  return (
    <QuietInterface
      title={t("quiet.settings.interface.title")}
      hint={t("quiet.settings.interface.hint")}
      language={{
        title: t("settings.general.row.language.title"),
        hint: t("settings.general.row.language.description"),
        get options() {
          return languages(language.preference())
        },
        get value() {
          return language.preference()
        },
        onChange: language.setPreference,
      }}
      motion={{
        title: t("settings.appearance.row.reduceMotion.title"),
        hint: t("settings.appearance.row.reduceMotion.description"),
        items: motion,
        get value() {
          return appearance.reduceMotion.current()
        },
        onChange: appearance.reduceMotion.select,
      }}
      zoom={
        appearance.zoom.available()
          ? {
              title: t("settings.appearance.row.zoom.title"),
              hint: t("settings.appearance.row.zoom.description"),
              options: appearance.zoom.options.map((value) => ({ value, label: appearance.zoom.label(value) })),
              get value() {
                return appearance.zoom.current()
              },
              onChange: (value) => {
                const level = appearance.zoom.options.find((option) => option === value)

                if (level !== undefined) appearance.zoom.select(level)
              },
            }
          : undefined
      }
      fonts={[
        font("ui", "settings-ui-font", "uiFont", appearance.fonts.setUI),
        font("code", "settings-code-font", "font", appearance.fonts.setCode),
        font("terminal", "settings-terminal-font", "terminalFont", appearance.fonts.setTerminal),
      ]}
    />
  )
}

/** The plugin's description of the page, where the plugin's context is. */
function PluginDescription() {
  const ctx = usePlugin<AmbientDefinition>()

  return <>{ctx.t("appearance.description")}</>
}

function PluginBlock() {
  return <QuietAppearanceBlock ctx={usePlugin<AmbientDefinition>()} />
}

/**
 * The whole Appearance page, one kit column: the Quiet block of the `ambient` plugin (theme, background, accent, levels and
 * the live preview), then Interface and Notifications. The frame and the title are the app's, outside the plugin's error
 * boundary, so the page keeps its rows when the plugin is off or fails; the block and the description are the plugin's.
 */
export function QuietAppearancePage() {
  const t = useLanguage().t

  return (
    <SettingsPage
      page="appearance"
      title={t("quiet.settings.nav.appearance")}
      description={<Contribution plugin="ambient">{() => <PluginDescription />}</Contribution>}
    >
      <Contribution plugin="ambient">{() => <PluginBlock />}</Contribution>
      <QuietInterfaceFeed />
      <QuietNotificationsFeed />
    </SettingsPage>
  )
}
