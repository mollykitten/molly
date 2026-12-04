import type { Locator, Page } from "@playwright/test"
import { expect, sourceURL, test } from "../../lab/playwright/test"

const fixture = sourceURL(new URL("../../gui-plugins/src/review/quiet/changes.fixture.tsx", import.meta.url))

declare global {
  interface Window {
    __quiet: { events: string[]; bodies: Set<string> }
  }
}

async function mountChanges(page: Page, mount: (id: string) => Promise<Locator>, input: { files: number }) {
  // Any page loads the app styles; the fixture mounts the view beside it.
  await mount("ui-line-comment--editor")
  await page.evaluate(
    async (args) => {
      const { mountChanges } = await import(args.fixture)
      mountChanges({ files: args.files })
    },
    { fixture, files: input.files },
  )

  return page.getByTestId("changes-fixture")
}

const events = (page: Page) => page.evaluate(() => window.__quiet.events)

test("draws a file's diff only when its card comes near the visible part of the stack", async ({ page, mount }) => {
  const root = await mountChanges(page, mount, { files: 40 })
  const cards = root.locator('[data-quiet="changesCard"]')
  await expect(cards).toHaveCount(40)

  // Only the first screens' worth of cards asked for their diff; the last one has not.
  await expect(root.getByTestId("body-src/file-02.ts")).toBeVisible()
  const early = await page.evaluate(() => window.__quiet.bodies.size)
  expect(early).toBeLessThan(20)
  await expect(root.getByTestId("body-src/file-40.ts")).toHaveCount(0)

  await root.locator('[data-quiet="changesStack"]').evaluate((element) => element.scrollTo({ top: element.scrollHeight }))
  await expect(root.getByTestId("body-src/file-40.ts")).toBeVisible()
})

test("a diff past the line limit starts folded and draws only when opened", async ({ page, mount }) => {
  const root = await mountChanges(page, mount, { files: 3 })
  // The first file has 3,000 added lines.
  const first = root.locator('[data-quiet="changesCard"]').first()
  await expect(first).toHaveAttribute("data-folded", "")
  await expect(first).toContainText("Large diff")
  await expect(first.getByTestId("body-src/file-01.ts")).toHaveCount(0)

  await first.getByRole("button", { name: "Show diff", exact: true }).click()
  await expect(first.getByTestId("body-src/file-01.ts")).toBeVisible()

  await first.getByRole("button", { name: "Hide diff", exact: true }).click()
  await expect(first).toHaveAttribute("data-folded", "")
})

test("a card's header stays at the top of the stack while its diff scrolls under it", async ({ page, mount }) => {
  const root = await mountChanges(page, mount, { files: 6 })
  const stack = root.locator('[data-quiet="changesStack"]')
  const second = root.locator('[data-quiet="changesCard"]').nth(1)
  const head = second.locator('[data-quiet="changesCardHead"]')

  // Scroll until the second card's diff is half under the top edge.
  await stack.evaluate((element, card) => {
    const target = element.querySelectorAll<HTMLElement>('[data-quiet="changesCard"]')[card]!

    const delta = target.getBoundingClientRect().top - element.getBoundingClientRect().top

    element.scrollTo({ top: element.scrollTop + delta + 120 })
  }, 1)

  const [top, edge] = await Promise.all([
    head.evaluate((element) => element.getBoundingClientRect().top),
    stack.evaluate((element) => element.getBoundingClientRect().top),
  ])

  expect(Math.abs(top - edge)).toBeLessThan(2)
})

test("choosing a file in the list scrolls to its card and marks it", async ({ page, mount }) => {
  const root = await mountChanges(page, mount, { files: 12 })
  const list = root.locator('[data-quiet="changesFiles"]')
  const stack = root.locator('[data-quiet="changesStack"]')

  await list.getByRole("button", { name: /file-09\.ts/ }).click()

  expect(await events(page)).toContain("select:src/file-09.ts")
  await expect(list.getByRole("button", { name: /file-09\.ts/ })).toHaveAttribute("aria-current", "true")

  const [top, edge] = await Promise.all([
    root.locator('[data-path="src/file-09.ts"][data-quiet="changesCard"]').evaluate((element) => element.getBoundingClientRect().top),
    stack.evaluate((element) => element.getBoundingClientRect().top),
  ])

  expect(Math.abs(top - edge)).toBeLessThan(4)
})

test("the scope and layout toggles report what the reader chose", async ({ page, mount }) => {
  const root = await mountChanges(page, mount, { files: 2 })

  await root.getByRole("button", { name: "quiet.scope.turn", exact: true }).click()
  await root.getByRole("button", { name: "Split", exact: true }).click()

  expect(await events(page)).toEqual(["scope:turn", "layout:split"])
  await expect(root.getByRole("button", { name: "quiet.scope.turn", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect(root.getByRole("button", { name: "Split", exact: true })).toHaveAttribute("aria-pressed", "true")
})

test("reverting asks first and answers to Escape and Cancel", async ({ page, mount }) => {
  const root = await mountChanges(page, mount, { files: 3 })
  const card = root.locator('[data-quiet="changesCard"]').nth(1)

  await card.getByRole("button", { name: "Revert file", exact: true }).click()
  const confirm = card.locator('[data-quiet="changesConfirm"]')
  await expect(confirm).toContainText("Put src/file-02.ts back?")
  await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused()
  expect(await events(page)).toEqual([])

  await page.keyboard.press("Escape")
  await expect(confirm).toHaveCount(0)

  await card.getByRole("button", { name: "Revert file", exact: true }).click()
  await confirm.getByRole("button", { name: "Revert", exact: true }).click()
  await expect.poll(() => events(page)).toEqual(["revert:src/file-02.ts"])
  await expect(confirm).toHaveCount(0)
})

test("lists the changes of a file and reverts one of them after asking", async ({ page, mount }) => {
  const root = await mountChanges(page, mount, { files: 3 })
  const card = root.locator('[data-quiet="changesCard"]').nth(2)

  await card.getByRole("button", { name: "2 changes", exact: true }).click()
  const rows = card.locator('[data-quiet="changesBlockList"] li')
  await expect(rows).toHaveCount(2)

  await rows.nth(1).getByRole("button", { name: "Revert change", exact: true }).click()
  await expect(rows.nth(1)).toContainText("Put these lines back?")
  expect(await events(page)).toEqual([])

  await rows.nth(1).getByRole("button", { name: "Revert", exact: true }).click()
  await expect.poll(() => events(page)).toEqual(["block:src/file-03.ts:1"])
})
