// Generates molly's app icon set: Molly, the sitting cat from the Quiet mockup, as a solid silhouette on a dark
// rounded tile. No dependencies: it rasterizes the shapes itself and writes PNG, ICNS and ICO by hand.
//
//   bun ./script/generate-icons.ts            # writes icons/{dev,beta,prod}
//   bun ./script/generate-icons.ts prod       # one channel
//
// Every smaller size is an area-averaged downsample of the 1024px render, in premultiplied alpha, so the edges carry
// no light halo on dark backgrounds (see icons/README.md).
import { mkdirSync, writeFileSync } from "node:fs"
import path from "node:path"
import { crc32, deflateSync } from "node:zlib"

const MASTER = 1024

const SAMPLES = 4

const TILE = { background: [0x14, 0x13, 0x11], line: [0x2e, 0x2a, 0x26] } as const

// The cat's color tells the channels apart in the Dock: mint for prod, peach for beta, lavender for dev.
const CAT_COLORS = {
  prod: [0x9f, 0xe3, 0xc1],
  beta: [0xf2, 0xb8, 0xa0],
  dev: [0xb9, 0xc4, 0xff],
} as const

type CatColor = (typeof CAT_COLORS)[keyof typeof CAT_COLORS]

// macOS app icon grid: an 824px tile centered on the 1024px canvas, corners close to Apple's continuous curve.
const TILE_SIZE = 824

const TILE_EXPONENT = 5

// The cat is the mockup's mascot geometry (a 250 x 299 drawing). The scale makes it about 60% of the tile height.
const CAT_BOUNDS = { cx: 141.5, cy: 146, height: 264 }

const CAT_HEIGHT = 500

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

const CX = 120

// 0 outside, 1 cat, 2 the parts cut out of it (eyes, the gap between the paws), 3 the nose.
function catAt(px: number, py: number) {
  const body = ellipse(px, py, CX, 205, 70, 78) && py < 278
  const head = ellipse(px, py, CX, 92, 56, 46)

  const inside =
    body ||
    head ||
    triangle(px, py, [CX - 52, 78], [CX - 44, 14], [CX - 12, 52]) ||
    triangle(px, py, [CX + 52, 78], [CX + 44, 14], [CX + 12, 52]) ||
    capsule(px, py, [CX + 40, 262], [CX + 92, 238], 10) ||
    capsule(px, py, [CX + 92, 236], [CX + 104, 186], 9) ||
    capsule(px, py, [CX + 104, 186], [CX + 96, 158], 8)

  if (!inside) return 0

  if (ellipse(px, py, CX - 22, 92, 9, 8) || ellipse(px, py, CX + 22, 92, 9, 8)) return 2

  if (body && Math.abs(px - CX) < 4 && py > 236) return 2

  if (head && ellipse(px, py, CX, 112, 6, 6)) return 3

  return 1
}

function tileAt(x: number, y: number) {
  const half = TILE_SIZE / 2

  return Math.abs((x - MASTER / 2) / half) ** TILE_EXPONENT + Math.abs((y - MASTER / 2) / half) ** TILE_EXPONENT <= 1
}

// Premultiplied RGBA floats, 0..1, MASTER x MASTER.
function renderMaster(color: CatColor) {
  const pixels = new Float32Array(MASTER * MASTER * 4)
  const tileAlpha = new Float32Array(MASTER * MASTER)
  const scale = CAT_HEIGHT / CAT_BOUNDS.height
  const total = SAMPLES * SAMPLES

  for (let y = 0; y < MASTER; y++) {
    for (let x = 0; x < MASTER; x++) {
      let tile = 0
      let cat = 0
      let nose = 0

      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const fx = x + (sx + 0.5) / SAMPLES
          const fy = y + (sy + 0.5) / SAMPLES

          if (!tileAt(fx, fy)) continue
          tile++

          const kind = catAt(CAT_BOUNDS.cx + (fx - MASTER / 2) / scale, CAT_BOUNDS.cy + (fy - MASTER / 2) / scale)

          if (kind === 1) cat++

          if (kind === 3) nose++
        }
      }

      const index = (y * MASTER + x) * 4
      tileAlpha[y * MASTER + x] = tile / total

      if (tile === 0) continue

      // Cat over tile; the nose is dimmer than the fur, as in the mockup.
      const catCover = cat / tile
      const noseCover = (nose / tile) * 0.45

      const colors = [0, 1, 2].map((channel) => {
        const base = TILE.background[channel]
        const fur = base + (color[channel] - base) * catCover

        return (fur + (color[channel] - fur) * noseCover) / 255
      })

      const alpha = tile / total
      pixels[index] = colors[0] * alpha
      pixels[index + 1] = colors[1] * alpha
      pixels[index + 2] = colors[2] * alpha
      pixels[index + 3] = alpha
    }
  }

  return composeShadow(pixels, tileAlpha)
}

// The production Icon Composer package (icons/prod/icon.icon) takes a full-bleed square layer and applies the macOS
// 26 mask itself, so it gets the same cat at the same proportion, on a flat dark square with no tile or shadow.
function renderFlat(color: CatColor) {
  const pixels = new Float32Array(MASTER * MASTER * 4)
  const scale = (CAT_HEIGHT / TILE_SIZE) * MASTER / CAT_BOUNDS.height
  const total = SAMPLES * SAMPLES

  for (let y = 0; y < MASTER; y++) {
    for (let x = 0; x < MASTER; x++) {
      let cat = 0
      let nose = 0

      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const fx = x + (sx + 0.5) / SAMPLES
          const fy = y + (sy + 0.5) / SAMPLES
          const kind = catAt(CAT_BOUNDS.cx + (fx - MASTER / 2) / scale, CAT_BOUNDS.cy + (fy - MASTER / 2) / scale)

          if (kind === 1) cat++

          if (kind === 3) nose++
        }
      }

      const index = (y * MASTER + x) * 4
      const fur = cat / total
      const dim = (nose / total) * 0.45

      for (let channel = 0; channel < 3; channel++) {
        const base = TILE.background[channel]
        const mixed = base + (color[channel] - base) * fur
        pixels[index + channel] = (mixed + (color[channel] - mixed) * dim) / 255
      }

      pixels[index + 3] = 1
    }
  }

  return pixels
}

// The soft drop shadow macOS icons carry: straight down, dark, no color. Blurred with three box passes.
function composeShadow(pixels: Float32Array, tileAlpha: Float32Array) {
  const offset = 12
  const radius = 14
  const strength = 0.32
  const shadow = new Float32Array(MASTER * MASTER)

  for (let y = 0; y < MASTER; y++) {
    for (let x = 0; x < MASTER; x++) {
      const sy = y - offset
      shadow[y * MASTER + x] = sy >= 0 ? tileAlpha[sy * MASTER + x] : 0
    }
  }

  const scratch = new Float32Array(MASTER * MASTER)

  for (let pass = 0; pass < 3; pass++) {
    boxBlur(shadow, scratch, radius, true)
    boxBlur(scratch, shadow, radius, false)
  }

  for (let i = 0; i < MASTER * MASTER; i++) {
    const under = shadow[i] * strength * (1 - pixels[i * 4 + 3])
    pixels[i * 4 + 3] += under
  }

  return pixels
}

function boxBlur(source: Float32Array, target: Float32Array, radius: number, horizontal: boolean) {
  const width = radius * 2 + 1

  for (let line = 0; line < MASTER; line++) {
    let sum = 0
    const at = (i: number) => (horizontal ? line * MASTER + i : i * MASTER + line)

    for (let i = -radius; i <= radius; i++) sum += i >= 0 && i < MASTER ? source[at(i)] : 0

    for (let i = 0; i < MASTER; i++) {
      target[at(i)] = sum / width
      const add = i + radius + 1
      const drop = i - radius
      sum += (add < MASTER ? source[at(add)] : 0) - (drop >= 0 ? source[at(drop)] : 0)
    }
  }
}

// Area-averaged downsample of premultiplied pixels, then back to straight 8-bit RGBA.
function resize(master: Float32Array, size: number) {
  const out = Buffer.alloc(size * size * 4)
  const ratio = MASTER / size

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const r = [0, 0, 0, 0]
      const y0 = Math.floor(y * ratio)
      const y1 = Math.max(y0 + 1, Math.floor((y + 1) * ratio))
      const x0 = Math.floor(x * ratio)
      const x1 = Math.max(x0 + 1, Math.floor((x + 1) * ratio))

      for (let sy = y0; sy < y1; sy++)
        for (let sx = x0; sx < x1; sx++) for (let c = 0; c < 4; c++) r[c] += master[(sy * MASTER + sx) * 4 + c]

      const count = (y1 - y0) * (x1 - x0)
      const alpha = r[3] / count
      const index = (y * size + x) * 4

      for (let c = 0; c < 3; c++) out[index + c] = alpha > 0 ? Math.round(Math.min(1, r[c] / count / alpha) * 255) : 0
      out[index + 3] = Math.round(alpha * 255)
    }
  }

  return out
}

function png(size: number, rgba: Buffer) {
  const raw = Buffer.alloc((size * 4 + 1) * size)

  for (let y = 0; y < size; y++) rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4)

  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(8)
    head.writeUInt32BE(data.length, 0)
    head.write(type, 4, "ascii")
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)

    return Buffer.concat([head, data, crc])
  }

  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.set([8, 6, 0, 0, 0], 8)

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

// ICNS entries with PNG payloads; the retina types hold the next size up.
const ICNS_TYPES: ReadonlyArray<readonly [string, number]> = [
  ["icp4", 16],
  ["icp5", 32],
  ["icp6", 64],
  ["ic07", 128],
  ["ic08", 256],
  ["ic09", 512],
  ["ic10", 1024],
  ["ic11", 32],
  ["ic12", 64],
  ["ic13", 256],
  ["ic14", 512],
]

function icns(images: Map<number, Buffer>) {
  const entries = ICNS_TYPES.map(([type, size]) => {
    const data = images.get(size)!
    const head = Buffer.alloc(8)
    head.write(type, 0, "ascii")
    head.writeUInt32BE(data.length + 8, 4)

    return Buffer.concat([head, data])
  })

  const body = Buffer.concat(entries)
  const head = Buffer.alloc(8)
  head.write("icns", 0, "ascii")
  head.writeUInt32BE(body.length + 8, 4)

  return Buffer.concat([head, body])
}

// A Windows icon with PNG frames. A size of 256 is stored as 0.
function ico(images: Map<number, Buffer>, sizes: readonly number[]) {
  const head = Buffer.alloc(6)
  head.writeUInt16LE(1, 2)
  head.writeUInt16LE(sizes.length, 4)

  const directory = Buffer.alloc(16 * sizes.length)
  let offset = head.length + directory.length

  sizes.forEach((size, i) => {
    const data = images.get(size)!
    directory[i * 16] = size === 256 ? 0 : size
    directory[i * 16 + 1] = size === 256 ? 0 : size
    directory.writeUInt16LE(1, i * 16 + 4)
    directory.writeUInt16LE(32, i * 16 + 6)
    directory.writeUInt32LE(data.length, i * 16 + 8)
    directory.writeUInt32LE(offset, i * 16 + 12)
    offset += data.length
  })

  return Buffer.concat([head, directory, ...sizes.map((size) => images.get(size)!)])
}

const iconsDir = path.join(import.meta.dirname, "../icons")

// Square logos for the Windows store and the Tauri-era asset names the packaging still reads.
const NAMED_SIZES: ReadonlyArray<readonly [string, number]> = [
  ["32x32.png", 32],
  ["64x64.png", 64],
  ["128x128.png", 128],
  ["128x128@2x.png", 256],
  ["dock.png", 256],
  ["icon.png", 512],
  ["StoreLogo.png", 50],
  ...[30, 44, 71, 89, 107, 142, 150, 284, 310].map((size) => [`Square${size}x${size}Logo.png`, size] as const),
]

const arg = process.argv[2]

const channels = arg === "dev" || arg === "beta" || arg === "prod" ? [arg] : ["dev", "beta", "prod"]

const sizes = new Set<number>([...ICNS_TYPES.map(([, size]) => size), ...NAMED_SIZES.map(([, size]) => size), 48])

channels.forEach((channel) => {
  const dir = path.join(iconsDir, channel)
  const color = CAT_COLORS[channel]
  const master = renderMaster(color)
  const images = new Map([...sizes].map((size) => [size, png(size, resize(master, size))] as const))
  mkdirSync(dir, { recursive: true })

  if (channel === "prod")
    writeFileSync(path.join(dir, "icon.icon/Assets/icon.png"), png(MASTER, resize(renderFlat(color), MASTER)))

  NAMED_SIZES.forEach(([name, size]) => writeFileSync(path.join(dir, name), images.get(size)!))
  writeFileSync(path.join(dir, "icon.icns"), icns(images))
  writeFileSync(path.join(dir, "icon.ico"), ico(images, [16, 32, 48, 64, 128, 256]))
  console.log(`Wrote the ${channel} icon set to ${dir}`)
})
