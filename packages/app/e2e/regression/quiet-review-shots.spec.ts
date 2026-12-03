import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { openChanges } from "../utils/changes"

// Screenshots of the review and the terminal in both themes, 1440x900, for the pull request. Skipped unless
// DD_SHOTS names the directory to write them to:
//   DD_SHOTS=~/dev/molly-smoke/dd-review CI=1 PLAYWRIGHT_CHANNEL=chrome bunx playwright test quiet-review-shots

const dir = process.env.DD_SHOTS

test.skip(!dir, "set DD_SHOTS to take the screenshots")
test.use({ viewport: { width: 1440, height: 900 } })

const themes = ["light", "dark"] as const

const shot = async (page: Page, name: string, theme: string) => {
  mkdirSync(dir!, { recursive: true })
  // Animations settle before the picture: the panel's own transitions are a few hundred milliseconds.
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(dir!, `${name}.${theme}.png`) })
}

for (const theme of themes) {
  test(`changes, ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    await openChanges(page)
    await page.getByRole("link", { name: "Full diff" }).click()
    const changes = page.locator('[data-quiet="changes"]')
    await expect(changes.getByText("Molly runs agents in parallel.")).toBeVisible()

    await shot(page, "diff-unified", theme)

    await changes.getByRole("button", { name: "Split", exact: true }).click()
    await expect(changes.getByRole("button", { name: "Split", exact: true })).toHaveAttribute("aria-pressed", "true")
    await shot(page, "diff-split", theme)
  })
}
