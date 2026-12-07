// molly: the seam between the toast engine (`showToast`, `toaster`: ids, coalescing, callbacks) and whatever draws the toasts.
// Without a host the engine publishes into solid-sonner and `Toast.Region` draws them, as upstream does. A host that registers
// (the Quiet kit's `ToastHost`) is given every toast instead, plus the ones already open, and reports back how each one closed.
import type { JSX } from "solid-js"

export type ToastHostAction = {
  label: string
  variant: "primary" | "secondary"
  /** Runs the action and closes the toast. A second call, once the toast is gone, does nothing. */
  run: () => void
}

/** A toast made of data: what `showToast` takes, with the actions already bound to it. */
export type ToastHostMessage = {
  kind: "message"
  id: number
  title?: string
  description?: string
  /** An element, or a function the host calls under the toast's own owner. */
  icon?: JSX.Element | (() => JSX.Element)
  variant: "default" | "success" | "error" | "loading"
  /** Milliseconds, or `undefined` for the host's default. Never set together with `persistent`. */
  duration?: number
  persistent: boolean
  actions: readonly ToastHostAction[]
}

/** A toast whose content its caller draws (`toaster.show`): a progress list, a migration status. */
export type ToastHostCustom = {
  kind: "custom"
  id: number
  /** The host calls this once, under the toast's own owner, and does not track what it reads. */
  render: (props: { toastId: number }) => JSX.Element
  duration?: number
  persistent: boolean
}

export type ToastHostToast = ToastHostMessage | ToastHostCustom

export type ToastHost = {
  /** Opens the toast, or updates the open one with the same id in place (a message only). */
  show: (toast: ToastHostToast) => void
  /** The caller closed it (`toaster.dismiss`): leave, without reporting back. No id closes every toast. */
  dismiss: (id?: number) => void
  /** The same toast was shown again while still in front: a short nudge. */
  pulse: (id: number) => void
  /** The toasts on screen that are not leaving, and the newest of them. */
  live: () => { ids: ReadonlySet<number>; topmost: number | undefined }
  /** The engine let go of the host: drop everything. */
  clear: () => void
}

export type ToastHostRegistration = {
  /**
   * A toast closed on its own: `"dismissed"` when the person closed it (the toast's `onDismiss` runs), `"timeout"` when its
   * time ran out. A close the host was asked for (`ToastHost.dismiss`) is not reported.
   */
  closed: (id: number, reason: "dismissed" | "timeout") => void
  /** Takes the host off. Whatever was open goes with it. */
  unregister: () => void
}
