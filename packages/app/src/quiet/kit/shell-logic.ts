// The pure parts of the shell components: what a sheet does to the rest of the page while it is open, and where it puts focus.
// Kept apart from `shell.tsx` so they run (and are tested) without a renderer.

/** How many open sheets hold each element inert, so two sheets that overlap in time never free what the other still holds. */
const holds = new WeakMap<Element, number>()

/** Takes `element` out of the tab order and the accessibility tree until every `holdInert` on it is released. */
export function holdInert(element: Element) {
  const count = holds.get(element) ?? 0

  holds.set(element, count + 1)

  if (count === 0) element.setAttribute("inert", "")
}

export function releaseInert(element: Element) {
  const count = holds.get(element) ?? 0

  if (count <= 1) {
    holds.delete(element)
    element.removeAttribute("inert")

    return
  }

  holds.set(element, count - 1)
}

/** The page behind a sheet: its siblings, except the sheet itself and the scrim (which must stay clickable). */
export function backgroundOf(sheet: Element) {
  return Array.from(sheet.parentElement?.children ?? []).filter(
    (element) => element !== sheet && !element.classList.contains("qk-sheet-scrim"),
  )
}

const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])'

/** The first control inside `root` that the keyboard can reach: where an opened sheet puts focus. */
export function firstFocusable(root: Element): HTMLElement | undefined {
  return root.querySelector<HTMLElement>(FOCUSABLE) ?? undefined
}

/** Where a closed sheet hands focus back: the control that opened it, when it is still there and focus is not already elsewhere. */
export function focusReturn(opener: Element | null | undefined, sheet: Element, active: Element | null): HTMLElement | undefined {
  if (!(opener instanceof HTMLElement) || !opener.isConnected) return undefined

  // Focus the person already moved on their own (into the page) is left where it is.
  if (active && active !== document.body && !sheet.contains(active)) return undefined

  return opener
}

/** The pixel heights of the top bar, for the code that has to know them (the window's traffic lights are centred in it). */
export const TOPBAR_HEIGHT = { regular: 48, compact: 40 } as const
