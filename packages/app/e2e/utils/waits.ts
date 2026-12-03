import { expect, type Locator, type Page } from "@playwright/test"
import { sessionHref } from "./app"

// Slower machines and CI wait up to 30 s; a local run on a hurried config can shorten it (PLAYWRIGHT_READY_TIMEOUT).
export const APP_READY_TIMEOUT = Number(process.env.PLAYWRIGHT_READY_TIMEOUT) || 30_000

export async function expectAppVisible(locator: Locator) {
  await expect(locator).toBeVisible({ timeout: APP_READY_TIMEOUT })
}

export async function expectSessionTitle(page: Page, title: string) {
  if ((page.viewportSize()?.width ?? 1280) < 768) {
    const trigger = page.locator('[data-slot="mobile-tabs-trigger"]')
    await expectAppVisible(trigger)
    await expect(trigger.locator('span[dir="auto"]')).toHaveText(title, { timeout: APP_READY_TIMEOUT })

    return
  }

  // Quiet shows the title in its top bar, followed by the project name.
  const header = page.locator('[data-quiet="headerTitle"]').filter({ hasText: title })
  await expectAppVisible(header)
}

export async function expectSessionReady(page: Page, input: { server: string; sessionID: string; title: string }) {
  await expect(page).toHaveURL(sessionHref(input.sessionID, input.server))
  await expectSessionTitle(page, input.title)
}
