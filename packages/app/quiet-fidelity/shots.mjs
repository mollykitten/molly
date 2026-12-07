// Full-page pictures of a Lab state, in both themes, for a PR or a review. Not a measurement: for that see compare.mjs.
//
//   LAB_URL=http://127.0.0.1:6417 node quiet-fidelity/shots.mjs quiet-settings-models--models [outDir] [name]
//
// The Lab shell is a 100vh column whose page scrolls inside it, so the window is first made as tall as the page. Writes
// `<outDir>/<name>.dark.png` and `<name>.light.png` (outDir defaults to `out/shots`, name to the story id).
import { mkdirSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const [story, outArg, nameArg] = process.argv.slice(2)

if (!story) {
  console.error("usage: node quiet-fidelity/shots.mjs <story id> [outDir] [name]")
  process.exit(2)
}

const out = resolve(outArg ?? join(here, "out", "shots"))
const name = nameArg ?? story

mkdirSync(out, { recursive: true })

const browser = await chromium.launch({ channel: "chrome" })

try {
  for (const theme of ["dark", "light"]) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", deviceScaleFactor: 1 })
    const page = await context.newPage()
    const errors = []

    page.on("pageerror", (error) => errors.push(error.message))
    await prepare(page, { theme })
    await page.goto(`${base}/?id=${story}&globals=theme:${theme}`)
    // ROOT=none skips the shell-root wait for Lab states that are not a shell (notices, kit pages).
    if (process.env.ROOT !== "none") await page.waitForSelector(process.env.ROOT ?? "[data-quiet='root']", { timeout: 20_000 })
    await page.waitForSelector(process.env.WAIT ?? ".qk-page", { timeout: 20_000 })
    await page.evaluate(() => document.fonts.ready)

    const height = await page.evaluate(() => {
      const main = document.querySelector(".q-main")
      const top = document.querySelector('[data-quiet="topbar"]')

      return Math.ceil((main?.scrollHeight ?? 900) + (top?.getBoundingClientRect().height ?? 52) + 8)
    })

    await page.setViewportSize({ width: 1440, height: Math.max(900, height) })
    await page.waitForTimeout(300)

    const file = join(out, `${name}.${theme}.png`)

    await page.screenshot({ path: file })
    console.log(file, errors.length ? `page errors: ${errors.join(" | ")}` : "")
    await context.close()
  }
} finally {
  await browser.close()
}
