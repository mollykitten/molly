// The Quiet icon style: round caps and joins, and the mockups' 1.8 stroke on a 24 grid, scaled to the catalog's grids
// (1.2 on 16, 1.5 on 20, 1.05 on 14).
//
// The catalog paths set their own caps and widths as attributes, and CSS on the sprite does not reach the copies a
// `<use>` draws, so the attributes are changed in the sprite itself while the Quiet theme is on, and put back for any
// other theme. Registered plugin icons live in another sprite and keep their own look.
const SPRITE_ID = "opencode-v2-icon-sprite"

const DRAWN_ELEMENTS = "path, circle, rect, line, polyline, polygon, ellipse"

const WIDTH_BY_GRID = new Map([
  ["0 0 16 16", "1.2"],
  ["0 0 20 20", "1.5"],
  ["0 0 14 14", "1.05"],
])

type Original = { readonly cap: string | null; readonly join: string | null; readonly width: string | null }

const originals = new WeakMap<Element, Original>()

function set(element: Element, name: string, value: string | null) {
  if (value === null) return element.removeAttribute(name)

  element.setAttribute(name, value)
}

function apply() {
  const sprite = document.getElementById(SPRITE_ID)

  if (!sprite) return

  const quiet = document.documentElement.dataset.theme === "quiet"

  sprite.querySelectorAll("symbol").forEach((symbol) => {
    const width = WIDTH_BY_GRID.get(symbol.getAttribute("viewBox") ?? "")

    symbol.querySelectorAll(DRAWN_ELEMENTS).forEach((element) => {
      const original = originals.get(element) ?? {
        cap: element.getAttribute("stroke-linecap"),
        join: element.getAttribute("stroke-linejoin"),
        width: element.getAttribute("stroke-width"),
      }

      originals.set(element, original)
      set(element, "stroke-linecap", quiet ? "round" : original.cap)
      set(element, "stroke-linejoin", quiet ? "round" : original.join)
      set(element, "stroke-width", quiet && width ? width : original.width)
    })
  })
}

/** Keeps the catalog sprite in the style of the current theme. Returns a function that stops it. */
export function installQuietIcons() {
  const theme = new MutationObserver(apply)

  const sprite = new MutationObserver(apply)

  const host = new MutationObserver(() => {
    const element = document.getElementById("opencode-v2-icon-host")

    if (element) sprite.observe(element, { childList: true, subtree: true })

    apply()
  })

  theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] })
  host.observe(document.body, { childList: true })
  host.takeRecords()
  apply()

  const element = document.getElementById("opencode-v2-icon-host")

  if (element) sprite.observe(element, { childList: true, subtree: true })

  return () => {
    theme.disconnect()
    host.disconnect()
    sprite.disconnect()
  }
}
