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
  // Settings → About: Molly's name, the version and the one credit line; nothing of OpenCode's marketing.
  about: { id: "quiet-notices--about", about: true },
  // The server connect page (web builds): the pairing link, the password, a refused link, a check in flight.
  "connect-pairing": { id: "app-connect-to-server--pairing-link", connect: true },
  "connect-password": { id: "app-connect-to-server--password", connect: true },
  "connect-expired": { id: "app-connect-to-server--expired-link", connect: true },
  "connect-checking": { id: "app-connect-to-server--checking", connect: true },
  // The screens with a mockup, at the narrow width only (the compare suite measures them wide).
  "narrow-session": { id: "quiet-shell--session", narrowOnly: true, layout: true },
  "narrow-inspector": { id: "quiet-shell--inspector", narrowOnly: true, layout: true },
  "narrow-board": { id: "quiet-shell--kanban", narrowOnly: true, layout: true, segment: true },
  "narrow-automations": { id: "quiet-shell--automations", narrowOnly: true, layout: true },
  "narrow-memory": { id: "quiet-memory--memory", narrowOnly: true, layout: true, aside: true },
  "narrow-memory-history": { id: "quiet-memory--memory", narrowOnly: true, layout: true, aside: true, openAside: true },
  "narrow-appearance": { id: "quiet-appearance--appearance", narrowOnly: true, layout: true },
  "narrow-safety": { id: "quiet-settings--safety", narrowOnly: true, layout: true },
  "narrow-bench": { id: "quiet-settings--bench", narrowOnly: true, layout: true },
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
        await page.waitForSelector('[data-quiet="root"], .settings-about-content', { timeout: 60_000 })
        await page.evaluate(() => document.fonts.ready)
        await page.waitForTimeout(600)

        if (state.openAside) {
          await page.click('[data-quiet="asideToggle"]')
          await page.waitForTimeout(400)
        }

        if (state.openNav) {
          // The one sidebar is a strip in a narrow window; its fold button lays it open over the page.
          await page.click('[data-quiet="navFold"]')
          await page.waitForTimeout(400)
        }

        const found = await page.evaluate(
          ({ notice, card, openNav, narrowOnly, segment, aside, openAside, layout, connect, about }) => {
            const problems = []
            const doc = document.documentElement
            const vw = innerWidth

            if (doc.scrollWidth > vw) problems.push(`page scrolls sideways (${doc.scrollWidth} > ${vw})`)

            // Anything visible whose box leaves the window sideways. Sheets that are closed are `visibility: hidden`.
            // A box inside a scroll container that fits the window is the container's business, not the window's.
            const clipped = (el) => {
              for (let node = el.parentElement; node && node !== document.body; node = node.parentElement) {
                const overflowX = getComputedStyle(node).overflowX
                if (overflowX !== "visible" && node.getBoundingClientRect().right <= vw + 1) return true
              }
              return false
            }
            const wide = [...document.querySelectorAll("body *")].filter((el) => {
              const style = getComputedStyle(el)
              if (style.visibility === "hidden" || style.display === "none" || style.position === "fixed") return false
              if (el.closest("pre, [data-component='quiet-mascot'], .qk-hero-mark")) return false
              if (clipped(el)) return false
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

            // Text drawn over other text: the lines of every visible text node, clipped to what scrolling containers and the
            // window show, must not cross the lines of another node. (The background layer and the cat are pictures.)
            if (layout || notice || connect || card || about) {
              const lines = []
              const sheetOpen = !!document.querySelector("[data-nav-open], [data-aside-open]")
              const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
              for (let node = walker.nextNode(); node; node = walker.nextNode()) {
                const owner = node.parentElement
                if (!owner || !node.textContent.trim()) continue
                if (owner.closest("pre[data-component='quiet-mascot'], .qk-hero-mark, script, style, [aria-hidden='true']")) continue
                // Behind an open sheet the page is covered (and inert).
                if (sheetOpen && owner.closest(".q-main")) continue
                const style = getComputedStyle(owner)
                if (style.visibility === "hidden" || style.display === "none") continue
                const range = document.createRange()
                range.selectNodeContents(node)
                for (const rect of range.getClientRects()) {
                  let { left, right, top, bottom } = rect
                  for (let anc = owner; anc && anc !== document.body; anc = anc.parentElement) {
                    const cs = getComputedStyle(anc)
                    if (cs.overflowX === "visible" && cs.overflowY === "visible") continue
                    const box = anc.getBoundingClientRect()
                    left = Math.max(left, box.left)
                    right = Math.min(right, box.right)
                    top = Math.max(top, box.top)
                    bottom = Math.min(bottom, box.bottom)
                  }
                  left = Math.max(left, 0)
                  right = Math.min(right, innerWidth)
                  top = Math.max(top, 0)
                  bottom = Math.min(bottom, innerHeight)
                  if (right - left > 2 && bottom - top > 2) lines.push({ node, owner, left, right, top, bottom, text: node.textContent.trim().slice(0, 24) })
                }
              }
              const crossed = []
              for (let i = 0; i < lines.length; i++)
                for (let j = i + 1; j < lines.length; j++) {
                  const a = lines[i]
                  const b = lines[j]
                  if (a.node === b.node) continue
                  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left)
                  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top)
                  // Lines of text are taller than their glyphs, so a few pixels of touching is not an overlap.
                  if (w > 4 && h > 6) crossed.push(`"${a.text}" over "${b.text}"`)
                }
              if (crossed.length) problems.push(`text overlaps: ${crossed.slice(0, 3).join("; ")}`)
            }

            if (about) {
              const page = document.querySelector(".settings-about-content")
              const text = page?.textContent ?? ""
              if (!page) problems.push("no About page")
              if (!text.includes("Molly by kitten.software")) problems.push("no Molly title")
              if (!text.includes("Based on OpenCode (MIT license)")) problems.push("no credit line")
              if (/opencode\.ai|anomaly|discord|contributors/i.test(text)) problems.push("upstream marketing on the About page")
            }

            if (connect) {
              const page = document.querySelector('[data-state="connect-server"]')
              if (!page) problems.push("no connect page")
              else {
                if (!page.querySelector("h1")?.textContent?.trim()) problems.push("no title")
                if (!page.querySelector('button[data-kind="primary"]')) problems.push("no primary action")
                if (!page.closest(".q-root")) problems.push("not on the Quiet background")
                // The server's commands (`opencode pair`) are code, not branding.
                if (/opencode/i.test((page.textContent ?? "").replace(/opencode (pair|service get password)/gi, "")))
                  problems.push("the page names OpenCode")
              }
            }

            if (card) {
              const el = document.querySelector(card)
              if (!el) problems.push(`no ${card}`)
              else if (!el.querySelector("button")) problems.push("no action on the card")
            }

            if (segment) {
              const seg = document.querySelector('[data-quiet="segment"]')
              if (!seg || getComputedStyle(seg).display === "none") problems.push("the board's Chat/Kanban segment is hidden")
            }

            if (aside) {
              const toggle = document.querySelector('[data-quiet="asideToggle"]')
              if (!toggle) problems.push("no aside toggle at this width")
              const slot = document.querySelector('.qk-sheet[data-side="right"]')
              const open = !!slot && getComputedStyle(slot).visibility === "visible"
              if (openAside && !open) problems.push("the aside did not open")
              if (!openAside && open) problems.push("the aside is open at rest")
              if (openAside && slot) {
                const r = slot.getBoundingClientRect()
                if (r.left < -1 || r.right > vw + 1) problems.push("the open aside does not fit")
              }
            }

            if (narrowOnly && !segment && !aside && !layout) {
              const toggle = document.querySelector('[data-quiet="navFold"]')
              if (!toggle) problems.push("no fold button at this width")
              const nav = document.querySelector('nav.qk-sidenav[data-variant="app"]')
              const slot = document.querySelector(".qk-nav-slot")
              // Open is the sidebar laid over the page; at rest it is the strip.
              const open = !!slot && slot.hasAttribute("data-over")
              if (!openNav && slot && !slot.hasAttribute("data-folded")) problems.push("the sidebar is not a strip at this width")
              if (openNav && !open) problems.push("the navigation did not open")
              if (!openNav && open) problems.push("the navigation is open at rest")
              if (openNav && nav) {
                const r = nav.getBoundingClientRect()
                if (r.left < -1 || r.right > vw + 1) problems.push("the open navigation does not fit")
              }
            }

            return problems
          },
          {
            notice: !!state.notice,
            card: state.card,
            openNav: !!state.openNav,
            narrowOnly: !!state.narrowOnly,
            segment: !!state.segment,
            aside: !!state.aside,
            openAside: !!state.openAside,
            layout: !!state.layout,
            connect: !!state.connect,
            about: !!state.about,
          },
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
