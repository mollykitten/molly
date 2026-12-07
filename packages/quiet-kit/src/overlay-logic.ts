// The pure parts of the kit's floating things, kept out of the components so they can be tested without a browser: where a
// panel goes, how the keyboard moves through a list, and the wait before a dangerous answer goes live.

export type Rect = { left: number; right: number; top: number; bottom: number }

export type Placement = "top" | "bottom"

export type Position = { left: number; top?: number; bottom?: number; placement: Placement }

/**
 * Where a fixed panel goes next to the rectangle it is anchored to. `top` puts it above the anchor (`bottom` is the CSS
 * distance from the window's bottom edge), `bottom` below it (`top` is the distance from the top). It is clamped into the
 * window with `margin` to spare, and flipped to the other side when it does not fit on the requested one but the other has
 * more room (the panel is never moved off its anchor's side otherwise).
 */
export function computePosition(input: {
  anchor: Rect
  size: { width: number; height: number }
  viewport: { width: number; height: number }
  placement: Placement
  align: "start" | "end"
  gap: number
  margin: number
  flip?: boolean
}): Position {
  const { anchor, size, viewport, gap, margin } = input
  const wanted = input.align === "end" ? anchor.right - size.width : anchor.left
  const left = Math.max(margin, Math.min(wanted, viewport.width - size.width - margin))

  const above = anchor.top - gap - margin
  const below = viewport.height - anchor.bottom - gap - margin
  let placement = input.placement

  if (input.flip !== false) {
    if (placement === "top" && above < size.height && below > above) placement = "bottom"
    else if (placement === "bottom" && below < size.height && above > below) placement = "top"
  }

  return placement === "top"
    ? { left, bottom: viewport.height - anchor.top + gap, placement }
    : { left, top: anchor.bottom + gap, placement }
}

/**
 * The index the keyboard moves a highlight to, or `undefined` when the key is not a navigation key. `-1` is "nothing is
 * highlighted yet": ArrowDown goes to the first row, ArrowUp to the last. The list does not wrap. `Home` and `End` jump.
 */
export function moveIndex(key: string, active: number, count: number): number | undefined {
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return undefined

  if (count <= 0) return -1

  if (key === "Home") return 0

  if (key === "End") return count - 1

  if (key === "ArrowDown") return active < 0 ? 0 : Math.min(count - 1, active + 1)

  return active < 0 ? count - 1 : Math.max(0, active - 1)
}

/** The first row that is a real choice, not the entry that clears the setting; `-1` when there is none. */
export function firstChoice(rows: readonly { clear: boolean }[]): number {
  return rows.findIndex((row) => !row.clear)
}

/** A closed Select or Menu opens on ArrowDown and ArrowUp, as a native select does. */
export function opensOnKey(key: string, open: boolean): boolean {
  return !open && (key === "ArrowDown" || key === "ArrowUp")
}

/** What Escape and a click on the scrim do to a dialog: close it, unless it was made undismissable (a running action must not be interrupted). */
export function closeIfDismissable(dismissable: boolean, close: () => void) {
  if (dismissable) close()
}

/**
 * An undismissable dialog in the app's dialog stack: the stack leaves Escape alone for a target that owns it, and this takes
 * the key so it reaches nothing behind the dialog either.
 */
export function embeddedEscape(dismissable: boolean, event: Pick<KeyboardEvent, "key" | "preventDefault" | "stopPropagation">) {
  if (dismissable || event.key !== "Escape") return

  event.preventDefault()
  event.stopPropagation()
}

/** Calls `onArmed` after `ms`; the returned function cancels it. Used for the wait before a dangerous answer goes live. */
export function startArm(ms: number, onArmed: () => void): () => void {
  const timer = setTimeout(onArmed, Math.max(0, ms))

  return () => clearTimeout(timer)
}
