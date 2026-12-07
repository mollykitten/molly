// The pure parts of a message's own actions, kept out of the components so they can be tested without a browser: which key
// press copies a focused message, and where a selection's floating bar hangs.

import type { Rect } from "./overlay-logic"

type Key = { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean }

/**
 * ⌘C (Ctrl+C off the Mac) on a focused message copies the whole message, but only while nothing is selected and the message
 * itself holds the focus: a selection is the person's own copy, and a field or a button inside the message (a plan's feedback
 * box) keeps its own ⌘C.
 */
export function copiesMessage(event: Key, state: { selectionEmpty: boolean; onMessage: boolean }): boolean {
  if (!state.selectionEmpty || !state.onMessage) return false

  if (event.altKey || event.shiftKey) return false

  if (!event.metaKey && !event.ctrlKey) return false

  return event.key.toLowerCase() === "c"
}

/**
 * The rectangle a selection's bar hangs from: the last line the selection covers, where the drag ended for a selection made
 * downwards. Empty boxes (the line breaks a range reports) do not count. `undefined` when nothing is drawn.
 */
export function selectionAnchor(rects: readonly Rect[]): Rect | undefined {
  for (let index = rects.length - 1; index >= 0; index--) {
    const rect = rects[index]!

    if (rect.right - rect.left > 0 && rect.bottom - rect.top > 0) return rect
  }

  return undefined
}

/** Whether `rect` can still be seen inside `bounds` (the scrolling box), so a bar that hangs from it is worth showing. */
export function visibleIn(rect: Rect, bounds: Rect): boolean {
  return rect.bottom > bounds.top && rect.top < bounds.bottom && rect.right > bounds.left && rect.left < bounds.right
}
