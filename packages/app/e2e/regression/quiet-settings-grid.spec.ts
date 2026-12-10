import { expect, test, type Page } from "@playwright/test"
import { provider } from "../utils/app"
import { fakeExtensions } from "../utils/extensions"
import { mockWorkspace } from "../utils/workspace"

// The grid of Settings: every page is a kit column, so they all start at the same left edge, are the same width, keep the
// same rhythm between blocks, end their controls at the same right edge and use the same title and text size, in both themes.
// The pages whose data comes from the server (Safety, Bench, Models, Projects) are measured on the real app by
// `quiet-fidelity/real-settings-grid.mjs`; these are the ones the mock workspace answers for.

const PAGES = ["Appearance", "Providers", "Extensions", "Shortcuts", "About"] as const

// A page that is a reading column (`SettingsPage width="prose"`) is narrower on purpose; it still starts at the same edge.
const PROSE = { About: 640 } as const satisfies Partial<Record<(typeof PAGES)[number], number>>

const TOLERANCE = 1

const GAP = 36

const ROW_PADDING = "11px"

type Found = {
  left: number
  width: number
  right: number
  top: number
  blocks: number
  lefts: number[]
  gaps: number[]
  controlRights: number[]
  tableRights: number[]
  rowPads: string[]
  titleSize: string | undefined
  bodySize: string
  legacy: number
}

const measure = (page: Page): Promise<Found | undefined> =>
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
      tableRights: [...column.querySelectorAll(".qk-table[data-fill]")].map((el) => el.getBoundingClientRect().right),
      rowPads: [...new Set([...column.querySelectorAll(".qk-row")].map((el) => getComputedStyle(el).paddingTop))],
      titleSize: title ? getComputedStyle(title).fontSize : undefined,
      bodySize: style.fontSize,
      legacy: [...column.querySelectorAll('[class*="qs-"]')].length,
    }
  })

const near = (a: number, b: number) => Math.abs(a - b) <= TOLERANCE

for (const scheme of ["light", "dark"] as const) {
  test(`Settings pages share one grid (${scheme})`, async ({ page }) => {
    await page.addInitScript((scheme) => {
      localStorage.setItem("opencode-theme-id", "quiet")
      localStorage.setItem("opencode-color-scheme", scheme)
    }, scheme)
    await page.setViewportSize({ width: 1440, height: 900 })

    const fake = fakeExtensions()

    try {
      await mockWorkspace(page, { name: "QuietGrid", sessions: [], provider: provider(), onRpc: fake.rpc })
      await page.goto("/")
      await page.locator('[data-quiet="navSettings"]').click()

      const found: Record<string, Found> = {}

      for (const name of PAGES) {
        await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name, exact: true }).click()
        await expect(page.locator('[data-quiet="navActive"]')).toHaveText(name)
        await expect(page.locator(".q-main .qk-page:not([data-embedded]) .qk-section, .q-main .qk-page:not([data-embedded]) .qk-row").first()).toBeVisible()

        const measured = await measure(page)

        expect(measured, `${name} is a kit column`).toBeDefined()
        found[name] = measured!
      }

      const first = found[PAGES[0]]

      for (const name of PAGES) {
        const one = found[name]

        expect(one.blocks, `${name}: has blocks`).toBeGreaterThan(0)
        expect(one.lefts.every((x) => near(x, one.left)), `${name}: every block starts at the column's left edge ${one.left}`).toBe(true)
        expect(one.gaps.every((gap) => near(gap, GAP)), `${name}: blocks are ${GAP}px apart (${one.gaps.join(", ")})`).toBe(true)
        expect(one.controlRights.every((x) => near(x, one.right)), `${name}: every row's control ends at ${one.right}`).toBe(true)
        expect(one.tableRights.every((x) => near(x, one.right)), `${name}: a filled table spans the column`).toBe(true)
        expect(one.rowPads.every((pad) => pad === ROW_PADDING), `${name}: one row padding (${one.rowPads.join(", ")})`).toBe(true)
        expect(one.legacy, `${name}: no qs- class`).toBe(0)

        // SAFETY: `name` is one of PAGES; the lookup misses for a page that is not a reading column.
        const width = PROSE[name as keyof typeof PROSE] ?? first.width

        expect(near(one.left, first.left) && near(one.width, width), `${name}: column ${one.width} at ${one.left}, expected ${width} at ${first.left}`).toBe(true)
        expect(near(one.top, first.top), `${name}: starts ${one.top} under the top, like ${first.top}`).toBe(true)
        expect(one.titleSize === first.titleSize && one.bodySize === first.bodySize, `${name}: one title and text size`).toBe(true)
      }
    } finally {
      await fake.close?.()
    }
  })
}
