// The states no mockup draws (crashes, an unreachable server, the first start, nothing connected, narrow windows),
// checked against rules instead of an artboard:
//
//   LAB_URL=http://127.0.0.1:6417 node notices.mjs [state ...]
//
// Each Lab state of `src/quiet/notice.lab.tsx` is opened in both themes at 1440 and at 420 wide (the main window's
// minimum). It fails when the page scrolls sideways, when anything visible reaches past the window, when the state has
// no title, no body or no primary action, or when an open sheet does not fit. Writes a PNG of every case to
// `out/notices/` and the findings to `out/notices.md`.
import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"
import { themes } from "./boxes.mjs"
import { prepare } from "./prepare.mjs"

const here = dirname(fileURLToPath(import.meta.url))
const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const only = process.argv.slice(2)

// `notice`: the state shows a QuietNotice (title, body, a primary action). `sheet`: open the navigation first.
const states = {
  "crash-page": { id: "quiet-notices--crash-page", notice: true },
  "crash-status": { id: "quiet-notices--crash-status", notice: true },
  "startup-failed": { id: "quiet-notices--startup-failed", notice: true },
  "server-unreachable": { id: "quiet-notices--server-unreachable", notice: true },
  "server-incompatible": { id: "quiet-notices--server-incompatible", notice: true },
  "signed-out": { id: "quiet-notices--signed-out", notice: true },
  "session-not-found": { id: "quiet-notices--session-not-found", notice: true },
  "route-not-found": { id: "quiet-notices--route-not-found", notice: true },
  "first-run": { id: "quiet-notices--first-run-choice", notice: true },
  "first-run-clone": { id: "quiet-notices--first-run-clone-form", notice: true },
  "first-run-clone-failed": { id: "quiet-notices--first-run-clone-failed", notice: true },
  "no-model": { id: "quiet-notices--no-model", card: '[data-quiet="noModel"]' },
  "narrow-home": { id: "quiet-notices--narrow-home", narrowOnly: true },
  "narrow-nav-open": { id: "quiet-notices--narrow-home", narrowOnly: true, openNav: true },
}

const sizes = [
  { name: "1440", width: 1440, height: 900 },
  { name: "420", width: 420, height: 800 },
]

mkdirSync(join(here, "out", "notices"), { recursive: true })

const browser = await chromium.launch({ channel: "chrome" })
const rows = []
let failures = 0

try {
  for (const [name, state] of Object.entries(states)) {
    if (only.length && !only.includes(name)) continue

    for (const theme of themes) {
      for (const size of sizes) {
        if (state.narrowOnly && size.width > 767) continue
        const context = await browser.newContext({
          viewport: { width: size.width, height: size.height },
          reducedMotion: "reduce",
          deviceScaleFactor: 1,
        })
        const page = await context.newPage()
        const errors = []
        page.on("pageerror", (error) => errors.push(error.message))
        await prepare(page, { theme })
        await page.goto(`${base}/?id=${state.id}&globals=theme:${theme}`)
        await page.waitForSelector('[data-quiet="root"]', { timeout: 60_000 })
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(600)

        if (state.openNav) {
          await page.click('[data-quiet="navToggle"]')
          await page.waitForTimeout(400)
        }

        const found = await page.evaluate(
          ({ notice, card, openNav, narrowOnly }) => {
            const problems = []
            const doc = document.documentElement
            const vw = innerWidth

            if (doc.scrollWidth > vw) problems.push(`page scrolls sideways (${doc.scrollWidth} > ${vw})`)

            // Anything visible whose box leaves the window sideways. Sheets that are closed are `visibility: hidden`.
            const wide = [...document.querySelectorAll("body *")].filter((el) => {
              const style = getComputedStyle(el)
              if (style.visibility === "hidden" || style.display === "none" || style.position === "fixed") return false
              if (el.closest("pre, [data-component='quiet-mascot'], .q-notice-mark")) return false
              const r = el.getBoundingClientRect()
              return r.width > 0 && (r.right > vw + 1 || r.left < -1)
            })
            if (wide.length) problems.push(`${wide.length} elements reach past the window: ${wide[0].className || wide[0].tagName}`)

            if (notice) {
              const root = document.querySelector('[data-quiet="notice"]')
              if (!root) problems.push("no notice")
              else {
                if (!root.querySelector('[data-quiet="noticeTitle"]')?.textContent?.trim()) problems.push("no title")
                if (!root.querySelector('[data-quiet="noticeBody"]')?.textContent?.trim()) problems.push("no body")
                if (!root.querySelector('button[data-kind="primary"]')) problems.push("no primary action")
              }
            }

            if (card) {
              const el = document.querySelector(card)
              if (!el) problems.push(`no ${card}`)
              else if (!el.querySelector("button")) problems.push("no action on the card")
            }

            if (narrowOnly) {
              const toggle = document.querySelector('[data-quiet="navToggle"]')
              if (!toggle) problems.push("no navigation toggle at this width")
              const nav = document.querySelector("nav.q-nav:not(.q-nav--rail)")
              const open = !!nav && getComputedStyle(nav).visibility === "visible"
              if (openNav && !open) problems.push("the navigation did not open")
              if (!openNav && open) problems.push("the navigation is open at rest")
              if (openNav && nav) {
                const r = nav.getBoundingClientRect()
                if (r.left < -1 || r.right > vw + 1) problems.push("the open navigation does not fit")
              }
            }

            return problems
          },
          { notice: !!state.notice, card: state.card, openNav: !!state.openNav, narrowOnly: !!state.narrowOnly },
        )

        if (errors.length) found.push(`${errors.length} page errors: ${errors[0]}`)
        await page.screenshot({ path: join(here, "out", "notices", `${name}.${theme}.${size.name}.png`) })
        failures += found.length ? 1 : 0
        rows.push({ name, theme, size: size.name, problems: found })
        console.log(`${name}/${theme}/${size.name}: ${found.length ? "FAIL " + found.join("; ") : "ok"}`)
        await context.close()
      }
    }
  }
} finally {
  await browser.close()
}

writeFileSync(
  join(here, "out", "notices.md"),
  [
    "| state | theme | width | result |",
    "| --- | --- | --- | --- |",
    ...rows.map((r) => `| ${r.name} | ${r.theme} | ${r.size} | ${r.problems.length ? r.problems.join("; ") : "ok"} |`),
  ].join("\n") + "\n",
)
console.log(failures ? `${failures} cases failed` : `all ${rows.length} cases ok`)
process.exit(failures ? 1 : 0)
