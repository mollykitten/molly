// The rules of the toast stack, kept apart from the DOM so they can be tested: how long a toast stays, which ones show, what a
// countdown does when it is paused, and when Escape belongs to a toast.

/** How long a toast stays when its caller gave no time. */
export const TOAST_DURATION = 5000

/** At most this many toasts are on screen; the older ones wait behind them and come back as the newer ones go. */
export const TOAST_VISIBLE = 3

/** Milliseconds a toast stays, or `undefined` when it stays until it is closed (`persistent`, or a time that is not finite). */
export function toastDuration(toast: { duration?: number; persistent: boolean }): number | undefined {
  if (toast.persistent) return undefined

  const ms = toast.duration ?? TOAST_DURATION

  return Number.isFinite(ms) && ms > 0 ? ms : undefined
}

/** One toast of the stack: how tall it is when it stands whole, and whether it is on its way out. `items` run oldest first. */
export type StackToast = { id: number; height: number; leaving: boolean }

/** Where a toast stands. `index` counts the visible toasts newer than it (0 is the front one); `offset` is how far up it stands when the stack is open. */
export type StackSlot = { index: number; offset: number; shown: boolean }

/**
 * The places of the toasts. The newest `max` toasts that are not leaving are shown. Folded, they pile up behind the front one;
 * open, each stands `gap` above the one before. The ones that wait stand behind the last shown, unseen. A toast that is leaving
 * has no place here: it stays where it was while it fades.
 */
export function stackLayout(items: readonly StackToast[], gap: number, max = TOAST_VISIBLE) {
  const shown = items.filter((item) => !item.leaving).slice(-max).reverse()
  const slots = new Map<number, StackSlot>()
  let offset = 0

  shown.forEach((item, index) => {
    slots.set(item.id, { index, offset, shown: true })
    offset += item.height + gap
  })

  const waiting = items.filter((item) => !item.leaving && !slots.has(item.id))

  for (const item of waiting) slots.set(item.id, { index: max, offset: Math.max(0, offset - gap), shown: false })

  return { slots, front: shown[0]?.height ?? 0 }
}

/** The time a toast has left, counting down only while it runs: hovering, focus or a hidden window stop it. */
export type Countdown = { left: number; since?: number }

export const startCountdown = (countdown: Countdown, now: number): Countdown => ({ left: countdown.left, since: now })

export const pauseCountdown = (countdown: Countdown, now: number): Countdown => ({
  left: countdown.since === undefined ? countdown.left : Math.max(0, countdown.left - (now - countdown.since)),
})

/**
 * Escape closes a toast only from inside it, and only a toast the person can close (a message has its close button; a custom toast
 * is its caller's, who would not hear of it: a progress or a status stays until its caller ends it). A popover, a menu or a dialog of the kit that is open owns the key; so does a
 * modal dialog of the app, and a key something already handled (an edit that cancels itself) is not taken twice.
 */
export function toastTakesEscape(
  event: { key: string; defaultPrevented: boolean; isComposing: boolean },
  other: { layers: number; modal: boolean; closable: boolean },
) {
  return event.key === "Escape" && !event.defaultPrevented && !event.isComposing && other.closable && other.layers === 0 && !other.modal
}

/** A toast's variant as the kit draws it: the notice tone (an error announces itself), the icon, and a line of text for a screen reader. */
export function toastTone(variant: "default" | "success" | "error" | "loading") {
  if (variant === "error") return { notice: "danger" as const, role: "alert" as const, mark: "error" as const, busy: false }

  if (variant === "success") return { notice: "info" as const, role: "status" as const, mark: "success" as const, busy: false }

  if (variant === "loading") return { notice: "info" as const, role: "status" as const, mark: "loading" as const, busy: true }

  return { notice: "info" as const, role: "status" as const, mark: undefined, busy: false }
}
