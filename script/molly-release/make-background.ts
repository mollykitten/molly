// Generates the DMG window background in the Quiet look: the warm dark tile of the app icon, a hairline frame and one
// mint arrow from the app to the Applications folder. No dependencies and no text, so it needs no fonts.
//
//   bun script/molly-release/make-background.ts     # writes background.png (660x400) and background@2x.png
//
// The Finder window is 660x400 points. dmg-settings.py places the two icons at (180, 190) and (480, 190), which is
// where the arrow points. Keep the numbers in both files in step.
import { writeFileSync } from "node:fs"
import path from "node:path"
import { crc32, deflateSync } from "node:zlib"

const WIDTH = 660
const HEIGHT = 400
const SAMPLES = 3

// The same colors as packages/desktop/script/generate-icons.ts (tile, line, prod cat).
const TILE = [0x14, 0x13, 0x11] as const
const LINE = [0x2e, 0x2a, 0x26] as const
const MINT = [0x9f, 0xe3, 0xc1] as const

const ARROW = { y: 190, from: 252, to: 408, shaft: 2.5, head: 15 }

type Color = readonly [number, number, number]

function mix(a: Color, b: Color, k: number) {
  return a.map((v, i) => v + (b[i] - v) * k)
}

// Coverage of the arrow at a point, in points (not pixels).
function arrowAt(x: number, y: number) {
  const base = ARROW.to - ARROW.head
  if (x >= ARROW.from && x <= base && Math.abs(y - ARROW.y) <= ARROW.shaft) return true
  if (x < base || x > ARROW.to) return false
  return Math.abs(y - ARROW.y) <= ((ARROW.to - x) / ARROW.head) * ARROW.head * 0.62
}

function shade(x: number, y: number): Color {
  const dx = (x - WIDTH / 2) / WIDTH
  const dy = (y - HEIGHT / 2) / HEIGHT
  // A little lift in the middle, so the flat tile does not look like a hole.
  const glow = Math.max(0, 1 - Math.hypot(dx, dy) * 2.2) * 0.35
  const base = mix(TILE, LINE, glow)
  const edge = Math.min(x, y, WIDTH - x, HEIGHT - y)
  return edge < 1 ? mix(base, LINE, 0.9) : (base as unknown as Color)
}

function render(scale: number) {
  const w = WIDTH * scale
  const h = HEIGHT * scale
  const rows: Buffer[] = []
  for (let py = 0; py < h; py++) {
    const row = Buffer.alloc(1 + w * 3)
    for (let px = 0; px < w; px++) {
      const rgb = [0, 0, 0]
      for (let sy = 0; sy < SAMPLES; sy++)
        for (let sx = 0; sx < SAMPLES; sx++) {
          const x = (px + (sx + 0.5) / SAMPLES) / scale
          const y = (py + (sy + 0.5) / SAMPLES) / scale
          const c = arrowAt(x, y) ? MINT : shade(x, y)
          for (let i = 0; i < 3; i++) rgb[i] += c[i] / (SAMPLES * SAMPLES)
        }
      for (let i = 0; i < 3; i++) row[1 + px * 3 + i] = Math.round(rgb[i])
    }
    rows.push(row)
  }
  return png(w, h, Buffer.concat(rows))
}

function chunk(type: string, data: Buffer) {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, "ascii")
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])) >>> 0, 0)
  return Buffer.concat([head, data, tail])
}

function png(w: number, h: number, raw: Buffer) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0)
  ihdr.writeUInt32BE(h, 4)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 2 // truecolor, no alpha: the window background is opaque
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

const dir = import.meta.dir
writeFileSync(path.join(dir, "background.png"), render(1))
writeFileSync(path.join(dir, "background@2x.png"), render(2))
