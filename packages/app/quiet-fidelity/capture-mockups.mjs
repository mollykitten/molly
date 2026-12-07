// Renders each Quiet artboard in Chrome and writes its key boxes to `reference/<screen>.<theme>.json`.
//
//   node capture-mockups.mjs [screen ...]
//
// The window is 1440 wide. The artboards of 06, 07, 09 and 10 are taller than 900 and scroll as documents, so the
// reference is taken in a window as tall as the artboard's document (06: 1080, 07: 1105, 09: 997, 10: 1040, whose root has
// min-height 1040); the app is measured in the same window.
// Screenshots go to `out/mock/` (not committed).
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"
import { screens, themes, viewport } from "./boxes.mjs"
import { serveMockups } from "./mockup-server.mjs"
import { prepare } from "./prepare.mjs"
import { readAbove, readStructure, structureRoots } from "./structure.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const only = process.argv.slice(2)

mkdirSync(join(here, "reference"), { recursive: true })
mkdirSync(join(here, "out", "mock"), { recursive: true })

const { server, port } = await serveMockups()
const browser = await chromium.launch({ channel: "chrome" })

try {
  for (const [name, screen] of Object.entries(screens)) {
    if (only.length && !only.includes(name)) continue

    for (const theme of themes) {
      const context = await browser.newContext({ viewport, reducedMotion: "reduce", deviceScaleFactor: 1 })
      const page = await context.newPage()
      await prepare(page, { theme })
      await page.goto(`http://127.0.0.1:${port}/${screen.file}`)
      await page.waitForSelector(".qt")
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(600)

      const height = await page.evaluate(() => Math.max(900, document.documentElement.scrollHeight))
      await page.setViewportSize({ width: viewport.width, height })
      await page.waitForTimeout(400)

      const fonts = await page.evaluate(() => ({
        inter: document.fonts.check("14px Inter"),
        mono: document.fonts.check("12px 'JetBrains Mono'"),
      }))
      if (!fonts.inter || !fonts.mono) throw new Error(`${name}/${theme}: fonts did not load ${JSON.stringify(fonts)}`)

      const boxes = {}
      for (const [key, selector] of Object.entries(screen.boxes)) {
        const box = await page.evaluate((sel) => {
          const el = document.querySelector(sel)
          if (!el) return null
          const r = el.getBoundingClientRect()
          return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height }
        }, selector)
        if (!box) throw new Error(`${name}/${theme}: no element for ${key} (${selector})`)
        boxes[key] = box
      }

      // A screen measured against the kit's grid (boxes.mjs, `grid`) also keeps, per box, the gap to the thing above it in its
      // block. It, and a screen that names its `structure`, keep what the page is made of (structure.mjs).
      const extra = {}
      if (screen.grid) {
        extra.above = {}
        for (const [key, block] of Object.entries(screen.grid.in)) {
          const gap = await page.evaluate(readAbove, [screen.boxes[key], screen.boxes[block]])
          if (gap === null) throw new Error(`${name}/${theme}: no gap above ${key} in ${block}`)
          extra.above[key] = gap
        }
      }
      if (screen.grid || screen.structure) {
        extra.structure = {}
        for (const [root, [selector]] of Object.entries(structureRoots(screen))) {
          const structure = await page.evaluate(readStructure, selector)
          if (!structure) throw new Error(`${name}/${theme}: no element for the structure ${root} (${selector})`)
          extra.structure[root] = structure
        }
      }

      writeFileSync(
        join(here, "reference", `${name}.${theme}.json`),
        JSON.stringify({ screen: screen.title, theme, viewport: { width: viewport.width, height }, boxes, ...extra }, null, 2) +
          "\n",
      )
      await page.screenshot({ path: join(here, "out", "mock", `${name}.${theme}.png`), fullPage: false })
      await page.screenshot({
        path: join(here, "out", "mock", `${name}.${theme}.900.png`),
        clip: { x: 0, y: 0, width: viewport.width, height: Math.min(900, height) },
      })
      console.log(`${name}/${theme}: ${Object.keys(boxes).length} boxes, window ${viewport.width}x${height}`)
      await context.close()
    }
  }
} finally {
  await browser.close()
  server.close()
}
