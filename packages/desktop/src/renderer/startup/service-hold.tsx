import { createSignal, lazy, onCleanup, onMount, Show } from "solid-js"
import type { ElectronAPI } from "../api-types"

type HoldApi = Pick<ElectronAPI, "getServiceHold" | "onServiceHold" | "restartService">

// The kit and its stylesheet load only when the notice is shown, which is rare: a start is not slower for it.
const ServiceHoldView = lazy(() => import("./service-hold-view"))

/**
 * Shown over the splash while main holds back from replacing an older background service that may still be running a
 * turn. The app continues by itself once that turn ends; the button stops the old service now, ending the turn.
 */
export function ServiceHoldNotice(props: { api: HoldApi }) {
  const [held, setHeld] = createSignal(false)

  onMount(() => {
    onCleanup(props.api.onServiceHold((hold) => setHeld(hold.held)))
    void props.api.getServiceHold().then(
      (hold) => setHeld(hold.held),
      () => undefined,
    )
  })

  return (
    <Show when={held()}>
      <ServiceHoldView restart={props.api.restartService} />
    </Show>
  )
}
