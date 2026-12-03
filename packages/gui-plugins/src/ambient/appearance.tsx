import { For, Show, type JSX } from "solid-js"
import type { SetupContext } from "@opencode/plugin/gui"
import { useTheme, type ColorScheme } from "@opencode/ui/theme/context"
import { FieldCanvas } from "./canvas"
import { defaults } from "./defaults"
import { AsciiField } from "./field.js"
import { fieldOptions } from "./options"
import type definition from "./index"

const schemes = ["dark", "light", "system"] as const

const modes = ["off", "cats", "whales", "none"] as const

const accents = [
  { id: "mint", value: "#9FE3C1" },
  { id: "peach", value: "#F2B8A0" },
  { id: "lavender", value: "#B9C4FF" },
  { id: "lemon", value: "#F4E3A1" },
] as const

type Mode = (typeof modes)[number]

/**
 * The Quiet block of Settings › Appearance (screen 09): theme, background, accent, levels and a live preview of the
 * background behind a miniature start screen. The settings screen puts the interface rows (fonts, zoom, motion) under it.
 */
export function AppearancePage(props: {
  ctx: SetupContext<typeof definition>
  /** The page heading, which the Quiet settings screen supplies. */
  intro?: JSX.Element
}) {
  const ctx = props.ctx
  const look = ctx.stores.look
  const theme = useTheme()

  const mode = (): Mode => (look.value.enabled ? look.value.creature : "off")

  const pickMode = (next: Mode) =>
    look.update((draft) => {
      draft.enabled = next !== "off"

      if (next !== "off") draft.creature = next
    })

  const preset = () => accents.find((item) => item.value.toLowerCase() === look.value.accent.toLowerCase())
  const raw = () => look.value.accent.toUpperCase()
  const pickAccent = (value: string) => look.update((draft) => void (draft.accent = value))

  const level = (key: "field" | "density" | "creatureOpacity", max: number, step: number, text: (value: number) => string) => (
    <div data-slot="appearance-level">
      <div data-slot="appearance-level-head">
        <label for={`ambient-${key}`}>{ctx.t(`${key}.title`)}</label>
        <span data-slot="appearance-value">{text(look.value[key])}</span>
      </div>
      <input
        id={`ambient-${key}`}
        data-slot="ambient-range"
        type="range"
        min={0}
        max={max}
        step={step}
        value={look.value[key]}
        disabled={key === "creatureOpacity" && mode() === "none"}
        onInput={(event) => {
          const value = event.currentTarget.valueAsNumber
          look.update((draft) => void (draft[key] = value))
        }}
      />
    </div>
  )

  const segment = <T extends string>(title: string, items: readonly T[], current: () => T, label: (item: T) => string, pick: (item: T) => void) => (
    <div role="group" aria-label={title} data-slot="appearance-segment" data-quiet={title === ctx.t("theme.title") ? "themeSegment" : undefined}>
      <For each={items}>
        {(item) => (
          <button type="button" aria-pressed={current() === item} onClick={() => pick(item)}>
            {label(item)}
          </button>
        )}
      </For>
    </div>
  )

  return (
    <div data-component="quiet-appearance">
      <div data-slot="appearance-controls" data-quiet="leftColumn">
        <Show when={props.intro}>
          <div data-slot="appearance-intro" data-quiet="intro">
            {props.intro}
          </div>
        </Show>
        <section data-quiet="themeSection" data-slot="appearance-section">
          <h3>{ctx.t("theme.title")}</h3>
          {segment(
            ctx.t("theme.title"),
            schemes,
            () => theme.colorScheme(),
            (item) => ctx.t(`theme.${item}`),
            (item: ColorScheme) => theme.setColorScheme(item),
          )}
          <p data-slot="appearance-hint">
            {theme.colorScheme() === "system"
              ? ctx.t("theme.hint.system", { mode: ctx.t(`theme.${ctx.appearance.mode()}`).toLowerCase() })
              : ctx.t("theme.hint")}
          </p>
        </section>

        <section data-quiet="backgroundSection" data-slot="appearance-section">
          <h3>{ctx.t("background.title")}</h3>
          {segment(ctx.t("background.title"), modes, mode, (item) => ctx.t(`background.${item}`), pickMode)}
          <p data-slot="appearance-hint">{ctx.t(`background.hint.${mode()}`)}</p>
        </section>

        <section data-quiet="accentSection" data-slot="appearance-section" data-tight="">
          <h3>{ctx.t("accent.title")}</h3>
          <div role="group" aria-label={ctx.t("accent.title")} data-slot="appearance-swatches">
            <For each={accents}>
              {(item) => (
                <button
                  type="button"
                  aria-label={ctx.t(`accent.${item.id}`)}
                  aria-pressed={preset()?.id === item.id}
                  onClick={() => pickAccent(item.value)}
                >
                  <span aria-hidden="true" style={{ background: AsciiField.readableAccent(item.value, ctx.appearance.mode()) }} />
                </button>
              )}
            </For>
            <label data-slot="appearance-custom" for="ambient-custom">
              <input
                id="ambient-custom"
                type="color"
                data-selected={preset() ? undefined : ""}
                value={look.value.accent.toLowerCase()}
                onInput={(event) => pickAccent(event.currentTarget.value.toUpperCase())}
              />
              {ctx.t("accent.custom")} <span data-slot="appearance-value">{raw()}</span>
            </label>
          </div>
          <p data-slot="appearance-hint">
            {ctx.appearance.mode() === "light"
              ? ctx.t("accent.hint.light", { color: AsciiField.readableAccent(look.value.accent, "light") })
              : ctx.t("accent.hint")}
          </p>
        </section>

        <section data-quiet="levelsSection" data-slot="appearance-section" data-levels="">
          <h3>{ctx.t("levels.title")}</h3>
          {level("field", 0.6, 0.01, (value) => value.toFixed(2))}
          {level("density", 1, 0.05, (value) => `${Math.round(value * 100)}%`)}
          {level("creatureOpacity", 1, 0.02, (value) => `${Math.round(value * 100)}%`)}
        </section>

        <div data-slot="appearance-reset" data-quiet="resetRow">
          <button type="button" onClick={() => look.set({ ...defaults })}>
            {ctx.t("reset")}
          </button>
          <span data-slot="appearance-hint">{ctx.t("reset.hint")}</span>
        </div>
      </div>

      <section data-slot="appearance-preview" data-quiet="previewSection">
        <h3 data-slot="visually-hidden">{ctx.t("preview.title")}</h3>
        <div data-slot="appearance-stage" data-quiet="previewBox">
          <Show when={look.value.enabled}>
            <FieldCanvas component="ambient-preview-field" options={() => fieldOptions(ctx)} />
          </Show>
          <div aria-hidden="true" data-slot="appearance-mini">
            <div data-slot="appearance-mini-heading">{ctx.t("preview.heading")}</div>
            <div data-slot="appearance-mini-composer" data-quiet="previewCard">
              <div data-slot="appearance-mini-placeholder">{ctx.t("preview.placeholder")}</div>
              <div data-slot="appearance-mini-row">
                <span>{ctx.t("preview.project")} ▾</span>
                <span>{ctx.t("preview.agent")} ▾</span>
                <span data-slot="appearance-mini-send">
                  <ctx.ui.Icon name="arrow-up" />
                </span>
              </div>
            </div>
          </div>
        </div>
        <p data-slot="appearance-hint">{ctx.t(`preview.note.${mode()}`)}</p>
      </section>
    </div>
  )
}
