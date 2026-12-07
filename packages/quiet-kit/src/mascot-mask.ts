// Molly, a sitting cat, as a mask of character cells. A port of `mascotMask()` and `mascot()` from the Quiet mockups
// (Quiet.dc.html), line for line: same grid, same geometry, same glyph set.
//
// Cell metrics are part of the picture. The mask is sampled on a 38 x 23 grid of 6.6 x 13 px cells, which is what
// JetBrains Mono at 11px with a 13px line height and no letter spacing gives; draw it with any other metrics and the
// cat stretches. `MASCOT_METRICS` is that contract, `mascotBox()` the box it implies.

export const GLYPHS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"

export const MASCOT_METRICS = {
  cols: 38,
  rows: 23,
  /** Advance of one JetBrains Mono glyph at 11px (0.6 em). */
  advance: 6.6,
  fontSize: 11,
  lineHeight: 13,
  letterSpacing: 0,
} as const

export type Cell = 0 | 1 | 2

type Point = readonly [number, number]

const cap = (px: number, py: number, a: Point, b: Point, r: number) => {
  const vx = b[0] - a[0]
  const vy = b[1] - a[1]
  const l = vx * vx + vy * vy
  let k = l ? ((px - a[0]) * vx + (py - a[1]) * vy) / l : 0
  k = k < 0 ? 0 : k > 1 ? 1 : k

  return Math.hypot(px - a[0] - vx * k, py - a[1] - vy * k) - r
}

const tri = (px: number, py: number, a: Point, b: Point, c: Point) => {
  const s = (p: Point, q: Point, r: Point) => (p[0] - r[0]) * (q[1] - r[1]) - (q[0] - r[0]) * (p[1] - r[1])
  const p: Point = [px, py]
  const d1 = s(p, a, b)
  const d2 = s(p, b, c)
  const d3 = s(p, c, a)

  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
}

const ell = (px: number, py: number, cx: number, cy: number, rx: number, ry: number) =>
  ((px - cx) / rx) ** 2 + ((py - cy) / ry) ** 2 <= 1

let cached: Cell[][] | undefined

/** 0 empty, 1 a flickering character, 2 the nose, drawn as a dim dot. */
export function mascotMask(): Cell[][] {
  if (cached) return cached

  const { cols, rows, advance, lineHeight } = MASCOT_METRICS
  const cx = 120
  const mask: Cell[][] = []

  for (let r = 0; r < rows; r++) {
    const row: Cell[] = []

    for (let c = 0; c < cols; c++) {
      const px = (c + 0.5) * advance
      const py = (r + 0.5) * lineHeight
      let v: Cell = 0

      const body = ell(px, py, cx, 205, 70, 78) && py < 278
      const head = ell(px, py, cx, 92, 56, 46)
      const earL = tri(px, py, [cx - 52, 78], [cx - 44, 14], [cx - 12, 52])
      const earR = tri(px, py, [cx + 52, 78], [cx + 44, 14], [cx + 12, 52])

      const tail =
        cap(px, py, [cx + 40, 262], [cx + 92, 238], 10) < 0 ||
        cap(px, py, [cx + 92, 236], [cx + 104, 186], 9) < 0 ||
        cap(px, py, [cx + 104, 186], [cx + 96, 158], 8) < 0

      if (body || head || earL || earR || tail) v = 1

      if (ell(px, py, cx - 22, 92, 9, 8) || ell(px, py, cx + 22, 92, 9, 8)) v = 0 // eyes

      if (body && Math.abs(px - cx) < 4 && py > 236) v = 0 // gap between the front paws

      if (head && ell(px, py, cx, 112, 6, 6)) v = 2 // nose, dimmer

      row.push(v)
    }

    mask.push(row)
  }

  cached = mask

  return mask
}

/** A glyph index per cell. `random` is injectable so tests and captures can seed it. */
export function mascotGlyphs(random: () => number = Math.random) {
  return mascotMask().map((row) => row.map(() => (random() * GLYPHS.length) | 0))
}

/** One flicker step: about 8% of the cells draw a new glyph. */
export function flicker(glyphs: number[][], random: () => number = Math.random) {
  for (const row of glyphs) for (let i = 0; i < row.length; i++) if (random() < 0.08) row[i] = (random() * GLYPHS.length) | 0
}

function cellChar(cell: number, glyph: number) {
  if (cell === 1) return GLYPHS[glyph]

  if (cell === 2) return "·"

  return " "
}

/** The `<pre>` text: trailing spaces of every row are cut, as in the mockup. */
export function mascotText(glyphs: number[][]) {
  return mascotMask()
    .map((row, r) =>
      row
        .map((v, c) => cellChar(v, glyphs[r][c]))
        .join("")
        .replace(/\s+$/, ""),
    )
    .join("\n")
}

/** The box `text` takes under `MASCOT_METRICS`: its widest row by the advance, its line count by the line height. */
export function mascotBox(text: string) {
  const lines = text.split("\n")
  const columns = Math.max(...lines.map((line) => [...line].length))
  // A trailing newline starts no line of its own in a `<pre>`.
  const count = lines.length > 1 && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length

  return { columns, lines: count, width: columns * MASCOT_METRICS.advance, height: count * MASCOT_METRICS.lineHeight }
}
