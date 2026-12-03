import { onCleanup, Show } from "solid-js"
import { createKeyed, SettingsPage, Slot, Style, type Plugin } from "@opencode/plugin/gui"
import { AppearancePage } from "./appearance"
import styles from "./ambient.css?inline"
import { FieldCanvas } from "./canvas"
import { AsciiField } from "./field.js"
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

  // The accent is the interface's too: the Quiet shell reads it as `--q-accent` (send button, links, marks), already
  // darkened for the light theme. The slot is mounted for as long as a window is open.
  ctx.add(Slot, {
    at: "window.bottom",
    render: () => {
      // One run per resolved color: it sets the property and ends, removing it, when the accent or the scheme changes.
      createKeyed(
        () => AsciiField.readableAccent(ctx.stores.look.value.accent, ctx.appearance.mode()),
        (accent) => {
          document.documentElement.style.setProperty("--q-accent", accent)
          onCleanup(() => document.documentElement.style.removeProperty("--q-accent"))
        },
      )

      return null
    },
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
    render: () => (
      <AppearancePage
        ctx={ctx}
        intro={
          <>
            <h1>{ctx.t("appearance.title")}</h1>
            <p>{ctx.t("appearance.description")}</p>
          </>
        }
      />
    ),
  })
}

export default setup
