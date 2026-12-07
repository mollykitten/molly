// The stack of open floating things (popover, select, menu, modal dialog, inline confirmation). Escape belongs to the one on
// top, and a press inside one that is above does not count as "outside" for the ones below. One document listener serves
// all of them, installed while the stack is not empty.

export type Layer = {
  /** Whether a node is part of this layer (its root, its panel in a portal). */
  contains: (node: Node) => boolean
  /**
   * Escape was pressed while this layer is on top. Return `"pass"` to let the key go on (nothing was handled); anything else
   * counts as handled. A sentinel, not `false`: a state setter that closes the layer returns the new value.
   */
  escape: () => "pass" | void
}

const stack: Layer[] = []

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== "Escape" || event.isComposing) return

  const top = stack.at(-1)

  // Inside the top layer the key is its own: it bubbles through whatever is inside first (an edit that cancels itself on
  // Escape stops it there), and the layer's element takes it with `escapeOn`. Here only an Escape from outside the layer is
  // taken (the focus was lost, or is on the page).
  if (!top || (event.target instanceof Node && top.contains(event.target))) return

  take(top, event)
}

function take(layer: Layer, event: KeyboardEvent) {
  if (layer.escape() === "pass") return

  // The settings screen and the shell leave on an Escape nobody handled.
  event.preventDefault()
  event.stopPropagation()
}

/** The `onKeyDown` of a layer's own element: Escape that reached it, if the layer is on top and nothing inside handled it. */
export function escapeOn(layer: Layer, event: KeyboardEvent) {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || stack.at(-1) !== layer) return

  take(layer, event)
}

/** Puts a layer on top of the stack; the returned function takes it off. */
export function pushLayer(layer: Layer): () => void {
  if (stack.length === 0) document.addEventListener("keydown", onKeyDown, true)
  stack.push(layer)

  return () => {
    const at = stack.indexOf(layer)

    if (at >= 0) stack.splice(at, 1)

    if (stack.length === 0) document.removeEventListener("keydown", onKeyDown, true)
  }
}

export const isTopLayer = (layer: Layer) => stack.at(-1) === layer

/** Whether the node is inside a layer that is stacked above `layer`. */
export function insideLayerAbove(layer: Layer, node: Node): boolean {
  const at = stack.indexOf(layer)

  return at >= 0 && stack.slice(at + 1).some((above) => above.contains(node))
}

/** For tests: how many layers are open. */
export const openLayers = () => stack.length
