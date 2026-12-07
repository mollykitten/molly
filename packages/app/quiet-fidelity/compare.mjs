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
//
// A Settings page the artboards draw before the kit's grid (09, 15, 16: `screen.grid`) is measured by its column and blocks
// (`gridRows`): a box's x from the column's left edge (or its right inset, for a box on the right), its y as the gap to the
// thing above it in its block, its width and height as they are. On any screen whose artboard waits to be redrawn, what the kit
// or a later decision changed is listed per key in `screen.kit`, with the reason and the value the kit's tokens give (`judge`);
// such a key is held to that value, and fails if it already matches its artboard (the list goes when the artboards are
// redrawn). What the page is made of (structure.mjs, per root in `screen.structure`) must match the artboard exactly, after the
// changes `screen.kitText` names (`structureRow`).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"
import { screens, themes } from "./boxes.mjs"
import { renderComparison } from "./images.mjs"
import { prepare } from "./prepare.mjs"
import { readAbove, readLength, readProbe, readStructure, structureRoots } from "./structure.mjs"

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
      if (screen.grid) {
        const result = await gridRows(page, name, theme, screen, reference, boxes, measure)
        for (const row of result) {
          rows.push(row)
          if (!row.pass) failures++
          if (row.max !== undefined) worst = Math.max(worst, row.max)
        }
      }
      const pageModes = screen.grid ? undefined : screen.page
      const mockMain = reference.boxes.main ?? screen.mockMain
      const appMain = boxes.main ?? (pageModes ? await measure("main") : undefined)
      const kit = screen.grid ? {} : (screen.kit ?? {})
      for (const [key, mock] of Object.entries(screen.grid ? {} : reference.boxes)) {
        // Measured only while the key is still listed: a box taken out of boxes.mjs leaves the old reference alone.
        if (!(key in screen.boxes)) continue
        const app = boxes[key]
        if (!app) {
          rows.push({ screen: name, theme, key, missing: true })
          failures++
          continue
        }
        const q =
          pageModes && mockMain && appMain ? fromMain(key, mock, app, mockMain, appMain, pageModes) : { mock, app }
        const judged = await judge(page, q, kit[key] ?? {}, appMain?.w ?? reference.viewport.width, {
          key,
          boxes: { ...boxes, main: appMain },
        })
        worst = Math.max(worst, judged.max)
        if (!judged.pass) failures++
        rows.push({ screen: name, theme, key, mock, app, ...judged, kit: kit[key]?.reason })
      }
      for (const key of Object.keys(kit))
        if (!(key in screen.boxes) || !(key in reference.boxes)) {
          rows.push({ screen: name, theme, key, missing: true, pass: false, notes: ["listed in kit but not measured"] })
          failures++
        }
      if (!screen.grid && (reference.structure || screen.structure)) {
        const row = reference.structure
          ? await structureRow(page, name, theme, screen, reference)
          : {
              screen: name,
              theme,
              key: "structure",
              structure: true,
              pass: false,
              notes: ["no structure in the reference: run capture-mockups.mjs"],
            }
        rows.push(row)
        if (!row.pass) failures++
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
 * A box measured from the page area (`main`), on the artboard and in the app: four quantities each, whose difference is the
 * box's delta. `left` (the default): x from `main`'s left edge. `center`: the centre's offset from `main`'s centre. `fill`: the
 * left inset in x and the right inset in width. `window`: as it is (a box anchored to the window, like an aside on the right).
 * `after`: x from `main`'s right edge (a box in a panel beside `main`). `rest`: a panel from `main`'s right edge to the window's,
 * by its left inset from `main` and its right edge. `{ col, of }`: column `col` of `of` equal columns that span `main`, which
 * each take their share of `main`'s change in width (taken off the app's side). `main`: y and height only.
 */
function fromMain(key, mock, app, mockMain, appMain, page) {
  const mode = key === "main" ? "main" : (page[key] ?? "left")
  const share = typeof mode === "object" ? (appMain.w - mockMain.w) / mode.of : 0
  const of = (box, main, isApp) => {
    const fromRight = box.x - (main.x + main.w)
    const own = isApp ? share : 0
    const xw =
      mode === "main"
        ? { x: 0, w: 0 }
        : typeof mode === "object"
          ? { x: box.x - main.x - mode.col * own, w: box.w - own }
          : mode === "window"
            ? { x: box.x, w: box.w }
            : mode === "after"
              ? { x: fromRight, w: box.w }
              : mode === "rest"
                ? { x: fromRight, w: box.x + box.w }
                : mode === "center"
                  ? { x: box.x + box.w / 2 - (main.x + main.w / 2), w: box.w }
                  : mode === "fill"
                    ? { x: box.x - main.x, w: main.x + main.w - (box.x + box.w) }
                    : { x: box.x - main.x, w: box.w }
    return { x: xw.x, y: box.y, w: xw.w, h: box.h }
  }
  return { mock: of(mock, mockMain, false), app: of(app, appMain, true) }
}

/**
 * A box's quantities (`q.mock`, `q.app`) against the tolerance, or, for the dimensions `listed` in the screen's `kit`, against
 * what the kit gives; such a dimension must still differ from its artboard (the list goes when the artboards are redrawn).
 *
 * A listed dimension is one of:
 * - an expression in the kit's tokens, resolved in the app's Quiet root. `100%` is `width` (what the box is placed in),
 *   `artboard` the artboard's own value in px, `artboard-value` the same without the unit (for a size that scales:
 *   `calc(artboard-value / 11.5 * var(--qk-text-mono))`). `x(key)`, `y(key)`, `w(key)`, `h(key)` and `right(key)` are another
 *   box of the app in px, `bottom(key)` the distance from this box's top to that box's bottom (a section that ends with its
 *   last row: `bottom(agentTable)`).
 * - `{ min, max }`: a range of two such expressions (either may be left out), for a size that the kit gives only within a
 *   bound (a table whose rows grow by a mono run's baseline).
 * - `{ like: "<html>" }`: the size of that markup rendered with the kit's classes in the app's Quiet root (a kit Segmented
 *   with the screen's labels).
 * There is no "not compared": every listed dimension is held to something.
 */
async function judge(page, q, listed, width, ctx) {
  const delta = {}
  const notes = []
  let pass = true
  const resolve = async (expression, dim) => {
    let text = expression.replaceAll("artboard-value", `${q.mock[dim]}`).replaceAll("artboard", `${q.mock[dim]}px`)
    let missing
    text = text.replace(/\b(x|y|w|h|right|bottom)\(([A-Za-z0-9]+)\)/g, (_, fn, key) => {
      const box = ctx.boxes[key]
      const own = ctx.boxes[ctx.key]
      if (!box || !own) {
        missing = key
        return "0px"
      }
      const value = { x: box.x, y: box.y, w: box.w, h: box.h, right: box.x + box.w, bottom: box.y + box.h - own.y }[fn]
      return `${value}px`
    })
    if (missing) return { text, error: `no box ${missing}` }
    const value = await page.evaluate(readLength, [text, width])
    return value === null || Number.isNaN(value) ? { text, error: "does not resolve" } : { text, value }
  }
  for (const dim of ["x", "y", "w", "h"]) {
    const plain = q.app[dim] - q.mock[dim]
    if (!(dim in listed)) {
      delta[dim] = plain
      if (Math.abs(plain) > TOLERANCE) pass = false
      continue
    }
    if (Math.abs(plain) <= TOLERANCE) notes.push(`${dim} matches the artboard now: take it out of the kit list`)
    const want = listed[dim]
    const app = q.app[dim]
    if (typeof want === "string") {
      const r = await resolve(want, dim)
      if (r.error) {
        notes.push(`${dim}: ${want} ${r.error}`)
        delta[dim] = 0
        continue
      }
      delta[dim] = app - r.value
      if (Math.abs(delta[dim]) > TOLERANCE)
        notes.push(`${dim} ${fmtLength(app)} is not the kit's ${want} (${fmtLength(r.value)})`)
      continue
    }
    if (want && typeof want === "object" && typeof want.like === "string") {
      const value = await page.evaluate(readProbe, [want.like, width, dim])
      if (value === null) {
        notes.push(`${dim}: the probe did not render`)
        delta[dim] = 0
        continue
      }
      delta[dim] = app - value
      if (Math.abs(delta[dim]) > TOLERANCE)
        notes.push(`${dim} ${fmtLength(app)} is not the kit's ${want.like} (${fmtLength(value)})`)
      continue
    }
    if (want && typeof want === "object" && (want.min !== undefined || want.max !== undefined)) {
      delta[dim] = 0
      for (const bound of ["min", "max"]) {
        if (want[bound] === undefined) continue
        const r = await resolve(want[bound], dim)
        if (r.error) {
          notes.push(`${dim} ${bound}: ${want[bound]} ${r.error}`)
          continue
        }
        const out = bound === "min" ? r.value - app : app - r.value
        if (out > 0) delta[dim] = Math.max(delta[dim], out)
        if (out > TOLERANCE)
          notes.push(`${dim} ${fmtLength(app)} is outside the kit's ${bound} ${want[bound]} (${fmtLength(r.value)})`)
      }
      continue
    }
    notes.push(`${dim}: give it the kit's value, a { min, max } range or a { like } probe`)
    delta[dim] = 0
  }
  for (const dim of Object.keys(listed)) if (!["x", "y", "w", "h", "reason"].includes(dim)) notes.push(`unknown ${dim}`)
  if (Object.keys(listed).length && !listed.reason) notes.push("no reason")
  const max = Math.max(...Object.values(delta).map(Math.abs))
  return { delta, max, pass: pass && notes.length === 0, notes }
}

function fmtLength(n) {
  return (Math.round(n * 10) / 10).toString()
}

/**
 * What the page is made of (structure.mjs), per root (`screen.structure`, `main` by default), against the artboard's, after the
 * text changes `screen.kitText` names; each change must still be on the artboard.
 */
async function structureRow(page, name, theme, screen, reference) {
  const roots = structureRoots(screen)
  const app = {}
  for (const [root, [, key]] of Object.entries(roots))
    app[root] = await page.evaluate(readStructure, `[data-quiet="${key}"]`)
  const notes = []
  // A change names a whole `field` ("<root>.<field>", e.g. a list of actions) or replaces a run of the artboard's words or values.
  const base = structuredClone(reference.structure)
  for (const change of screen.kitText ?? []) {
    if (!change.reason) notes.push(`no reason for ${JSON.stringify(change.mock).slice(0, 80)}`)
    if (!change.field) continue
    const [root, field] = change.field.split(".")
    if (JSON.stringify(base[root]?.[field]) !== JSON.stringify(change.mock))
      notes.push(`not on the artboard any more: ${change.field} ${JSON.stringify(change.mock).slice(0, 200)}`)
    else base[root][field] = change.app
  }
  let mockText = JSON.stringify(base)
  for (const change of screen.kitText ?? []) {
    if (change.field) continue
    const [from, to] =
      typeof change.mock === "string"
        ? [JSON.stringify(change.mock).slice(1, -1), JSON.stringify(change.app).slice(1, -1)]
        : [JSON.stringify(change.mock), JSON.stringify(change.app)]
    if (!mockText.includes(from)) notes.push(`not on the artboard any more: ${from}`)
    mockText = mockText.replace(from, to)
  }
  const want = JSON.parse(mockText)
  for (const root of Object.keys(roots)) {
    if (!want[root]) {
      notes.push(`${root}: not in the reference, run capture-mockups.mjs`)
      continue
    }
    for (const field of Object.keys(want[root])) {
      const a = JSON.stringify(want[root][field])
      const b = JSON.stringify(app[root]?.[field])
      if (a !== b) notes.push(`${root} ${field}: artboard ${a.slice(0, 300)} / app ${String(b).slice(0, 300)}`)
    }
  }
  return { screen: name, theme, key: "structure", structure: true, pass: notes.length === 0, notes }
}

/**
 * The rows of a screen measured against the kit's grid (`screen.grid`, see the top of this file). Each box gives four
 * quantities on both sides: `x` its left inset in the column (or, for a box the artboard puts on the right, its right inset),
 * `y` the gap above it (a block's: to the block before it, or to `main`'s top; a box's in a block: to the thing above it),
 * `w` and `h`. A box that spans the column on the artboard gives its right inset as `w`.
 */
async function gridRows(page, name, theme, screen, reference, boxes, measure) {
  const { grid } = screen
  const kit = screen.kit ?? {}
  const out = []
  const mockBoxes = reference.boxes
  const extra = {}
  for (const block of grid.blocks)
    if (Array.isArray(block) && !boxes[block[1]]) extra[block[1]] = await measure(block[1])
  const app = { ...boxes, ...extra }
  const column = (side) => {
    const [left, right] = grid.column.map((key) => side[key])
    return left && right ? { left: left.x, right: right.x + right.w, w: right.x + right.w - left.x } : undefined
  }
  const mockCol = column(mockBoxes)
  const appCol = column(app)
  const appMain = app.main
  const mockMain = mockBoxes.main

  const blockOf = Object.fromEntries(
    grid.blocks.map((b, i) => [Array.isArray(b) ? b[0] : b, { index: i, after: Array.isArray(b) ? b[1] : undefined }]),
  )
  const blockY = (side, main, key) => {
    const { index, after } = blockOf[key]
    const prevKey = after ?? (index > 0 ? [grid.blocks[index - 1]].flat()[0] : undefined)
    const prev = prevKey ? side[prevKey] : undefined
    return side[key].y - (prev ? prev.y + prev.h : main.y)
  }
  const appAbove = {}
  for (const [key, block] of Object.entries(grid.in))
    appAbove[key] = await page.evaluate(readAbove, [`[data-quiet="${key}"]`, `[data-quiet="${block}"]`])

  // A box in a block is placed in that block; a block, in the column. `center` (screen.page) is placed by its centre.
  const frameOf = (side, col, key) => {
    const block = grid.in[key] && side[grid.in[key]]
    return block ? { left: block.x, right: block.x + block.w } : col
  }
  const quantities = (key, mock) => {
    const mockFrame = frameOf(mockBoxes, mockCol, key)
    const centred = (screen.page ?? {})[key] === "center"
    const spans = !centred && Math.abs(mock.x - mockFrame.left) < 2 && Math.abs(mock.x + mock.w - mockFrame.right) < 2
    const right = !centred && !spans && mockFrame.right - (mock.x + mock.w) < mock.x - mockFrame.left
    const of = (box, frame, main, side, above) => ({
      x: centred
        ? box.x + box.w / 2 - (frame.left + frame.right) / 2
        : right
          ? frame.right - (box.x + box.w)
          : box.x - frame.left,
      y: key in blockOf ? blockY(side, main, key) : above,
      w: spans ? frame.right - (box.x + box.w) : box.w,
      h: box.h,
    })
    return {
      mock: of(mock, mockFrame, mockMain, mockBoxes, reference.above?.[key]),
      app: app[key] ? of(app[key], frameOf(app, appCol, key), appMain, app, appAbove[key]) : undefined,
      how: centred ? "center" : spans ? "spans" : right ? "right" : "left",
      width: (({ left, right: r }) => r - left)(frameOf(app, appCol, key)),
    }
  }

  // The column itself: its left inset in `main` and its width.
  const columnRow = {
    mock: { x: mockCol.left - mockMain.x, y: 0, w: mockCol.w, h: 0 },
    app: { x: appCol.left - appMain.x, y: 0, w: appCol.w, h: 0 },
    width: appMain.w,
  }
  const entries = [["column", columnRow, "column"]]
  for (const key of Object.keys(screen.boxes)) {
    if (key === "main") continue
    const mock = mockBoxes[key]
    if (!mock) continue
    if ((screen.page ?? {})[key] === "window") {
      const a = app[key]
      entries.push([key, { mock, app: a }, "window"])
      continue
    }
    const q = quantities(key, mock)
    entries.push([key, q, q.how])
  }

  for (const [key, q] of entries) {
    if (!q.app) {
      out.push({ screen: name, theme, key, missing: true, pass: false })
      continue
    }
    const listed = kit[key] ?? {}
    const judged = await judge(page, q, listed, q.width ?? appCol.w, { key, boxes: app })
    out.push({
      screen: name,
      theme,
      key,
      mock: q.mock,
      app: q.app,
      ...judged,
      kit: Object.keys(listed).length ? listed.reason : undefined,
    })
  }
  for (const key of Object.keys(kit))
    if (!entries.some(([k]) => k === key))
      out.push({ screen: name, theme, key, missing: true, pass: false, notes: ["listed in kit but not measured"] })
  out.push(await structureRow(page, name, theme, screen, reference))
  return out
}

const fmt = (n) => (Math.round(n * 10) / 10).toString()
const lines = [
  "| screen | theme | box | mockup x,y,w,h | app x,y,w,h | max delta | |",
  "| --- | --- | --- | --- | --- | --- | --- |",
  ...rows.map((r) =>
    r.missing
      ? `| ${r.screen} | ${r.theme} | ${r.key} | | missing | | FAIL |`
      : r.structure
        ? `| ${r.screen} | ${r.theme} | structure | | ${r.notes.join("; ")} | | ${r.pass ? "ok" : "FAIL"} |`
        : `| ${r.screen} | ${r.theme} | ${r.key} | ${[r.mock.x, r.mock.y, r.mock.w, r.mock.h].map(fmt).join(", ")} | ${[r.app.x, r.app.y, r.app.w, r.app.h].map(fmt).join(", ")} | ${fmt(r.max)} | ${r.pass ? "ok" : "FAIL"}${r.kit ? ` (kit: ${r.kit})` : ""}${r.notes?.length ? ` ${r.notes.join("; ")}` : ""} |`,
  ),
]
writeFileSync(join(here, "out", "deltas.md"), lines.join("\n") + "\n")
writeFileSync(join(here, "out", "deltas.json"), JSON.stringify(rows, null, 2) + "\n")
console.log(
  rows
    .filter((r) => !r.pass)
    .map((r) =>
      r.missing
        ? `${r.screen}/${r.theme} ${r.key}: missing${r.notes ? ` (${r.notes.join("; ")})` : ""}`
        : r.structure
          ? `${r.screen}/${r.theme} structure: ${r.notes.join("\n  ")}`
          : `${r.screen}/${r.theme} ${r.key}: max ${fmt(r.max)} (dx ${fmt(r.delta.x)}, dy ${fmt(r.delta.y)}, dw ${fmt(r.delta.w)}, dh ${fmt(r.delta.h)})${r.notes?.length ? ` ${r.notes.join("; ")}` : ""}`,
    )
    .join("\n"),
)
console.log(failures ? `${failures} boxes outside ${TOLERANCE}px` : "all boxes within tolerance")
process.exitCode = failures ? 1 : 0
