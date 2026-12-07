// Measures the app against the mockups' reference boxes.
//
//   LAB_URL=http://127.0.0.1:6417 node compare.mjs [screen ...]
//
// The app side is the Lab page `quiet-shell` (the real components on the mockups' sample content). Every key box
// (`data-quiet="<key>"`) must be within TOLERANCE px of the mockup in x, y, width and height. Writes the delta table
// to `out/deltas.md` and, when the mockups' pictures are there (`capture-mockups.mjs`), a side-by-side and a diff overlay
// per screen and theme to `out/compare/`.
//
// A screen whose artboard draws another navigation than the app's one sidebar (`screen.page`, see boxes.mjs) is measured
// from its page area: the boxes' x is taken from the left edge of `main`, a box centred in `main` by the offset of its centre
// from `main`'s centre, a box that spans `main` by its two insets, a column of a grid that spans `main` by its share of the
// width, a panel beside `main` from `main`'s right edge. `main` itself is then compared in y and height only. An artboard without a `main` (the board) gives its page area as
// `screen.mockMain`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"
import { screens, themes } from "./boxes.mjs"
import { renderComparison } from "./images.mjs"
import { prepare } from "./prepare.mjs"

const TOLERANCE = 4
const here = dirname(fileURLToPath(import.meta.url))
const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const only = process.argv.slice(2)

const states = {
  home: "quiet-shell--home",
  session: "quiet-shell--session",
  inspector: "quiet-shell--inspector",
  design: "quiet-shell--design",
  appearance: "quiet-appearance--appearance",
  safety: "quiet-settings--safety",
  bench: "quiet-settings--bench",
  board: "quiet-shell--kanban",
  automations: "quiet-shell--automations",
  memory: "quiet-memory--memory",
}

mkdirSync(join(here, "out", "app"), { recursive: true })
mkdirSync(join(here, "out", "compare"), { recursive: true })

const browser = await chromium.launch({ channel: "chrome" })
const helper = await (await browser.newContext()).newPage()
const rows = []
let failures = 0

try {
  for (const [name, screen] of Object.entries(screens)) {
    if (only.length && !only.includes(name)) continue

    for (const theme of themes) {
      const reference = JSON.parse(readFileSync(join(here, "reference", `${name}.${theme}.json`), "utf8"))
      const context = await browser.newContext({
        viewport: reference.viewport,
        reducedMotion: "reduce",
        deviceScaleFactor: 1,
      })
      const page = await context.newPage()
      const errors = []
      page.on("pageerror", (error) => errors.push(error.message))
      await prepare(page, { theme })
      await page.goto(`${base}/?id=${states[name]}&globals=theme:${theme}`)
      await page.waitForSelector('[data-quiet="root"]', { timeout: 60_000 })
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(1200)

      const measure = (key) =>
        page.evaluate((k) => {
          const el = document.querySelector(`[data-quiet="${k}"]`)
          if (!el) return null
          const r = el.getBoundingClientRect()
          return { x: r.x + scrollX, y: r.y + scrollY, w: r.width, h: r.height }
        }, key)
      const boxes = {}
      for (const key of Object.keys(screen.boxes)) boxes[key] = await measure(key)

      const png = join(here, "out", "app", `${name}.${theme}.png`)
      await page.screenshot({ path: png })

      let worst = 0
      const pageModes = screen.page
      const mockMain = reference.boxes.main ?? screen.mockMain
      const appMain = boxes.main ?? (pageModes ? await measure("main") : undefined)
      for (const [key, mock] of Object.entries(reference.boxes)) {
        // Measured only while the key is still listed: a box taken out of boxes.mjs leaves the old reference alone.
        if (!(key in screen.boxes)) continue
        const app = boxes[key]
        if (!app) {
          rows.push({ screen: name, theme, key, missing: true })
          failures++
          continue
        }
        const delta =
          pageModes && mockMain && appMain
            ? fromMain(key, mock, app, mockMain, appMain, pageModes)
            : { x: app.x - mock.x, y: app.y - mock.y, w: app.w - mock.w, h: app.h - mock.h }
        const max = Math.max(...Object.values(delta).map(Math.abs))
        worst = Math.max(worst, max)
        if (max > TOLERANCE) failures++
        rows.push({ screen: name, theme, key, mock, app, delta, max, pass: max <= TOLERANCE })
      }

      const mockPng = join(here, "out", "mock", `${name}.${theme}.png`)
      const result = existsSync(mockPng)
        ? await renderComparison(helper, {
            mock: join(here, "out", "mock", `${name}.${theme}.png`),
            app: png,
            mockBoxes: reference.boxes,
            appBoxes: Object.fromEntries(Object.entries(boxes).filter(([, v]) => v)),
            sideBySide: join(here, "out", "compare", `${name}.${theme}.side.png`),
            diff: join(here, "out", "compare", `${name}.${theme}.diff.png`),
          })
        : undefined
      console.log(
        `${name}/${theme}: worst ${worst.toFixed(1)}px${result ? `, ${(result.ratio * 100).toFixed(1)}% pixels differ` : ""}${errors.length ? `, ${errors.length} page errors: ${errors[0]}` : ""}`,
      )
      await context.close()
    }
  }
} finally {
  await browser.close()
}

/**
 * A box's difference measured from the page area (`main`). `left` (the default): x from `main`'s left edge. `center`: the
 * centre's offset from `main`'s centre. `fill`: the left inset in x and the right inset in width. `window`: as it is (a box
 * anchored to the window, like an aside on the right). `after`: x from `main`'s right edge (a box in a panel beside `main`).
 * `rest`: a panel from `main`'s right edge to the window's, by its left inset from `main` and its right edge. `{ col, of }`:
 * column `col` of `of` equal columns that span `main`, which each take their share of `main`'s change in width. `main`: y and
 * height only.
 */
function fromMain(key, mock, app, mockMain, appMain, page) {
  const mode = key === "main" ? "main" : (page[key] ?? "left")
  const dy = app.y - mock.y
  const dh = app.h - mock.h

  if (mode === "main") return { x: 0, y: dy, w: 0, h: dh }
  if (typeof mode === "object") {
    const share = (appMain.w - mockMain.w) / mode.of
    return { x: app.x - appMain.x - (mock.x - mockMain.x) - mode.col * share, y: dy, w: app.w - mock.w - share, h: dh }
  }
  if (mode === "window") return { x: app.x - mock.x, y: dy, w: app.w - mock.w, h: dh }
  const fromRight = (box, main) => box.x - (main.x + main.w)
  if (mode === "after")
    return { x: fromRight(app, appMain) - fromRight(mock, mockMain), y: dy, w: app.w - mock.w, h: dh }
  if (mode === "rest")
    return {
      x: fromRight(app, appMain) - fromRight(mock, mockMain),
      y: dy,
      w: app.x + app.w - (mock.x + mock.w),
      h: dh,
    }
  if (mode === "center") {
    const offset = (box, main) => box.x + box.w / 2 - (main.x + main.w / 2)
    return { x: offset(app, appMain) - offset(mock, mockMain), y: dy, w: app.w - mock.w, h: dh }
  }
  if (mode === "fill") {
    const right = (box, main) => main.x + main.w - (box.x + box.w)
    return {
      x: app.x - appMain.x - (mock.x - mockMain.x),
      y: dy,
      w: right(app, appMain) - right(mock, mockMain),
      h: dh,
    }
  }
  return { x: app.x - appMain.x - (mock.x - mockMain.x), y: dy, w: app.w - mock.w, h: dh }
}

const fmt = (n) => (Math.round(n * 10) / 10).toString()
const lines = [
  "| screen | theme | box | mockup x,y,w,h | app x,y,w,h | max delta | |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  ...rows.map((r) =>
    r.missing
      ? `| ${r.screen} | ${r.theme} | ${r.key} | | missing | | FAIL |`
      : `| ${r.screen} | ${r.theme} | ${r.key} | ${[r.mock.x, r.mock.y, r.mock.w, r.mock.h].map(fmt).join(", ")} | ${[r.app.x, r.app.y, r.app.w, r.app.h].map(fmt).join(", ")} | ${fmt(r.max)} | ${r.pass ? "ok" : "FAIL"} |`,
  ),
]
writeFileSync(join(here, "out", "deltas.md"), lines.join("\n") + "\n")
writeFileSync(join(here, "out", "deltas.json"), JSON.stringify(rows, null, 2) + "\n")
console.log(
  rows
    .filter((r) => !r.pass)
    .map((r) =>
      r.missing
        ? `${r.screen}/${r.theme} ${r.key}: missing`
        : `${r.screen}/${r.theme} ${r.key}: max ${fmt(r.max)} (dx ${fmt(r.delta.x)}, dy ${fmt(r.delta.y)}, dw ${fmt(r.delta.w)}, dh ${fmt(r.delta.h)})`,
    )
    .join("\n"),
)
console.log(failures ? `${failures} boxes outside ${TOLERANCE}px` : "all boxes within tolerance")
process.exitCode = failures ? 1 : 0
