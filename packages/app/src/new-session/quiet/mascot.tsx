import { createSignal, onCleanup, onMount } from "solid-js"
import { observeReducedMotion, prefersReducedMotion } from "@opencode/ui/motion"

const GLYPHS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

const COLS = 38

const ROWS = 23

const CELL_WIDTH = 6.6

const CELL_HEIGHT = 13

const CENTER = 120

type Point = readonly [number, number]

function capsule(px: number, py: number, a: Point, b: Point, radius: number) {
  const vx = b[0] - a[0]
  const vy = b[1] - a[1]
  const length = vx * vx + vy * vy
  const k = Math.min(1, Math.max(0, length ? ((px - a[0]) * vx + (py - a[1]) * vy) / length : 0))

  return Math.hypot(px - a[0] - vx * k, py - a[1] - vy * k) <= radius
}

function triangle(px: number, py: number, a: Point, b: Point, c: Point) {
  const side = (p: Point, q: Point, r: Point) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1])
  const d1 = side([px, py], a, b)
  const d2 = side([px, py], b, c)
  const d3 = side([px, py], c, a)

  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
}

function ellipse(px: number, py: number, cx: number, cy: number, rx: number, ry: number) {
  return ((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2 <= 1
}

// Molly, a sitting cat, as a mask of cells: 0 empty, 1 a flickering character, 2 the nose, drawn as a dim dot.
// The geometry is the one of the app icon (packages/desktop/script/generate-icons.ts).
function cell(px: number, py: number) {
  const body = ellipse(px, py, CENTER, 205, 70, 78) && py < 278
  const head = ellipse(px, py, CENTER, 92, 56, 46)

  const inside =
    body ||
    head ||
    triangle(px, py, [CENTER - 52, 78], [CENTER - 44, 14], [CENTER - 12, 52]) ||
    triangle(px, py, [CENTER + 52, 78], [CENTER + 44, 14], [CENTER + 12, 52]) ||
    capsule(px, py, [CENTER + 40, 262], [CENTER + 92, 238], 10) ||
    capsule(px, py, [CENTER + 92, 236], [CENTER + 104, 186], 9) ||
    capsule(px, py, [CENTER + 104, 186], [CENTER + 96, 158], 8)

  if (!inside) return 0

  if (ellipse(px, py, CENTER - 22, 92, 9, 8) || ellipse(px, py, CENTER + 22, 92, 9, 8)) return 0

  if (body && Math.abs(px - CENTER) < 4 && py > 236) return 0

  if (head && ellipse(px, py, CENTER, 112, 6, 6)) return 2

  return 1
}

const MASK = Array.from({ length: ROWS }, (_, row) =>
  Array.from({ length: COLS }, (_, col) => cell((col + 0.5) * CELL_WIDTH, (row + 0.5) * CELL_HEIGHT)),
)

const randomGlyph = () => Math.floor(Math.random() * GLYPHS.length)

/** Molly, the sitting cat of the start screen: a silhouette of characters that flicker. Still under reduced motion. */
export function Mascot() {
  const glyphs = MASK.map((row) => row.map(randomGlyph))

  const draw = () =>
    MASK.map((row, r) =>
      row
        .map((value, c) => {
          if (value === 1) return GLYPHS[glyphs[r][c]]

          return value === 2 ? "·" : " "
        })
        .join("")
        .trimEnd(),
    ).join("\n")

  const [text, setText] = createSignal(draw())

  onMount(() => {
    let timer: ReturnType<typeof setInterval> | undefined

    const sync = () => {
      clearInterval(timer)
      timer = undefined

      if (prefersReducedMotion()) return

      timer = setInterval(() => {
        if (document.hidden || !document.hasFocus()) return

        glyphs.forEach((row, r) =>
          row.forEach((_, c) => {
            if (Math.random() < 0.08) glyphs[r][c] = randomGlyph()
          }),
        )
        setText(draw())
      }, 140)
    }

    sync()
    onCleanup(observeReducedMotion(sync))
    onCleanup(() => clearInterval(timer))
  })

  return (
    <pre aria-hidden="true" data-component="new-session-mascot">
      {text()}
    </pre>
  )
}
