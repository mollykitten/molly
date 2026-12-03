// The Quiet icon style: round caps and joins, and the mockups' 1.8 stroke on a 24 grid, scaled to the catalog's grids
// (1.2 on 16, 1.5 on 20, 1.05 on 14).
//
// The catalog paths set their own caps and widths as attributes, and CSS on the sprite does not reach the copies a
// `<use>` draws, so the attributes are changed in the sprite itself. Registered plugin icons live in another sprite and
// keep their own look.
const SPRITE_ID = "opencode-v2-icon-sprite"

const DRAWN_ELEMENTS = "path, circle, rect, line, polyline, polygon, ellipse"

const WIDTH_BY_GRID = new Map([
  ["0 0 16 16", "1.2"],
  ["0 0 20 20", "1.5"],
  ["0 0 14 14", "1.05"],
])

function apply() {
  const sprite = document.getElementById(SPRITE_ID)

  if (!sprite) return

  sprite.querySelectorAll("symbol").forEach((symbol) => {
    const width = WIDTH_BY_GRID.get(symbol.getAttribute("viewBox") ?? "")

    symbol.querySelectorAll(DRAWN_ELEMENTS).forEach((element) => {
      element.setAttribute("stroke-linecap", "round")
      element.setAttribute("stroke-linejoin", "round")

      if (width) element.setAttribute("stroke-width", width)
    })
  })
}

/** Keeps the catalog sprite in the Quiet style, also when it is rendered or replaced later. Returns a function that stops it. */
export function installQuietIcons() {
  const sprite = new MutationObserver(apply)

  const host = new MutationObserver(() => {
    const element = document.getElementById("opencode-v2-icon-host")

    if (element) sprite.observe(element, { childList: true, subtree: true })

    apply()
  })

  host.observe(document.body, { childList: true })
  host.takeRecords()
  apply()

  const element = document.getElementById("opencode-v2-icon-host")

  if (element) sprite.observe(element, { childList: true, subtree: true })

  return () => {
    host.disconnect()
    sprite.disconnect()
  }
}
