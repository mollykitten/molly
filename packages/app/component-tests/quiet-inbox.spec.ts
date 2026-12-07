import { expect, test } from "../../lab/playwright/test"

// The Inbox screen: what waits for the person, what is at work and what the automations brought, one section each, and the
// rows one stop of the keyboard. The stories are in `src/quiet/inbox.lab.tsx`.

const rows = '[data-qk-roving]'

test("with nothing anywhere the page says so once", async ({ mount, page }) => {
  await mount("quiet-inbox--empty")

  await expect(page.locator('[data-quiet="inboxQuiet"]')).toContainText("Nothing needs you")
  await expect(page.locator('[data-quiet="inboxWaiting"]')).toHaveCount(0)
  await expect(page.locator('[data-quiet="inboxResults"]')).toHaveCount(0)
})

test("while the lists load the page does not claim nothing needs you", async ({ mount, page }) => {
  await mount("quiet-inbox--loading")

  await expect(page.locator('[data-quiet="inboxLoading"]')).toBeVisible()
  await expect(page.locator('[data-quiet="inboxQuiet"]')).toHaveCount(0)
})

test("only waiting sessions: their rows, and the other sections say they are empty", async ({ mount, page }) => {
  await mount("quiet-inbox--waiting")

  const waiting = page.locator('[data-quiet="inboxWaiting"]')
  await expect(waiting.locator(rows)).toHaveCount(2)
  await expect(waiting.locator(rows).first()).toContainText("Needs approval")
  await expect(waiting.locator(rows).first()).toContainText("bun run migrate --env staging")
  await expect(page.locator('[data-quiet="inboxWorkingEmpty"]')).toContainText("Nothing is running")
  await expect(page.locator('[data-quiet="inboxResultsEmpty"]')).toContainText("No new results")
  await expect(page.locator('[data-quiet="inboxQuiet"]')).toHaveCount(0)
})

test("the sidebar's Inbox is the place on screen", async ({ mount, page }) => {
  await mount("quiet-inbox--waiting")

  const item = page.locator('[data-quiet="navInbox"]')
  await expect(item).toHaveAttribute("aria-current", "page")
  await expect(item).toBeEnabled()
})

test("the rows are one Tab stop: the arrows and J/K move across sections, Enter opens", async ({ mount, page }) => {
  await mount("quiet-inbox--everything")

  const all = page.locator(rows)
  await expect(all).toHaveCount(6)
  // One stop for the whole page, on the first row.
  await expect(page.locator(`${rows}[tabindex="0"]`)).toHaveCount(1)
  await expect(all.nth(0)).toHaveAttribute("tabindex", "0")

  await all.nth(0).focus()
  await page.keyboard.press("ArrowDown")
  await expect(all.nth(1)).toBeFocused()
  // From the last waiting session into the first one at work.
  await page.keyboard.press("j")
  await expect(all.nth(2)).toBeFocused()
  await page.keyboard.press("k")
  await expect(all.nth(1)).toBeFocused()
  await page.keyboard.press("End")
  await expect(all.nth(5)).toBeFocused()
  await page.keyboard.press("Home")
  await expect(all.nth(0)).toBeFocused()
  await expect(page.locator(`${rows}[tabindex="0"]`)).toHaveCount(1)

  await page.keyboard.press("j")
  await page.keyboard.press("Enter")
  await expect(page.locator('[data-quiet="inboxOpened"]')).toHaveText("s2")
})

test("Dismiss takes a result off without opening it, and the focus stays in the list", async ({ mount, page }) => {
  await mount("quiet-inbox--everything")

  const results = page.locator('[data-quiet="inboxResults"]')
  await expect(results.locator(rows)).toHaveCount(2)
  await expect(results).toContainText("1 new")

  await results.locator(rows).first().getByRole("button", { name: "Dismiss" }).click()
  await expect(results.locator(rows)).toHaveCount(1)
  await expect(page.locator('[data-quiet="inboxOpened"]')).toHaveText("")
  await expect(results.locator(rows).first()).toBeFocused()

  await page.keyboard.press("Enter")
  await expect(page.locator('[data-quiet="inboxOpened"]')).toHaveText("r2")

  await results.getByRole("button", { name: "Dismiss all" }).click()
  await expect(page.locator('[data-quiet="inboxResultsEmpty"]')).toBeVisible()
})

test("a row reads as its title line, and a section count says what it counts", async ({ mount, page }) => {
  await mount("quiet-inbox--everything")

  const waiting = page.locator('[data-quiet="inboxWaiting"]')
  const first = waiting.locator(rows).first()
  await expect(first).toHaveAccessibleName(/Move the billing worker to the new queue.*Needs approval/)
  await expect(first).toHaveAccessibleDescription(/acme-app/)
  const count = waiting.locator(".qi-count")
  await expect(count).toHaveText("22 sessions")
  await expect(count.getByText("2 sessions")).toHaveClass(/qk-visually-hidden/)
  await expect(count.locator('[aria-hidden="true"]')).toHaveText("2")
})

test("a result with nothing to open is no stop, and the last row out hands the focus to the heading", async ({ mount, page }) => {
  await mount("quiet-inbox--results")

  const results = page.locator('[data-quiet="inboxResults"]')
  await expect(results.locator('[data-quiet="inboxResult"]')).toHaveCount(2)
  await expect(results.locator(rows)).toHaveCount(1)
  await expect(results.locator('[data-quiet="inboxResult"]').nth(1)).not.toHaveAttribute("tabindex")

  const only = results.locator(rows).first()
  await only.focus()
  await only.getByRole("button", { name: "Dismiss" }).focus()
  await page.keyboard.press("Enter")
  await expect(results.locator(rows)).toHaveCount(0)
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeFocused()
})

test("Dismiss from the keyboard on a result with nothing to open hands the focus on", async ({ mount, page }) => {
  await mount("quiet-inbox--results")

  const results = page.locator('[data-quiet="inboxResults"]')
  const notice = results.locator('[data-quiet="inboxResult"]').filter({ hasText: "Backup finished" })
  await notice.getByRole("button", { name: "Dismiss" }).focus()
  await page.keyboard.press("Enter")
  await expect(notice).toHaveCount(0)
  // No row after it: the one before takes the focus.
  await expect(results.locator(rows).first()).toBeFocused()

  await results.locator(rows).first().getByRole("button", { name: "Dismiss" }).focus()
  await page.keyboard.press("Enter")
  await expect(results.locator(rows)).toHaveCount(0)
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeFocused()
})
