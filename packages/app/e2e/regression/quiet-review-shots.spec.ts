import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { openChanges } from "../utils/changes"
import { terminalScreen, terminalText } from "../utils/terminal"
import { openSession } from "../utils/workspace"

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

    // Reverting a file asks first; the question and then the list without the file.
    await changes.getByRole("button", { name: "Unified", exact: true }).click()
    const card = changes.locator('[data-quiet="changesCard"][data-path="src/server.ts"]')
    await card.getByRole("button", { name: "2 changes", exact: true }).click()
    await card.getByRole("button", { name: "Revert file", exact: true }).click()
    await expect(card.locator('[data-quiet="changesConfirm"]')).toBeVisible()
    await shot(page, "revert-ask", theme)

    await card.getByRole("button", { name: "Revert", exact: true }).first().click()
    await expect(changes.locator('[data-quiet="changesCard"]')).toHaveCount(1)
    await expect(page.getByText("Reverted src/server.ts")).toBeVisible()
    await shot(page, "revert-done", theme)
  })

  test(`terminal, ${theme}`, async ({ page }) => {
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"])
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })

    const { persistentPty } = await openSession(page, {
      name: "QuietTerminal",
      persistentPty: {},
      seed: { panes: { ses_quietterminal: { review: true } } },
    })

    await page.getByRole("complementary", { name: "Review and files", exact: true }).getByRole("button", { name: "Add tab", exact: true }).click()
    await page.getByRole("button", { name: /^Terminal/ }).click()
    await expect.poll(() => persistentPty.sockets.length).toBe(1)
    const id = persistentPty.created[0]!.id
    const screen = terminalScreen(page, id)
    await expect(screen.locator("textarea")).toBeFocused()

    const esc = "\x1b["
    persistentPty.output(
      id,
      [
        `${esc}38;2;159;227;193mmolly${esc}0m ${esc}2m~/project${esc}0m $ echo hello`,
        "hello",
        `${esc}38;2;159;227;193mmolly${esc}0m ${esc}2m~/project${esc}0m $ git status --short`,
        ` ${esc}31mM${esc}0m src/server.ts`,
        ` ${esc}32mA${esc}0m docs/review.md`,
        `${esc}38;2;159;227;193mmolly${esc}0m ${esc}2m~/project${esc}0m $ bun test`,
        `${esc}32m 12 pass${esc}0m  ${esc}31m1 fail${esc}0m  ${esc}33m2 skipped${esc}0m  ${esc}34mhttps://molly.test/report${esc}0m`,
        `${esc}38;2;159;227;193mmolly${esc}0m ${esc}2m~/project${esc}0m $ `,
      ].join("\r\n"),
    )
    await expect.poll(() => terminalText(page, screen)).toContain("2 skipped")
    // Reading the screen selected it all; a click puts the selection away before the picture.
    await screen.click({ position: { x: 700, y: 400 } })

    const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform))
    await screen.locator("textarea").focus()
    await page.keyboard.press(mac ? "Meta+F" : "Control+Shift+F")
    await page.locator('[data-component="terminal-find"] input').fill("src")
    await expect(page.locator('[data-component="terminal-find"]').getByRole("status")).toHaveText("1 of 1")
    await shot(page, "terminal", theme)
  })
}
