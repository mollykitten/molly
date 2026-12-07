// The grid of Settings on the REAL app (Electron over CDP), every page, both themes: one left edge, one column width, one
// rhythm between the blocks, one right edge for the controls, one title size, one row padding. Every page is built from the
// kit (`packages/quiet-kit/`), so these must agree within 1px; a page that draws its own spacing shows up here.
//
//   CDP=http://127.0.0.1:19333 node quiet-fidelity/real-settings-grid.mjs     (start the app as README.md says)
//   OUT=<dir>  also writes a picture of every page in every theme.
//
// Pages whose data comes from the server (Safety, Bench, Models, Extensions, Providers, Environments) are measured as the
// server answers; a page that shows only its loading or error line has no blocks to measure and fails the check on purpose.
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "@playwright/test"

const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19333")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

const out = process.env.OUT
if (out) mkdirSync(out, { recursive: true })

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const PAGES = ["Appearance", "Models", "Usage", "Environments", "Providers", "Extensions", "Shortcuts", "Safety", "Bench", "About"]
const TOLERANCE = 1

const reload = async (scheme) => {
  await page.evaluate((scheme) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", scheme)
  }, scheme)
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
  await page.waitForTimeout(6000)

  // A fresh MOLLY_HOME opens the first-run setup over the app; this check is about Settings.
  if (await page.locator('[data-quiet="onboarding"]').count()) {
    await page.locator('[data-quiet="onboardingSkipAll"]').click()
    await page.waitForTimeout(800)
  }

  await page.keyboard.press("Meta+,")
  await page.waitForTimeout(2000)
}

const measure = () =>
  page.evaluate(() => {
    const column = document.querySelector(".q-main .qk-page:not([data-embedded])")

    if (!column) return undefined

    const style = getComputedStyle(column)
    const box = column.getBoundingClientRect()
    const left = box.left + parseFloat(style.paddingLeft)
    const width = box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    const kids = [...column.children].filter((el) => el.getBoundingClientRect().height > 0)
    const rects = kids.map((el) => el.getBoundingClientRect())
    const title = column.querySelector(".qk-page-title")
    const mainTop = document.querySelector(".q-main")?.getBoundingClientRect().top ?? 0

    return {
      left,
      width,
      right: left + width,
      top: box.top - mainTop,
      blocks: kids.length,
      lefts: rects.map((rect) => rect.left),
      gaps: rects.slice(1).map((rect, index) => rect.top - rects[index].bottom),
      controlRights: [...column.querySelectorAll(".qk-row > .qk-row-control")].map((el) => el.getBoundingClientRect().right),
      // A table wider than the column scrolls inside its wrapper (`qk-table-wrap`): the wrapper ends at the column's right edge
      // and the table is at least as wide as it.
      tableWraps: [...column.querySelectorAll(".qk-table[data-fill]")].map((el) => (el.closest(".qk-table-wrap") ?? el).getBoundingClientRect().right),
      tableGaps: [...column.querySelectorAll(".qk-table[data-fill]")].map((el) => {
        const wrap = (el.closest(".qk-table-wrap") ?? el).getBoundingClientRect()
        const table = el.getBoundingClientRect()

        return { left: table.left - wrap.left, short: wrap.right - table.right }
      }),
      rowPads: [...new Set([...column.querySelectorAll(".qk-row")].map((el) => getComputedStyle(el).paddingTop))],
      titleSize: title ? getComputedStyle(title).fontSize : undefined,
      bodySize: style.fontSize,
      legacy: [...column.querySelectorAll('[class*="qs-"]')].length,
    }
  })

const results = {}

for (const scheme of ["light", "dark"]) {
  await reload(scheme)
  console.log(`-- real app, Settings grid, ${scheme}`)

  for (const name of PAGES) {
    await page.locator("[data-quiet=settingsNav] a", { hasText: new RegExp(`^${name}$`) }).click()
    await page.waitForTimeout(3500)
    if (out) await page.screenshot({ path: join(out, `${name.toLowerCase()}.${scheme}.png`) })

    const found = await measure()

    expect(!!found && found.blocks > 0, `${scheme} ${name}: the page is a kit column with blocks`)
    if (!found) continue

    results[`${scheme}/${name}`] = found
    const near = (a, b) => Math.abs(a - b) <= TOLERANCE

    expect(found.lefts.every((x) => near(x, found.left)), `${scheme} ${name}: every block starts at the column's left edge (${found.left.toFixed(1)})`)
    expect(found.gaps.every((gap) => near(gap, 36)), `${scheme} ${name}: the blocks are 36px apart (${found.gaps.map((gap) => gap.toFixed(1)).join(", ")})`)
    expect(found.controlRights.every((x) => near(x, found.right)), `${scheme} ${name}: every row's control ends at the column's right edge (${found.right.toFixed(1)})`)
    expect(found.tableWraps.every((x) => near(x, found.right)), `${scheme} ${name}: a table's wrapper ends at the column's right edge`)
    expect(found.tableGaps.every((gap) => near(gap.left, 0) && gap.short <= TOLERANCE), `${scheme} ${name}: a table starts at the left edge and fills its wrapper`)
    expect(found.rowPads.every((pad) => pad === "11px"), `${scheme} ${name}: one row padding (${found.rowPads.join(", ")})`)
    expect(found.legacy === 0, `${scheme} ${name}: no qs- class left in the column (${found.legacy})`)
  }

  // The same page frame everywhere: compare every page with the first one measured.
  const mine = PAGES.map((name) => results[`${scheme}/${name}`]).filter(Boolean)
  const first = mine[0]

  if (first) {
    for (const [index, found] of mine.entries()) {
      const name = PAGES[index]
      // About is the reading column (`SettingsPage width="prose"`): narrower on purpose, from the same left edge.
      const width = name === "About" ? 640 : first.width

      expect(near(found.left, first.left) && near(found.width, width), `${scheme} ${name}: the column is ${width.toFixed(0)}px wide at x ${first.left.toFixed(0)} like the first page (${found.width.toFixed(0)} at ${found.left.toFixed(0)})`)
      expect(near(found.top, first.top), `${scheme} ${name}: the page starts ${first.top.toFixed(0)}px under the top of the content (${found.top.toFixed(0)})`)
      expect(found.titleSize === first.titleSize && found.bodySize === first.bodySize, `${scheme} ${name}: one title size and one text size (${found.titleSize}, ${found.bodySize})`)
    }
  }
}

function near(a, b) {
  return Math.abs(a - b) <= TOLERANCE
}

await browser.close()

if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log("\nall ok")
