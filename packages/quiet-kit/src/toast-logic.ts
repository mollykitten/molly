// The rules of the toast stack, kept apart from the DOM so they can be tested: how long a toast stays, which ones show, what a
// countdown does when it is paused, and when Escape belongs to a toast.

/** How long a toast stays when its caller gave no time. */
export const TOAST_DURATION = 5000

/** At most this many toasts are on screen; the older ones wait behind them and come back as the newer ones go. */
export const TOAST_VISIBLE = 4

/** Milliseconds a toast stays, or `undefined` when it stays until it is closed (`persistent`, or a time that is not finite). */
export function toastDuration(toast: { duration?: number; persistent: boolean }): number | undefined {
  if (toast.persistent) return undefined

  const ms = toast.duration ?? TOAST_DURATION

  return Number.isFinite(ms) && ms > 0 ? ms : undefined
}

/** The ids of the toasts to draw: the newest `max` of the ones that are not leaving. `items` runs oldest first. */
export function visibleToastIds(items: readonly { id: number; leaving: boolean }[], max = TOAST_VISIBLE): ReadonlySet<number> {
  return new Set(
    items
      .filter((item) => !item.leaving)
      .slice(-max)
      .map((item) => item.id),
  )
}

/** The time a toast has left, counting down only while it runs: hovering, focus or a hidden window stop it. */
export type Countdown = { left: number; since?: number }

export const startCountdown = (countdown: Countdown, now: number): Countdown => ({ left: countdown.left, since: now })

export const pauseCountdown = (countdown: Countdown, now: number): Countdown => ({
  left: countdown.since === undefined ? countdown.left : Math.max(0, countdown.left - (now - countdown.since)),
})

/**
 * Escape closes a toast only from inside it. A popover, a menu or a dialog of the kit that is open owns the key; so does a
 * modal dialog of the app, and a key something already handled (an edit that cancels itself) is not taken twice.
 */
export function toastTakesEscape(event: { key: string; defaultPrevented: boolean; isComposing: boolean }, other: { layers: number; modal: boolean }) {
  return event.key === "Escape" && !event.defaultPrevented && !event.isComposing && other.layers === 0 && !other.modal
}

/** A toast's variant as the kit draws it: the notice tone (an error announces itself), the icon, and a line of text for a screen reader. */
export function toastTone(variant: "default" | "success" | "error" | "loading") {
  if (variant === "error") return { notice: "danger" as const, role: "alert" as const, mark: "error" as const }

  if (variant === "success") return { notice: "info" as const, role: "group" as const, mark: "success" as const }

  if (variant === "loading") return { notice: "info" as const, role: "group" as const, mark: "loading" as const }

  return { notice: "info" as const, role: "group" as const, mark: undefined }
}
