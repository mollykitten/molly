// Pictures of the toast stories, 1440x900, both themes, for a PR or a review. Not a measurement.
//
//   LAB_URL=http://127.0.0.1:6417 node quiet-fidelity/toast-shots.mjs <story prefix> <outDir> [states]
//
// `states` is a comma list of story suffixes (default `tones,action,long,stack`); each opens `<prefix>--<state>` and writes
// `<outDir>/<state>.<theme>.png`. WAIT is the selector that says a toast is on screen (default: the kit's `.qk-toast`), HOVER and SUFFIX are described below.
import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const [prefix, outArg, statesArg] = process.argv.slice(2)

if (!prefix || !outArg) {
  console.error("usage: node quiet-fidelity/toast-shots.mjs <story prefix> <outDir> [states]")
  process.exit(2)
}

const out = resolve(outArg)
const states = (statesArg ?? "tones,action,long,stack").split(",")
const wait = process.env.WAIT ?? ".qk-toast"

mkdirSync(out, { recursive: true })

const browser = await chromium.launch({ channel: "chrome" })

try {
  for (const state of states) {
    for (const theme of ["dark", "light"]) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", deviceScaleFactor: 1 })
      const page = await context.newPage()
      const errors = []

      page.on("pageerror", (error) => errors.push(error.message))
      await prepare(page, { theme })
      await page.goto(`${base}/?id=${prefix}--${state}&globals=theme:${theme}`)
      await page.waitForSelector(wait, { timeout: 20_000 })
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(900)
      // HOVER is a selector to move the pointer onto first (upstream's stack opens on hover); SUFFIX names the file.
      if (process.env.HOVER) {
        await page.hover(process.env.HOVER)
        await page.waitForTimeout(700)
      }
      const file = `${state}${process.env.SUFFIX ?? ""}.${theme}.png`
      await page.screenshot({ path: join(out, file) })
      console.log(`${file}${errors.length ? `  (page errors: ${errors.join(" | ")})` : ""}`)
      await context.close()
    }
  }
} finally {
  await browser.close()
}
