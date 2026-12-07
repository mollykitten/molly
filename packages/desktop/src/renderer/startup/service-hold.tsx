import { createSignal, lazy, onCleanup, onMount, Show } from "solid-js"
import type { ElectronAPI, ServiceHold } from "../api-types"

type HoldApi = Pick<ElectronAPI, "getServiceHold" | "onServiceHold" | "restartService">

// The kit and its stylesheet load only when the notice is shown, which is rare: a start is not slower for it.
const ServiceHoldView = lazy(() => import("./service-hold-view"))

/** The splash's own scheme: the system's (see `splash.css`). */
function systemMode() {
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark"
}

/**
 * Shown while main holds back from replacing a background service that may still be running a turn: over the splash at
 * start, over the window when a reconnect waits. The app continues by itself once that turn ends; the button stops the
 * old service now, ending the turn.
 */
export function ServiceHoldNotice(props: {
  api: HoldApi
  surface: "splash" | "app"
  /** The app's resolved scheme; the splash follows the system theme. */
  mode?: "light" | "dark"
}) {
  const [hold, setHold] = createSignal<ServiceHold>()

  onMount(() => {
    onCleanup(props.api.onServiceHold(setHold))
    void props.api.getServiceHold().then(setHold, () => undefined)
  })

  return (
    <Show when={hold()?.held}>
      <ServiceHoldView
        hold={hold}
        surface={props.surface}
        mode={props.surface === "splash" ? systemMode() : (props.mode ?? "dark")}
        restart={props.api.restartService}
      />
    </Show>
  )
}
