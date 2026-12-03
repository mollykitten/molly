import { For, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { createAppearanceSettingsController } from "@/settings/general/controllers"
import type { ReduceMotion } from "@/settings/model"
import { Row, SectionHead, Segment } from "./parts"
import "./settings.css"

// The rest of Appearance: what the window itself looks like, apart from the Quiet block above it (theme, background,
// accent). Fonts, the zoom level and reduced motion were upstream's Appearance rows; they take the page's Safety-style
// rows here. Presentational: `QuietInterfaceSection` below feeds it from the real settings.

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
    <section class="qs-section qs-interface" data-quiet="interfaceSection">
      <SectionHead title={props.title} hint={props.hint} />

      <Row title={props.motion.title} hint={props.motion.hint}>
        <Segment
          label={props.motion.title}
          items={props.motion.items}
          value={props.motion.value}
          onChange={props.motion.onChange}
        />
      </Row>

      <Show when={props.zoom}>
        {(zoom) => (
          <Row title={zoom().title} hint={zoom().hint}>
            <select
              class="qs-select"
              data-action="settings-zoom"
              aria-label={zoom().title}
              value={String(zoom().value)}
              onChange={(event) => zoom().onChange(Number(event.currentTarget.value))}
            >
              <For each={zoom().options}>
                {(option) => (
                  <option value={String(option.value)} selected={option.value === zoom().value}>
                    {option.label}
                  </option>
                )}
              </For>
            </select>
          </Row>
        )}
      </Show>

      <For each={props.fonts}>
        {(font) => (
          <Row title={font.title} hint={font.hint}>
            <input
              class="qs-input"
              data-action={font.action}
              type="text"
              aria-label={font.title}
              value={font.value}
              placeholder={font.placeholder}
              spellcheck={false}
              autocorrect="off"
              autocomplete="off"
              autocapitalize="off"
              style={{ "font-family": font.family }}
              onInput={(event) => font.onInput(event.currentTarget.value)}
            />
          </Row>
        )}
      </For>
    </section>
  )
}

/** The real thing: the same stores upstream's Appearance page wrote to. */
export function QuietInterfaceSection() {
  const t = useLanguage().t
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

  return (
    <QuietInterface
      title={t("quiet.settings.interface.title")}
      hint={t("quiet.settings.interface.hint")}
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
