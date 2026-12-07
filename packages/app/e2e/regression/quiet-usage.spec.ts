import { expect, test, type Page } from "@playwright/test"
import { almostOut, keyError, noData, plenty, some } from "../../src/quiet/fixture/usage"
import type { UsageState } from "../../src/quiet/usage/client"
import { provider } from "../utils/app"
import { mockWorkspace } from "../utils/workspace"

// Settings → Usage and the warnings at 80% and 95%: the page draws what `molly.usage` says, the toasts speak once per level
// per window. The server is the mock one; the answers are the Lab's fixtures, so the page and the Lab show the same thing.

async function openUsage(page: Page, state: () => UsageState) {
  await mockWorkspace(page, {
    name: "QuietUsage",
    sessions: [],
    provider: provider(),
    onRpc: ({ rpcID, method }) => (rpcID === "molly.usage" && (method === "state" || method === "refresh") ? { ...state(), now: Date.now() } : undefined),
  })
  await page.goto("/")
}

const settingsPage = async (page: Page) => {
  await page.locator('[data-quiet="navSettings"]').click()
  await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name: "Usage", exact: true }).click()
  await expect(page.locator('[data-quiet="navActive"]')).toHaveText("Usage")
}

test("Usage draws a bar for every window and the key, and the spend by day and by session", async ({ page }) => {
  await openUsage(page, some)
  await settingsPage(page)

  const meters = page.locator('[data-quiet="usageMeter"]')
  await expect(meters).toHaveCount(3)
  await expect(meters.nth(0)).toContainText("Claude · 5-hour window")
  await expect(meters.nth(0)).toContainText("42% used")
  await expect(meters.nth(1)).toContainText("Claude · 7-day window")
  await expect(meters.nth(2)).toContainText("OpenRouter · Key limit")
  await expect(meters.nth(2)).toContainText("$12.30 left")
  await expect(page.locator('[data-quiet="usageToday"]')).toHaveText("$3.42")
  await expect(page.locator('[data-quiet="usageMonth"]')).toHaveText("$21.64")
  await expect(page.locator('[data-quiet="daysTable"] tbody tr')).toHaveCount(4)
  await expect(page.locator('[data-quiet="sessionsTable"] tbody tr').first()).toContainText("Fix the tunnel timeout")
  // A session with no title is not an empty cell, and a cost under a cent is not zero.
  await expect(page.locator('[data-quiet="sessionsTable"] tbody tr').last()).toContainText("Untitled session")
  await expect(page.locator('[data-quiet="sessionsTable"] tbody tr').last()).toContainText("<$0.01")
})

test("Usage says so when nothing is known yet, and when a key did not answer", async ({ page }) => {
  await openUsage(page, noData)
  await settingsPage(page)
  await expect(page.locator('[data-quiet="usageNotice"]')).toContainText("Claude reports its limits with a reply")
  await expect(page.locator('[data-quiet="usageMeter"]')).toHaveCount(0)
})

test("a key that cannot be asked is a quiet note beside the meters that are known", async ({ page }) => {
  await openUsage(page, keyError)
  await settingsPage(page)
  await expect(page.locator('[data-quiet="usageMeter"]')).toHaveCount(1)
  await expect(page.locator('[data-quiet="usageNotice"]')).toContainText("OpenRouter")
  await expect(page.locator('[data-quiet="usageNotice"]')).toContainText("key status is unavailable")
})

test("the bars turn amber from 80% and red from 95%", async ({ page }) => {
  await openUsage(page, almostOut)
  await settingsPage(page)
  const fills = page.locator('[data-quiet="usageBar"] .qk-meter-fill')
  await expect(fills.nth(0)).toHaveAttribute("data-level", "high")
  await expect(fills.nth(1)).toHaveAttribute("data-level", "warn")
})

test("each bar is a named meter that says its level in words, not only in color", async ({ page }) => {
  await openUsage(page, almostOut)
  await settingsPage(page)
  const meters = page.getByRole("meter")
  await expect(meters).toHaveCount(3)
  await expect(meters.nth(0)).toHaveAccessibleName("Claude · 5-hour window")
  await expect(meters.nth(0)).toHaveAttribute("aria-valuenow", "96")
  await expect(meters.nth(0)).toHaveAttribute("aria-valuemin", "0")
  await expect(meters.nth(0)).toHaveAttribute("aria-valuemax", "100")
  await expect(meters.nth(0)).toHaveAttribute("aria-valuetext", /almost out/)
  await expect(meters.nth(1)).toHaveAttribute("aria-valuetext", /close to the limit/)
})

test("a window that reaches 80% warns once, even after a reload", async ({ page }) => {
  await openUsage(page, () => {
    const state = some()

    return { ...state, rows: state.rows.map((row) => (row.provider === "claude-agent" ? { ...row, windows: row.windows.map((window) => (window.window === "five_hour" ? { ...window, used: 0.82 } : window)) } : row)) }
  })
  const warning = page.getByText("Claude: 82% of 5-hour window used")
  await expect(warning).toBeVisible()
  await page.reload()
  await page.waitForTimeout(2500)
  await expect(warning).toHaveCount(0)
})

test("plenty left warns nobody", async ({ page }) => {
  await openUsage(page, plenty)
  await page.waitForTimeout(2500)
  await expect(page.getByText(/of .* used/)).toHaveCount(0)
})
