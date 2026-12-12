/** How many lines are remembered, so one that is replaced by an older page still leaves others to measure by. */
const KEPT = 4

/** A line is no smaller than this: what is inside one (a word still rising into place) moves on its own. */
const TEXT_BLOCK = "p, li, pre, table, h1, h2, h3, h4, h5, h6"

/** The head of a group of steps. An older page adds steps under it, so it stays put while they move. */
const GROUP_HEAD = '[data-quiet="toolSummary"]'

/**
 * Holds the line being read where it is while what is above it changes: an older page lands, or its markdown grows. It
 * remembers where the first lines in view sit in the content, so the reader's own scrolling between two looks does not
 * count, and nothing that grows below them (a streaming reply) does either.
 */
export function createPlace(scroller: HTMLElement, column: Element) {
  let held: readonly { node: Element; top: number }[] = []

  const top = (node: Element) =>
    node.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop

  // The first lines that start in view: the innermost elements down to a text block, since a turn an older page extends at its start keeps its
  // top while everything in it moves. `around` holds what contains or straddles them, innermost first, to measure by when
  // every one of those lines is replaced.
  const find = (parent: Element, edge: number, lines: Element[], around: Element[]) => {
    for (const child of parent.children) {
      if (lines.length >= KEPT) return

      // An icon may spin, which moves its box.
      if (child instanceof SVGElement) continue
      const box = child.getBoundingClientRect()

      // A box with no height of its own (`display: contents`) may still hold what is in view.
      if (box.height > 0 && box.bottom <= edge) continue

      const before = lines.length

      const head = child.matches(GROUP_HEAD)

      if (!head && !child.matches(TEXT_BLOCK)) find(child, edge, lines, around)

      if (box.height === 0) continue

      if (!head && lines.length === before && box.top >= edge) lines.push(child)
      else around.push(child)
    }
  }

  return {
    /** Looks again, moving the view by what the remembered line moved when `move` is set. */
    hold(move: boolean) {
      // Off screen nothing has a place; what was remembered is still right when the view comes back.
      if (scroller.clientHeight === 0) return
      const item = move ? held.find((entry) => entry.node.isConnected) : undefined
      const shift = item ? top(item.node) - item.top : 0

      if (Math.abs(shift) >= 1) scroller.scrollTop += shift

      const lines: Element[] = []
      const around: Element[] = []
      find(column, scroller.getBoundingClientRect().top, lines, around)
      held = [...lines, ...around].map((node) => ({ node, top: top(node) }))
    },
  }
}
