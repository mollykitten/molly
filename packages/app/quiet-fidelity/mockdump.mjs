// Prints the element tree of an artboard under a selector: `node mockdump.mjs <file> <selector> [theme] [depth]`.
import { chromium } from "@playwright/test"
import { serveMockups } from "./mockup-server.mjs"
import { prepare } from "./prepare.mjs"

const [file, selector, theme = "dark", depth = "3"] = process.argv.slice(2)
const { server, port } = await serveMockups()
const browser = await chromium.launch({ channel: "chrome" })
const page = await (await browser.newContext({ viewport: { width: 1440, height: Number(process.env.H ?? 900) }, reducedMotion: "reduce" })).newPage()
await prepare(page, { theme })
await page.goto(`http://127.0.0.1:${port}/${file}`)
await page.waitForSelector(".qt")
await page.evaluate(() => document.fonts.ready)
await page.waitForTimeout(800)
console.log(
  await page.evaluate(
    ({ selector, depth }) => {
      const lines = []
      const walk = (el, d) => {
        const r = el.getBoundingClientRect()
        const cs = getComputedStyle(el)
        lines.push(`${"  ".repeat(d)}${el.tagName.toLowerCase()} ${Math.round(r.x * 10) / 10},${Math.round(r.y * 10) / 10} ${Math.round(r.width * 10) / 10}x${Math.round(r.height * 10) / 10} font=${cs.fontSize}/${cs.lineHeight} gap=${cs.gap}${el.children.length === 0 ? " “" + (el.textContent || "").slice(0, 24) + "”" : ""}`)
        if (d < depth) for (const c of el.children) walk(c, d + 1)
      }
      const el = document.querySelector(selector)
      if (!el) return "no element"
      walk(el, 0)
      return lines.join("\n")
    },
    { selector, depth: Number(depth) },
  ),
)
await browser.close()
server.close()
