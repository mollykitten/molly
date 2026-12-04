// Screenshots of the states that have no mockup: where a session runs, the worktree in the top bar and the sidebar, the
// Link and Unlink controls, the Notifications settings and the Environments settings. The Lab states of
// src/quiet/shell.lab.tsx, settings.lab.tsx and environments.lab.tsx at 1440x900, both themes, written to OUT (default ~/dev/molly-smoke/dd-worktrees).
//
//   LAB_URL=http://127.0.0.1:6417 node quiet-fidelity/shots-worktrees.mjs
import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const out = process.env.OUT ?? join(homedir(), "dev/molly-smoke/dd-worktrees")
mkdirSync(out, { recursive: true })

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? "chrome" })

for (const theme of ["dark", "light"]) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const open = async (id) => {
    await page.goto(`${base}/?id=${id}&globals=theme:${theme}`)
    await page.locator('[data-quiet="root"]').waitFor()
    await page.waitForTimeout(1200)
  }
  const shot = (name) => page.screenshot({ path: join(out, `${name}.${theme}.png`) })

  await open("quiet-shell--home-worktrees")
  await shot("home-place-chip")
  await page.locator('[data-action="prompt-worktree"]').click()
  await shot("home-place-popover")
  await page.locator('[data-quiet="place-new"]').click()
  await shot("home-place-new-worktree")
  await page.locator('[data-quiet="place-branch"]').fill("two words")
  await shot("home-place-bad-name")
  await page.locator('[data-quiet="place-branch"]').fill("fix/vpn-timeout")
  await page.locator('[data-quiet="place-base"]').click()
  await shot("home-place-base-list")

  await open("quiet-shell--home-environments")
  await page.locator('[data-action="prompt-worktree"]').click()
  await shot("env-picker")
  await page.locator('[data-quiet="env-row"][data-env="env-1"]').click()
  await page.locator('[data-action="prompt-worktree"]').click()
  await shot("env-picker-chosen")
  await page.locator('[data-quiet="env-save"]').click()
  await shot("env-picker-save")

  await open("quiet-shell--session-worktree")
  await shot("session-worktree")

  await open("quiet-shell--linked-repos-controls")
  await shot("inspector-repos-controls")
  await page.locator('[data-quiet="repos-chip"] button').click()
  await shot("repos-popover-controls")

  await open("quiet-settings--notifications")
  await shot("settings-notifications")

  await open("quiet-settings-environments--environments-list")
  await shot("environments-list")

  await open("quiet-settings-environments--environments-editor")
  await shot("environments-editor")

  await open("quiet-settings-environments--environments-import")
  await page.locator('[data-quiet="presetRow"]').first().waitFor()
  await shot("environments-import")

  await page.close()
}

await browser.close()
console.log(`written to ${out}`)
