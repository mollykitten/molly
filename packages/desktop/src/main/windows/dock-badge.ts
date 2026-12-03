/** The Dock badge text for the windows' counts together: their sum, or "" (no badge) when nothing waits. */
export function dockBadgeText(counts: Iterable<number>) {
  let total = 0

  for (const count of counts) if (count > 0) total += count

  return total > 0 ? String(total) : ""
}

/**
 * The Dock belongs to the app, not to a window, so each window reports its own count and the badge shows the sum. A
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
      if (count > 0) counts.set(window, count)
      else counts.delete(window)
      sync()
    },
    clear(window: Window) {
      if (counts.delete(window)) sync()
    },
  }
}
