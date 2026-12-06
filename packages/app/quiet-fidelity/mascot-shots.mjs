// Molly, drawn wherever she appears (the first run, Home, About), in both themes at zoom 1 and 1.25: a picture of each, and a
// measurement that she is one piece: every line the same width, the block as wide as the 38 cells it is sampled on, and the
// block centred on its screen (not line by line). Not part of the suite; run it after touching the mascot or its parents.
//
//   LAB_URL=http://127.0.0.1:6417 node quiet-fidelity/mascot-shots.mjs <outDir>
import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const out = resolve(process.argv[2] ?? "out/mascot")
const SCREENS = {
  onboarding: "quiet-onboarding--onboarding-welcome",
  home: "quiet-shell--home",
  kit: "quiet-kit--components",
}

mkdirSync(out, { recursive: true })

const browser = await chromium.launch({ channel: "chrome" })
let failed = 0

try {
  for (const [name, story] of Object.entries(SCREENS)) {
    for (const theme of ["light", "dark"]) {
      for (const scale of [1, 1.25]) {
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", deviceScaleFactor: scale })
        const page = await context.newPage()

        await prepare(page, { theme })
        await page.goto(`${base}/?id=${story}&globals=theme:${theme}`)
        await page.waitForSelector("pre[data-component='quiet-mascot']", { timeout: 20_000 })
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(300)

        const found = await page.evaluate(() => {
          const pre = document.querySelector("pre[data-component='quiet-mascot']")
          const rect = pre.getBoundingClientRect()
          const style = getComputedStyle(pre)
          const lines = pre.textContent.split("\n")
          const parent = pre.parentElement.getBoundingClientRect()

          return {
            lines: lines.length,
            widths: [...new Set(lines.map((line) => [...line].length))],
            width: rect.width,
            height: rect.height,
            offset: rect.left + rect.width / 2 - (parent.left + parent.width / 2),
            font: style.fontFamily.split(",")[0],
            lineHeight: style.lineHeight,
            letterSpacing: style.letterSpacing,
            whiteSpace: style.whiteSpace,
          }
        })

        const label = `${name} ${theme} x${scale}`
        const ok =
          found.widths.length === 1 &&
          found.whiteSpace === "pre" &&
          found.lineHeight === "13px" &&
          (found.letterSpacing === "normal" || found.letterSpacing === "0px") &&
          Math.abs(found.width - 38 * 6.6) < 1.5 &&
          Math.abs(found.height - found.lines * 13) < 0.5 &&
          (name === "kit" || Math.abs(found.offset) < 1.5)

        if (!ok) failed++
        console.log(ok ? "ok  " : "FAIL", label, JSON.stringify(found))

        const file = join(out, `${name}.${theme}.x${scale === 1 ? "1" : "1.25"}.png`)

        await page.screenshot({ path: file, fullPage: name === "kit" ? false : false })
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}

process.exit(failed ? 1 : 0)
