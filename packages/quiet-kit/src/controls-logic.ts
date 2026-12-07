// The small decisions the controls make that do not need a DOM: kept apart so they can be tested on their own.

/**
 * Enter that means "submit", not "pick a candidate in the IME". A composition in progress (Japanese, Chinese, Korean input, a
 * dead key) ends with Enter; treating that as a submit sends half a word. Some engines report the composition only as
 * `keyCode 229`, so both are checked.
 */
export function isSubmitKey(
  event: { key: string; isComposing?: boolean; keyCode?: number; shiftKey?: boolean },
  /** A single-line field where Shift+Enter submits too (a quick-add that never took a newline). */
  shift = false,
) {
  return event.key === "Enter" && !event.isComposing && event.keyCode !== 229 && (shift || !event.shiftKey)
}

/** The index of the next item that is not disabled, stepping `step` (1 or -1) from `from` and wrapping; -1 when none is left. */
export function nextEnabled(items: readonly { disabled?: boolean }[], from: number, step: 1 | -1) {
  const count = items.length

  if (!count) return -1

  for (let taken = 1; taken <= count; taken++) {
    const at = (((from + step * taken) % count) + count) % count

    if (!items[at]?.disabled) return at
  }

  return -1
}

/** The first or last item that is not disabled (Home and End). */
export function edgeEnabled(items: readonly { disabled?: boolean }[], end: "first" | "last") {
  const order = items.map((_, index) => index)

  return (end === "first" ? order : order.reverse()).find((index) => !items[index]?.disabled) ?? -1
}

/** `{ id: "x" }` as the attributes `{ "data-id": "x" }`: how a choice hands its hooks (`data-mode`, `data-action`) to the DOM. */
export function dataAttributes(data: Record<string, string | undefined> | undefined) {
  const out: Record<string, string> = {}

  for (const [key, value] of Object.entries(data ?? {})) if (value !== undefined) out[`data-${key}`] = value

  return out
}

/**
 * Commit-once bookkeeping for an inline edit: Enter commits and the field unmounts, which blurs it, which would commit a
 * second time. `take()` answers whether a commit is still owed and marks it paid; `reset()` re-arms it for the next edit.
 */
export function commitOnce() {
  let paid = false

  return {
    take() {
      if (paid) return false

      paid = true

      return true
    },
    reset() {
      paid = false
    },
  }
}
