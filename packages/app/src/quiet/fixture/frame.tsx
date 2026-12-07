import { createEffect, Show, type JSX } from "solid-js"
import { useTheme } from "@opencode/ui/theme/context"
import type { QuietFold, QuietNav, QuietNavActions, QuietPlaces, QuietScreen, QuietSettingsPage, QuietTopbarModel } from "../shell/model"
import { QuietShell } from "../shell/shell"

/** A full-window host for the Lab: the Quiet theme on, the shell filling a 100vh column. Fixtures only. */
export function Frame(props: {
  screen: QuietScreen
  page?: QuietSettingsPage
  topbar: QuietTopbarModel
  nav: QuietNav
  actions?: QuietNavActions
  /** The place on screen and the sessions waiting (the sidebar's Inbox count). */
  places?: QuietPlaces
  /** The sidebar folded to its strip. */
  fold?: QuietFold
  aside?: JSX.Element
  split?: boolean
  children: JSX.Element
}) {
  const theme = useTheme()

  createEffect(() => theme.themeId() !== "quiet" && theme.setTheme("quiet"))

  return (
    <div style={{ display: "flex", "flex-direction": "column", height: "100vh", width: "100vw", overflow: "hidden" }}>
      <Show when={theme.themeId() === "quiet"}>
        <QuietShell
          theme={theme.mode()}
          screen={props.screen}
          page={props.page}
          topbar={props.topbar}
          nav={props.nav}
          actions={props.actions}
          places={props.places}
          fold={props.fold}
          aside={props.aside}
          split={props.split}
          emulateWindow
        >
          {props.children}
        </QuietShell>
      </Show>
    </div>
  )
}

/** A full-window host for the Lab with no shell: the Quiet theme on, the page filling a 100vh column (crash screens). */
export function Bare(props: { children: JSX.Element }) {
  const theme = useTheme()

  createEffect(() => theme.themeId() !== "quiet" && theme.setTheme("quiet"))

  return (
    <div style={{ display: "flex", "flex-direction": "column", height: "100vh", width: "100vw", overflow: "hidden" }}>
      <Show when={theme.themeId() === "quiet"}>{props.children}</Show>
    </div>
  )
}
