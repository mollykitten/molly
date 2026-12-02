import { onCleanup, onMount, Show } from "solid-js"
import { createKeyed, SettingsPage, Slot, Style, type Plugin } from "@opencode/plugin/gui"
import { AsciiField, type Field } from "./field.js"
import styles from "./ambient.css?inline"
import { defaults } from "./defaults"
import type definition from "./index"

const creatures = ["cats", "whales", "none"] as const

const accents = [
  { id: "mint", value: "#9FE3C1" },
  { id: "peach", value: "#F2B8A0" },
  { id: "lavender", value: "#B9C4FF" },
  { id: "lemon", value: "#F4E3A1" },
] as const

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  const look = ctx.stores.look
  const ui = ctx.ui

  ctx.add(Style, styles)

  ctx.add(Slot, {
    at: "stage.background",
    render: () => (
      <Show when={look.value.enabled}>
        <Layer />
      </Show>
    ),
  })

  // One canvas per visible stage. The engine reads the options on every frame, so a change applies live; under
  // reduced motion it draws still frames, so a change redraws one.
  function Layer() {
    let canvas: HTMLCanvasElement | undefined
    let field: Field | undefined

    const options = () => ({
      creature: look.value.creature,
      theme: ctx.appearance.mode(),
      accent: look.value.accent,
      field: look.value.field,
      density: look.value.density,
      creatureOpacity: look.value.creatureOpacity,
      font: ctx.appearance.font("mono"),
    })

    onMount(() => {
      field = AsciiField.create({ canvas: () => canvas ?? null, options })
      field.start()
    })

    onCleanup(() => field?.stop())

    // Syncs the canvas with the settings when the engine is not running a loop.
    createKeyed(options, () => {
      if (field?.reduce) field.draw()
    })

    return <canvas ref={canvas} data-component="ambient-field" aria-hidden="true" />
  }

  const range = (title: string, key: "field" | "density" | "creatureOpacity", max: number) => (
    <ui.SettingsRow id={`settings-ambient-${key}`} title={title}>
      <input
        data-slot="ambient-range"
        type="range"
        min={0}
        max={max}
        step={0.01}
        aria-label={title}
        value={look.value[key]}
        disabled={!look.value.enabled}
        onInput={(event) => {
          const value = event.currentTarget.valueAsNumber
          look.update((draft) => void (draft[key] = value))
        }}
      />
    </ui.SettingsRow>
  )

  const preset = () => accents.find((item) => item.value.toLowerCase() === look.value.accent.toLowerCase())?.id ?? "custom"

  ctx.add(SettingsPage, {
    id: "background",
    page: "general",
    get title() {
      return ctx.t("title")
    },
    get entries() {
      return [
        { id: "settings-ambient-enabled", title: ctx.t("enabled.title") },
        { id: "settings-ambient-creature", title: ctx.t("creature.title") },
        { id: "settings-ambient-field", title: ctx.t("field.title") },
        { id: "settings-ambient-density", title: ctx.t("density.title") },
        { id: "settings-ambient-creatureOpacity", title: ctx.t("creatureOpacity.title") },
        { id: "settings-ambient-accent", title: ctx.t("accent.title") },
      ]
    },
    render: () => (
      <ui.SettingsSection
        title={ctx.t("title")}
        footer={
          <ui.Button
            size="small"
            variant="ghost"
            onClick={() => look.set({ ...defaults, enabled: look.value.enabled })}
          >
            {ctx.t("reset")}
          </ui.Button>
        }
      >
        <ui.SettingsRow
          id="settings-ambient-enabled"
          title={ctx.t("enabled.title")}
          description={ctx.t("enabled.description")}
        >
          <ui.Switch
            label={ctx.t("enabled.title")}
            hideLabel
            checked={look.value.enabled}
            onChange={(enabled) => look.update((draft) => void (draft.enabled = enabled))}
          />
        </ui.SettingsRow>
        <ui.SettingsRow
          id="settings-ambient-creature"
          title={ctx.t("creature.title")}
          description={ctx.t("creature.description")}
        >
          <ui.Select
            label={ctx.t("creature.title")}
            disabled={!look.value.enabled}
            value={look.value.creature}
            options={creatures.map((value) => ({ value, label: ctx.t(`creature.${value}`) }))}
            onChange={(creature) => look.update((draft) => void (draft.creature = creature))}
          />
        </ui.SettingsRow>
        {range(ctx.t("field.title"), "field", 0.6)}
        {range(ctx.t("density.title"), "density", 1)}
        {range(ctx.t("creatureOpacity.title"), "creatureOpacity", 1)}
        <ui.SettingsRow
          id="settings-ambient-accent"
          title={ctx.t("accent.title")}
          description={ctx.t("accent.description")}
        >
          <div data-slot="ambient-controls">
            <ui.Select
              label={ctx.t("accent.title")}
              disabled={!look.value.enabled}
              value={preset()}
              options={[
                ...accents.map((item) => ({ value: item.id, label: ctx.t(`accent.${item.id}`) })),
                { value: "custom", label: ctx.t("accent.custom") },
              ]}
              onChange={(id) => {
                const next = accents.find((item) => item.id === id)

                if (next) look.update((draft) => void (draft.accent = next.value))
              }}
            />
            <input
              data-slot="ambient-color"
              type="color"
              aria-label={ctx.t("accent.picker")}
              value={look.value.accent.toLowerCase()}
              disabled={!look.value.enabled}
              onInput={(event) => {
                const value = event.currentTarget.value
                look.update((draft) => void (draft.accent = value))
              }}
            />
          </div>
        </ui.SettingsRow>
      </ui.SettingsSection>
    ),
  })
}

export default setup
