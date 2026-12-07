/**
 * Frames the raw README screenshots: each window gets rounded corners, the macOS window buttons, a shadow and a quiet
 * background in Molly's colors, in a light and a dark version. Writes WebP files under a size budget.
 *
 *   bun script/molly-readme-shots.ts <raw-dir> [out-dir]
 *
 * `<raw-dir>` holds the PNGs of `packages/app/quiet-fidelity/real-readme.mjs` (`<name>-light.png`, `<name>-dark.png`,
 * twice the CSS size). The default `out-dir` is `.github/readme`. Also writes the logo (`logo-light.webp`,
 * `logo-dark.webp`) from the app icon. Chromium (from `@playwright/test` in packages/app) draws the frames, so the shadow
 * and the corners are the browser's own; sharp (from services/site) encodes them.
 */
import { createRequire } from "node:module"
import { mkdir, readFile } from "node:fs/promises"
import path from "node:path"

const repo = path.resolve(import.meta.dir, "..")
const raw = path.resolve(process.argv[2] ?? "")
if (!process.argv[2]) throw new Error("usage: molly-readme-shots.ts <raw-dir> [out-dir]")
const out = path.resolve(process.argv[3] ?? path.join(repo, ".github/readme"))
await mkdir(out, { recursive: true })

const { chromium } = createRequire(path.join(repo, "packages/app/package.json"))("@playwright/test")
const sharp = createRequire(path.join(repo, "services/site/package.json"))("sharp")

type Scheme = "light" | "dark"
type Shot = {
  name: string
  /** Width of the framed image in CSS pixels; the file is twice that. */
  width: number
  /** Space around the window, in CSS pixels. */
  pad: number
  /** The largest file allowed, in bytes. */
  budget: number
}

const SHOTS: Shot[] = [
  { name: "hero", width: 1200, pad: 96, budget: 400_000 },
  ...["diff", "team", "modes", "safety", "models", "usage"].map((name) => ({
    name,
    width: 640,
    pad: 44,
    budget: 160_000,
  })),
]

// The site's palette (molly.kitten.software): paper and ink, with the mint of the app icon as the only color.
const PALETTE = {
  light: {
    page: "#f6f3ee",
    glow: "rgba(159, 227, 193, 0.78)",
    edge: "rgba(30, 28, 25, 0.10)",
    shadow:
      "0 1px 2px rgba(60, 48, 30, 0.08), 0 12px 28px -8px rgba(60, 48, 30, 0.18), 0 40px 80px -24px rgba(60, 48, 30, 0.28)",
  },
  dark: {
    page: "#141311",
    glow: "rgba(159, 227, 193, 0.26)",
    edge: "rgba(238, 233, 226, 0.14)",
    shadow: "0 1px 2px rgba(0, 0, 0, 0.4), 0 12px 28px -8px rgba(0, 0, 0, 0.5), 0 40px 80px -24px rgba(0, 0, 0, 0.7)",
  },
} as const

const dataUrl = async (file: string) => `data:image/png;base64,${(await readFile(file)).toString("base64")}`

const frame = (image: string, shot: Shot, scheme: Scheme, ratio: number, source: number) => {
  const colors = PALETTE[scheme]
  const inner = shot.width - shot.pad * 2
  const height = Math.round(inner / ratio)
  // The window buttons sit where macOS puts them in Molly's inset title bar (20 px in, 18 px down at the window's
  // own size), scaled with the window.
  const scale = inner / source
  const dot = 12 * scale
  return `<!doctype html><html><head><style>
    html, body { margin: 0; }
    body { width: ${shot.width}px; height: ${height + shot.pad * 2}px; background: ${colors.page}; position: relative; overflow: hidden; }
    .glow { position: absolute; inset: 0; background:
      radial-gradient(75% 60% at 50% 0%, ${colors.glow}, transparent 72%),
      radial-gradient(50% 50% at 100% 100%, ${colors.glow}, transparent 72%),
      radial-gradient(45% 45% at 0% 100%, ${colors.glow}, transparent 75%); opacity: .85; }
    .window { position: absolute; left: ${shot.pad}px; top: ${shot.pad}px; width: ${inner}px; height: ${height}px;
      border-radius: ${Math.max(6, 11 * scale)}px; overflow: hidden; box-shadow: ${colors.shadow}; }
    .window img { display: block; width: 100%; height: 100%; }
    .window::after { content: ""; position: absolute; inset: 0; border-radius: inherit; box-shadow: inset 0 0 0 1px ${colors.edge}; pointer-events: none; }
    .lights { position: absolute; left: ${20 * scale}px; top: ${18 * scale}px; display: flex; gap: ${8 * scale}px; }
    .lights i { width: ${dot}px; height: ${dot}px; border-radius: 50%; box-shadow: inset 0 0 0 0.5px rgba(0,0,0,.18); }
  </style></head><body><div class="glow"></div><div class="window"><img src="${image}"><div class="lights">
    <i style="background:#ff5f57"></i><i style="background:#febc2e"></i><i style="background:#28c840"></i>
  </div></div></body></html>`
}

// The icon on a transparent page with a shadow that reads on GitHub's white and its near-black.
const logo = (image: string, scheme: Scheme) => `<!doctype html><html><head><style>
  html, body { margin: 0; background: transparent; }
  body { width: 160px; height: 160px; display: grid; place-items: center; }
  img { width: 128px; height: 128px; filter: ${scheme === "light" ? "drop-shadow(0 6px 14px rgba(60,48,30,.22))" : "drop-shadow(0 0 1px rgba(238,233,226,.5)) drop-shadow(0 6px 18px rgba(159,227,193,.18))"}; }
</style></head><body><img src="${image}"></body></html>`

const encode = async (png: Buffer, file: string, budget: number, alpha = false) => {
  for (const quality of [94, 90, 86, 82, 78, 74, 70, 64, 58]) {
    const webp: Buffer = await sharp(png)
      .webp({ quality, alphaQuality: alpha ? 100 : undefined, effort: 6, smartSubsample: true })
      .toBuffer()
    if (webp.length <= budget || quality === 58) {
      await Bun.write(file, webp)
      const meta = await sharp(webp).metadata()
      console.log(
        `${path.relative(repo, file)}  ${meta.width}x${meta.height}  ${Math.round(webp.length / 1024)} KB  q${quality}`,
      )
      if (webp.length > budget) throw new Error(`${file} is over its budget of ${budget} bytes`)
      return
    }
  }
}

const browser = await chromium.launch()
try {
  const page = await browser.newPage({ deviceScaleFactor: 2 })

  for (const scheme of ["light", "dark"] as const) {
    for (const shot of SHOTS) {
      const source = path.join(raw, `${shot.name}-${scheme}.png`)
      const meta = await sharp(source).metadata()
      const html = frame(await dataUrl(source), shot, scheme, meta.width / meta.height, meta.width / 2)
      await page.setViewportSize({ width: shot.width, height: 100 })
      await page.setContent(html, { waitUntil: "load" })
      const png: Buffer = await page.screenshot({ fullPage: true })
      await encode(png, path.join(out, `${shot.name}-${scheme}.webp`), shot.budget)
    }

    await page.setViewportSize({ width: 160, height: 160 })
    await page.setContent(logo(await dataUrl(path.join(repo, "packages/desktop/icons/prod/icon.png")), scheme), {
      waitUntil: "load",
    })
    await encode(await page.screenshot({ omitBackground: true }), path.join(out, `logo-${scheme}.webp`), 40_000, true)
  }
} finally {
  await browser.close()
}
