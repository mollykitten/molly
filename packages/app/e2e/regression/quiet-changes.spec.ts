import { expect, test, type Page } from "@playwright/test"
import { openChanges } from "../utils/changes"

// The Changes tab of the side panel in molly's Quiet shell: the Inspector's "Full diff" opens it, and it reviews what the
// agent changed (files, unified and split diff, scope toggle, reverting a file or one change).

test.use({ viewport: { width: 1440, height: 900 } })

const changes = (page: Page) => page.locator('[data-quiet="changes"]')

async function openTab(page: Page) {
  // The Inspector offers it as a link or, on the kit, as a plain link-looking button.
  await page.getByRole("link", { name: "Full diff" }).or(page.getByRole("button", { name: "Full diff" })).click()
  await expect(changes(page)).toBeVisible()
}

test("Full diff opens the Changes tab with the files the agent changed", async ({ page }) => {
  await openChanges(page)
  await openTab(page)

  await expect(page.getByRole("tab", { name: /^Changes/ })).toHaveAttribute("aria-selected", "true")
  const files = changes(page).locator('[data-quiet="changesFiles"] button')
  await expect(files).toHaveCount(2)
  await expect(files.first()).toContainText("README.md")
  await expect(files.nth(1)).toContainText("server.ts")
  await expect(changes(page).locator('[data-quiet="changesSummary"]')).toContainText("2 files")

  // Every file is a card with its own header, and the first diffs are drawn.
  await expect(changes(page).locator('[data-quiet="changesCard"]')).toHaveCount(2)
  await expect(changes(page).getByText("Molly runs agents in parallel.")).toBeVisible()
})

test("the scope toggle reads the whole session or the last turn", async ({ page }) => {
  const { requests } = await openChanges(page)
  await openTab(page)

  const scope = changes(page).locator('[data-quiet="changesScope"]')
  await expect(scope.getByRole("button", { name: "Session", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect.poll(() => requests).toContain("session:session")

  await scope.getByRole("button", { name: "Last turn", exact: true }).click()
  await expect(scope.getByRole("button", { name: "Last turn", exact: true })).toHaveAttribute("aria-pressed", "true")
  await expect.poll(() => requests).toContain("session:turn")
  await expect(changes(page).locator('[data-quiet="changesCard"]')).toHaveCount(2)
})

test("shows unified and split diffs and folds unchanged lines", async ({ page }) => {
  await openChanges(page)
  await openTab(page)

  const layout = changes(page).locator('[data-quiet="changesLayout"]')
  const unified = layout.getByRole("button", { name: "Unified", exact: true })
  const split = layout.getByRole("button", { name: "Split", exact: true })
  await expect(unified).toHaveAttribute("aria-pressed", "true")
  // The unchanged run between the two edits of server.ts is folded, and its row says how long it is.
  await expect(changes(page).getByText("12 unmodified lines").first()).toBeVisible()

  await split.click()
  await expect(split).toHaveAttribute("aria-pressed", "true")
  await expect(changes(page).getByText("const port = 4096")).toBeVisible()

  await changes(page).getByRole("button", { name: "Show unchanged lines", exact: true }).click()
  await expect(changes(page).getByText(/unmodified lines/)).toHaveCount(0)
})

test("the header of a file sticks to the top while its diff scrolls under it", async ({ page }) => {
  const long = Array.from({ length: 80 }, (_, index) => `row ${index + 1}\n`).join("")

  await openChanges(page, {
    changes: [{ file: "src/long.ts", before: long, after: long.replace("row 40\n", "row forty\n") }],
  })
  await openTab(page)

  const stack = changes(page).locator('[data-quiet="changesStack"]')
  const head = changes(page).locator('[data-quiet="changesCardHead"]').first()
  await changes(page).getByRole("button", { name: "Show unchanged lines", exact: true }).click()
  await expect(changes(page).getByText("row 40", { exact: true })).toBeVisible()

  await stack.evaluate((element) => element.scrollTo({ top: 400 }))
  await expect(head).toBeInViewport()

  const [top, stackTop] = await Promise.all([
    head.evaluate((element) => element.getBoundingClientRect().top),
    stack.evaluate((element) => element.getBoundingClientRect().top),
  ])

  expect(Math.abs(top - stackTop)).toBeLessThan(2)
})

test("reverting a file asks first, restores it from the session's snapshot and drops it from the list", async ({
  page,
}) => {
  const { restores } = await openChanges(page)
  await openTab(page)

  const card = changes(page).locator('[data-quiet="changesCard"][data-path="src/server.ts"]')
  await card.getByRole("button", { name: "Revert file", exact: true }).click()
  const confirm = card.locator('[data-quiet="changesConfirm"]')
  await expect(confirm).toContainText("Put this file back as it was before this session?")
  // The question defaults to the safe answer, and nothing is restored until it is confirmed.
  await expect(confirm.getByRole("button", { name: "Cancel", exact: true })).toBeFocused()
  expect(restores).toEqual([])

  await confirm.getByRole("button", { name: "Revert", exact: true }).click()

  await expect.poll(() => restores[0]).toMatchObject({ scope: "session", files: ["src/server.ts"] })
  expect(restores).toHaveLength(1)
  await expect(changes(page).locator('[data-quiet="changesCard"]')).toHaveCount(1)
  await expect(changes(page).locator('[data-quiet="changesFiles"] button')).toHaveCount(1)
  await expect(page.getByText("Reverted src/server.ts")).toBeVisible()
})

test("cancelling the question or pressing Escape reverts nothing", async ({ page }) => {
  const { restores } = await openChanges(page)
  await openTab(page)

  const card = changes(page).locator('[data-quiet="changesCard"][data-path="README.md"]')
  await card.getByRole("button", { name: "Revert file", exact: true }).click()
  await card.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(card.locator('[data-quiet="changesConfirm"]')).toHaveCount(0)

  await card.getByRole("button", { name: "Revert file", exact: true }).click()
  await page.keyboard.press("Escape")
  await expect(card.locator('[data-quiet="changesConfirm"]')).toHaveCount(0)
  expect(restores).toEqual([])
})

test("a revert the server refuses says why and keeps the file listed", async ({ page }) => {
  await openChanges(page, { failRestore: new Error("Session is busy") })
  await openTab(page)

  const card = changes(page).locator('[data-quiet="changesCard"][data-path="README.md"]')
  await card.getByRole("button", { name: "Revert file", exact: true }).click()
  await card.getByRole("button", { name: "Revert", exact: true }).click()

  await expect(page.getByText("Couldn't revert README.md")).toBeVisible()
  await expect(changes(page).locator('[data-quiet="changesCard"]')).toHaveCount(2)
  // The question stays open for another try.
  await expect(card.locator('[data-quiet="changesConfirm"]')).toBeVisible()
})

test("reverting one change writes the file with only that change taken out", async ({ page }) => {
  const writes: { path: string; body: string }[] = []
  const { files } = await openChanges(page, { onWrite: (write) => writes.push(write) })
  await openTab(page)

  const card = changes(page).locator('[data-quiet="changesCard"][data-path="src/server.ts"]')
  await card.getByRole("button", { name: "2 changes", exact: true }).click()
  const rows = card.locator('[data-quiet="changesBlockList"] li')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText("Line 3")
  await expect(rows.nth(1)).toContainText("Line 24")

  await rows.first().getByRole("button", { name: "Revert change", exact: true }).click()
  await rows.first().getByRole("button", { name: "Revert", exact: true }).click()

  await expect.poll(() => writes.length).toBe(1)
  expect(writes[0]!.path).toBe("src/server.ts")
  const lines = writes[0]!.body.split("\n")
  // The first edit is back to the original line; the second stays.
  expect(lines[2]).toBe("line 3 of the file")
  expect(lines[23]).toBe("const host = '127.0.0.1'")
  expect(files[0]!.after).toBe(writes[0]!.body)
  // The diff follows: the file now has one change left.
  await expect(card.getByRole("button", { name: "1 change", exact: true })).toBeVisible()
})

test("a diff past the line limit starts folded and draws when opened", async ({ page }) => {
  const before = Array.from({ length: 2400 }, (_, index) => `old ${index + 1}\n`).join("")
  const after = Array.from({ length: 2400 }, (_, index) => `new ${index + 1}\n`).join("")

  await openChanges(page, { changes: [{ file: "src/generated.ts", before, after }] })
  await openTab(page)

  const card = changes(page).locator('[data-quiet="changesCard"]')
  await expect(card).toHaveAttribute("data-folded", "")
  await expect(card).toContainText("Large diff, 4800 changed lines")
  await expect(card.locator('[data-quiet="changesDiff"]')).toHaveCount(0)

  await card.getByRole("button", { name: "Show diff", exact: true }).click()
  await expect(card.locator("[data-line]").first()).toBeVisible()
  // Only the rows near the viewport are in the page, not all 4,800.
  const rendered = await card.locator("[data-line]").count()
  expect(rendered).toBeGreaterThan(10)
  expect(rendered).toBeLessThan(1200)
})

test("says so when the agent has changed nothing", async ({ page }) => {
  await openChanges(page, { changes: [{ file: "a.ts", before: "x\n", after: "x\n" }] })
  await page.getByRole("tab", { name: "New tab" }).first().isVisible().catch(() => false)

  // With nothing changed the Inspector has no Changes section to open from, so the tab opens from the panel menu.
  await page.getByRole("button", { name: "Add tab", exact: true }).click()
  await page.getByRole("button", { name: /^Changes/ }).click()

  await expect(changes(page)).toContainText("The agent has not changed any files in this session.")
})

test("a comment on a line goes to the composer, and nothing is sent until the reader sends", async ({ page }) => {
  const prompts: unknown[] = []
  await openChanges(page, { onPrompt: (prompt) => prompts.push(prompt) })
  await openTab(page)

  const card = changes(page).locator('[data-quiet="changesCard"][data-path="README.md"]')
  const line = card.locator("[data-line]").nth(2)
  await line.hover()
  await card.getByRole("button", { name: "Comment", exact: true }).click()

  const editor = card.getByRole("textbox")
  await editor.fill("Name the agents here")
  await editor.press("Enter")

  // The comment waits in the composer as a chip that names the file and line, and shows in the diff under its line.
  await expect(page.getByText("README.md:2", { exact: true })).toHaveCount(1)
  await expect(card.getByText("Name the agents here")).toBeVisible()
  expect(prompts).toEqual([])
})

test("reverting in Last turn names the prompt its diff was read for", async ({ page }) => {
  const { restores } = await openChanges(page)
  await openTab(page)

  await changes(page).getByRole("button", { name: "Last turn", exact: true }).click()
  const card = changes(page).locator('[data-quiet="changesCard"][data-path="README.md"]')
  await card.getByRole("button", { name: "Revert file", exact: true }).click()
  await card.getByRole("button", { name: "Revert", exact: true }).click()

  await expect.poll(() => restores[0]).toMatchObject({ scope: "turn", from: "msg_changes_user", files: ["README.md"] })
})
