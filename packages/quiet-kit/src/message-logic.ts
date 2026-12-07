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

/**
 * Where the keyboard goes from the message at `current` in a column of `count`: ArrowUp and ArrowDown to the message before
 * and after, Home and End to the first and the last. With `letters` (a list of rows, not a conversation), K and J move up and
 * down too. The ends do not wrap. `undefined` for any other key, a key with a modifier, or when there is nowhere to go.
 */
export function rovingTarget(event: Key, current: number, count: number, options: { letters?: boolean } = {}): number | undefined {
  if (count === 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return undefined
  const from = Math.min(Math.max(current, 0), count - 1)
  const up = event.key === "ArrowUp" || (!!options.letters && event.key === "k")
  const down = event.key === "ArrowDown" || (!!options.letters && event.key === "j")

  const next =
    up
      ? from - 1
      : down
        ? from + 1
        : event.key === "Home"
          ? 0
          : event.key === "End"
            ? count - 1
            : undefined

  if (next === undefined || next < 0 || next >= count || next === current) return undefined

  return next
}

/**
 * The one message of a column that Tab stops on: the one the person last focused while it is still there, otherwise the
 * latest (`from: "first"`: the first, for a list read from the top). `undefined` for an empty column.
 */
export function rovingStop(current: number, count: number, from: "first" | "last" = "last"): number | undefined {
  if (count === 0) return undefined

  if (current >= 0 && current < count) return current

  return from === "first" ? 0 : count - 1
}

/**
 * Whether Tab moves the focus from a selection into its open bar: plain Tab only, while the bar is open, and only from the
 * page or the conversation (`elsewhere`: a field or a control outside it keeps its own Tab), not from inside the bar.
 */
export function tabsIntoBar(event: Key, state: { open: boolean; inBar: boolean; elsewhere: boolean }): boolean {
  if (event.key !== "Tab" || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return false

  return state.open && !state.inBar && !state.elsewhere
}
