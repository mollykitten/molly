import { Show } from "solid-js"
import { SettingsPage, Slot, Style, type Plugin } from "@opencode/plugin/gui"
import { AppearancePage } from "./appearance"
import styles from "./ambient.css?inline"
import { FieldCanvas } from "./canvas"
import { fieldOptions } from "./options"
import type definition from "./index"

const setup: Plugin.Setup<typeof definition> = (ctx) => {
  ctx.add(Style, styles)

  // One canvas per visible stage, behind its content.
  ctx.add(Slot, {
    at: "stage.background",
    render: () => (
      <Show when={ctx.stores.look.value.enabled}>
        <FieldCanvas component="ambient-field" options={() => fieldOptions(ctx)} />
      </Show>
    ),
  })

  ctx.add(SettingsPage, {
    id: "appearance",
    page: "appearance",
    get title() {
      return ctx.t("appearance.title")
    },
    get entries() {
      return [
        { id: "settings-ambient-theme", title: ctx.t("theme.title") },
        { id: "settings-ambient-background", title: ctx.t("background.title"), keywords: "live cats whales" },
        { id: "settings-ambient-accent", title: ctx.t("accent.title") },
        { id: "settings-ambient-levels", title: ctx.t("levels.title") },
      ]
    },
    render: () => <AppearancePage ctx={ctx} />,
  })
}

export default setup
