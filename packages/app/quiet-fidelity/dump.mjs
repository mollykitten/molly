// Prints the element tree under a selector with boxes and key styles: `node dump.mjs <state> <selector> [theme] [depth]`.
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const [state, selector, theme = "dark", depth = "4"] = process.argv.slice(2)
const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const browser = await chromium.launch({ channel: "chrome" })
const page = await (await browser.newContext({ viewport: { width: 1440, height: Number(process.env.H ?? 900) }, reducedMotion: "reduce" })).newPage()
await prepare(page, { theme })
await page.goto(`${base}/?id=${state}&globals=theme:${theme}`)
await page.waitForSelector('[data-quiet="root"]', { timeout: 60_000 })
await page.waitForTimeout(1200)
const out = await page.evaluate(
  ({ selector, depth }) => {
    const lines = []
    const walk = (el, d) => {
      const r = el.getBoundingClientRect()
      const cs = getComputedStyle(el)
      const id = [el.tagName.toLowerCase(), el.getAttribute("data-quiet") && `[q=${el.getAttribute("data-quiet")}]`, el.getAttribute("data-component") && `[c=${el.getAttribute("data-component")}]`, el.getAttribute("data-slot") && `[s=${el.getAttribute("data-slot")}]`, el.getAttribute("data-action") && `[a=${el.getAttribute("data-action")}]`, (el.className && typeof el.className === "string") ? "." + el.className.split(/\s+/).slice(0, 4).join(".") : ""].filter(Boolean).join("")
      lines.push(`${"  ".repeat(d)}${id} ${Math.round(r.x * 10) / 10},${Math.round(r.y * 10) / 10} ${Math.round(r.width * 10) / 10}x${Math.round(r.height * 10) / 10} pad=${cs.padding} font=${cs.fontSize}/${cs.lineHeight} ${cs.fontWeight} gap=${cs.gap} ls=${cs.letterSpacing} ff=${cs.fontFamily.slice(0, 14)} fv=${cs.fontVariationSettings}/${cs.fontFeatureSettings}/${cs.fontKerning}/${cs.textRendering}${el.children.length === 0 ? " “" + (el.textContent || "").slice(0, 30) + "”" : ""}`)
      if (d < depth) for (const c of el.children) walk(c, d + 1)
    }
    const el = document.querySelector(selector)
    if (!el) return "no element for " + selector
    walk(el, 0)
    return lines.join("\n")
  },
  { selector, depth: Number(depth) },
)
console.log(out)
await browser.close()
