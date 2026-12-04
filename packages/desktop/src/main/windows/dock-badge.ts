/**
 * The Dock badge text for the windows' counts together: the largest, or "" (no badge) when nothing waits. Every window
 * counts the same sessions (the waiting ones of every server, not those of its own tabs), so adding them up would show
 * twice the number with two windows open.
 */
export function dockBadgeText(counts: Iterable<number>) {
  let most = 0

  for (const count of counts) if (count > most) most = count

  return most > 0 ? String(most) : ""
}

/**
 * The Dock belongs to the app, not to a window, so each window reports its count and the badge shows the largest. A
 * window that closes takes its share back with `clear`. `apply` runs only when the text changes, so an idle launch
 * never touches the Dock.
 */
export function createDockBadge<Window>(apply: (text: string) => void) {
  const counts = new Map<Window, number>()
  let shown = ""

  const sync = () => {
    const text = dockBadgeText(counts.values())

    if (text === shown) return
    shown = text
    apply(text)
  }

  return {
    set(window: Window, count: number) {
      if (Number.isInteger(count) && count > 0) counts.set(window, count)
      else counts.delete(window)
      sync()
    },
    clear(window: Window) {
      if (counts.delete(window)) sync()
    },
  }
}
