import { Show } from "solid-js"
import type { SetupContext } from "@opencode/plugin/gui"
import { FieldCanvas } from "./canvas"
import { fieldOptions } from "./options"
import type definition from "./index"

export const schemes = ["dark", "light", "system"] as const

export const modes = ["off", "cats", "whales", "none"] as const

export const accents = [
  { id: "mint", value: "#9FE3C1" },
  { id: "peach", value: "#F2B8A0" },
  { id: "lavender", value: "#B9C4FF" },
  { id: "lemon", value: "#F4E3A1" },
] as const

export type Mode = (typeof modes)[number]

/**
 * The live preview of the Quiet block of Settings › Appearance (screen 09): the background behind a miniature start
 * screen. The controls around it (theme, background, accent, levels) are drawn by the app's Settings page from the
 * kit; this stays here because it is the plugin's own drawing, made of the plugin's field engine.
 */
export function AppearancePreview(props: { ctx: SetupContext<typeof definition> }) {
  const ctx = props.ctx

  return (
    <div data-slot="appearance-stage" data-quiet="previewBox">
      <Show when={ctx.stores.look.value.enabled}>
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
  )
}
