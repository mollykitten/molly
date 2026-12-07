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
// (`gridDeltas`): a box's x from the column's left edge (or its right inset, for a box on the right), its y as the gap to the
// thing above it in its block, its width and height as they are. What the kit or a later decision changed is listed per key in
// `screen.kit`, with the reason and the value the kit's tokens give; such a key is held to that value, and fails if it already
// matches its artboard (the list goes when the artboards are redrawn). What the page is made of (structure.mjs) must match the
// artboard exactly, after the text changes `screen.kitText` names.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"
import { screens, themes } from "./boxes.mjs"
import { renderComparison } from "./images.mjs"
import { prepare } from "./prepare.mjs"
import { readAbove, readLength, readStructure } from "./structure.mjs"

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
      for (const [key, mock] of Object.entries(screen.grid ? {} : reference.boxes)) {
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

/**
 * The rows of a screen measured against the kit's grid (`screen.grid`, see the top of this file). Each box gives four
 * quantities on both sides: `x` its left inset in the column (or, for a box the artboard puts on the right, its right inset),
 * `y` the gap above it (a block's: to the block before it, or to `main`'s top; a box's in a block: to the thing above it),
 * `w` and `h`. A box that spans the column on the artboard gives its right inset as `w`.
 */
async function gridRows(page, name, theme, screen, reference, boxes, measure) {
  const { grid } = screen
  const fmt = (n) => (Math.round(n * 10) / 10).toString()
  const kit = screen.kit ?? {}
  const out = []
  const mockBoxes = reference.boxes
  const extra = {}
  for (const block of grid.blocks) if (Array.isArray(block) && !boxes[block[1]]) extra[block[1]] = await measure(block[1])
  const app = { ...boxes, ...extra }
  const column = (side) => {
    const [left, right] = grid.column.map((key) => side[key])
    return left && right ? { left: left.x, right: right.x + right.w, w: right.x + right.w - left.x } : undefined
  }
  const mockCol = column(mockBoxes)
  const appCol = column(app)
  const appMain = app.main
  const mockMain = mockBoxes.main

  const blockOf = Object.fromEntries(grid.blocks.map((b, i) => [Array.isArray(b) ? b[0] : b, { index: i, after: Array.isArray(b) ? b[1] : undefined }]))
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

  for (const [key, q, how] of entries) {
    if (!q.app) {
      out.push({ screen: name, theme, key, missing: true, pass: false })
      continue
    }
    const listed = kit[key] ?? {}
    const delta = {}
    const notes = []
    let pass = true
    for (const dim of ["x", "y", "w", "h"]) {
      const plain = q.app[dim] - q.mock[dim]
      if (!(dim in listed)) {
        delta[dim] = plain
        if (Math.abs(plain) > TOLERANCE) pass = false
        continue
      }
      // Listed: held to the kit's value, and the entry must still be needed (the artboard does not draw it yet).
      // `100%` in an expression is the width of what the box is placed in (its block, the column, or for the column `main`);
      // `artboard` is the artboard's own value, for a change that only replaces part of it (a row's padding). `null`: a
      // height made of the kit's parts, each of which is measured on its own; only the check below applies.
      const expression = typeof listed[dim] === "string" ? listed[dim].replaceAll("artboard", `${q.mock[dim]}px`) : listed[dim]
      const width = q.width ?? appCol.w
      const expected = expression === null ? undefined : await page.evaluate(readLength, [expression, width])
      delta[dim] = expected === undefined ? 0 : q.app[dim] - expected
      if (expected !== undefined && Math.abs(delta[dim]) > TOLERANCE) {
        pass = false
        notes.push(`${dim} ${fmt(q.app[dim])} is not the kit's ${expression} (${fmt(expected)})`)
      }
      if (Math.abs(plain) <= TOLERANCE) {
        pass = false
        notes.push(`${dim} matches the artboard now: take it out of the kit list`)
      }
    }
    for (const dim of Object.keys(listed)) if (!["x", "y", "w", "h", "reason"].includes(dim)) notes.push(`unknown ${dim}`)
    const max = Math.max(...Object.values(delta).map(Math.abs))
    out.push({ screen: name, theme, key, mock: q.mock, app: q.app, delta, max, pass: pass && notes.length === 0, kit: Object.keys(listed).length ? listed.reason : undefined, notes })
  }
  for (const key of Object.keys(kit)) if (!entries.some(([k]) => k === key)) out.push({ screen: name, theme, key, missing: true, pass: false, notes: ["listed in kit but not measured"] })

  // What the page is made of.
  const appStructure = await page.evaluate(readStructure, '[data-quiet="main"]')
  let mockText = JSON.stringify(reference.structure)
  const notes = []
  for (const change of screen.kitText ?? []) {
    const from = JSON.stringify(change.mock).slice(1, -1)
    const to = JSON.stringify(change.app).slice(1, -1)
    if (typeof change.mock !== "string") {
      const a = JSON.stringify(change.mock)
      if (!mockText.includes(a)) notes.push(`not on the artboard any more: ${a}`)
      mockText = mockText.replace(a, JSON.stringify(change.app))
      continue
    }
    if (!mockText.includes(from)) notes.push(`not on the artboard any more: ${from}`)
    mockText = mockText.replace(from, to)
  }
  const want = JSON.parse(mockText)
  for (const field of Object.keys(want)) {
    const a = JSON.stringify(want[field])
    const b = JSON.stringify(appStructure?.[field])
    if (a !== b) notes.push(`${field}: artboard ${a.slice(0, 300)} / app ${String(b).slice(0, 300)}`)
  }
  out.push({ screen: name, theme, key: "structure", structure: true, pass: notes.length === 0, notes })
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
