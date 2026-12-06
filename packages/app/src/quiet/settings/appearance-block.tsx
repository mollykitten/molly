import { For } from "solid-js"
import { useTheme, type ColorScheme } from "@opencode/ui/theme/context"
import {
  AppearancePreview,
  AsciiField,
  accents,
  lookDefaults,
  modes,
  schemes,
  type AmbientContext,
  type Mode,
} from "@opencode/gui-plugins/ambient/quiet"
import { Button, Inline, Mono, Section, Segmented, Stack, Text } from "../kit"
import "./appearance.css"

/**
 * The Quiet block of Appearance (screen 09): theme, background, accent and levels of the live background, with its preview
 * beside them. Built from the kit; the data is the `ambient` plugin's (its `look` store, strings and defaults), so the
 * settings keys and how they persist are the plugin's, unchanged. `ctx` is the plugin's context.
 */
export function QuietAppearanceBlock(props: { ctx: AmbientContext }) {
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
    <Stack gap={1}>
      <Inline justify="between" align="baseline" gap={3}>
        <label for={`ambient-${key}`}>
          <Text>{ctx.t(`${key}.title`)}</Text>
        </label>
        <Mono tone="muted">{text(look.value[key])}</Mono>
      </Inline>
      {/* kit-allow: the kit has no slider (KIT-GAP: Slider), so the range is the native one, styled by class in appearance.css */}
      <input
        id={`ambient-${key}`}
        class="aq-range"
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
    </Stack>
  )

  return (
    <div class="aq-split">
      <Stack gap={6} class="aq-controls" quiet="leftColumn">
        <Section quiet="themeSection" data-action="settings-ambient-theme" title={ctx.t("theme.title")}>
          <Inline>
            <Segmented
              quiet="themeSegment"
              label={ctx.t("theme.title")}
              items={schemes.map((item) => ({ value: item, label: ctx.t(`theme.${item}`) }))}
              value={theme.colorScheme()}
              onChange={(item: ColorScheme) => theme.setColorScheme(item)}
            />
          </Inline>
          <Text size="small" tone="muted" as="p">
            {theme.colorScheme() === "system"
              ? ctx.t("theme.hint.system", { mode: ctx.t(`theme.${ctx.appearance.mode()}`).toLowerCase() })
              : ctx.t("theme.hint")}
          </Text>
        </Section>

        <Section quiet="backgroundSection" data-action="settings-ambient-background" title={ctx.t("background.title")}>
          <Inline>
            <Segmented
              label={ctx.t("background.title")}
              items={modes.map((item) => ({ value: item, label: ctx.t(`background.${item}`) }))}
              value={mode()}
              onChange={pickMode}
            />
          </Inline>
          <Text size="small" tone="muted" as="p">
            {ctx.t(`background.hint.${mode()}`)}
          </Text>
        </Section>

        <Section quiet="accentSection" data-action="settings-ambient-accent" title={ctx.t("accent.title")}>
          <Inline gap={1} wrap role="group" aria-label={ctx.t("accent.title")}>
            <For each={accents}>
              {(item) => (
                <Button
                  variant="ghost"
                  aria-label={ctx.t(`accent.${item.id}`)}
                  aria-pressed={preset()?.id === item.id}
                  onClick={() => pickAccent(item.value)}
                >
                  <span class="aq-dot" aria-hidden="true" style={{ background: AsciiField.readableAccent(item.value, ctx.appearance.mode()) }} />
                </Button>
              )}
            </For>
            <Inline gap={2}>
              {/* kit-allow: the kit has no color picker (KIT-GAP: ColorField), so this is the native one, styled by class in appearance.css */}
              <input
                id="ambient-custom"
                class="aq-color"
                type="color"
                aria-label={ctx.t("accent.picker")}
                data-selected={preset() ? undefined : ""}
                value={look.value.accent.toLowerCase()}
                onInput={(event) => pickAccent(event.currentTarget.value.toUpperCase())}
              />
              <label for="ambient-custom" class="aq-custom">
                <Text size="small">{ctx.t("accent.custom")}</Text> <Mono tone="muted">{raw()}</Mono>
              </label>
            </Inline>
          </Inline>
          <Text size="small" tone="muted" as="p">
            {ctx.appearance.mode() === "light"
              ? ctx.t("accent.hint.light", { color: AsciiField.readableAccent(look.value.accent, "light") })
              : ctx.t("accent.hint")}
          </Text>
        </Section>

        <Section quiet="levelsSection" data-action="settings-ambient-levels" title={ctx.t("levels.title")}>
          <Stack gap={3}>
            {level("field", 0.6, 0.01, (value) => value.toFixed(2))}
            {level("density", 1, 0.05, (value) => `${Math.round(value * 100)}%`)}
            {level("creatureOpacity", 1, 0.02, (value) => `${Math.round(value * 100)}%`)}
          </Stack>
          <Inline quiet="resetRow" gap={4} wrap class="qk-pad-top">
            <Button onClick={() => look.set({ ...lookDefaults })}>{ctx.t("reset")}</Button>
            <Text size="small" tone="muted">
              {ctx.t("reset.hint")}
            </Text>
          </Inline>
        </Section>
      </Stack>

      <Section quiet="previewSection" class="aq-preview" gap={3} aria-label={ctx.t("preview.title")}>
        <AppearancePreview ctx={ctx} />
        <Text size="small" tone="muted" as="p">
          {ctx.t(`preview.note.${mode()}`)}
        </Text>
      </Section>
    </div>
  )
}
