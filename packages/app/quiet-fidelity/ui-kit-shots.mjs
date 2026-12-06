// Pictures of every Settings page and every step of the first-run setup, in both themes at 1440x900, for a before/after
// review of the kit migration. Not a measurement. Lab stories (fixtures), so no server is needed.
//
//   LAB_URL=http://127.0.0.1:6417 node quiet-fidelity/ui-kit-shots.mjs <outDir>
//
// Writes `<outDir>/<name>.<theme>.png` (full page: the window is as tall as the page).
import { mkdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const out = resolve(process.argv[2] ?? "out/ui-kit")
const only = process.env.ONLY?.split(",")

export const STORIES = {
  "settings-appearance": "quiet-appearance--appearance-with-interface",
  "settings-notifications": "quiet-settings--notifications",
  "settings-models": "quiet-settings-models--models",
  "settings-environments": "quiet-settings-environments--environments-list",
  "settings-environments-editor": "quiet-settings-environments--environments-editor",
  "settings-providers": "quiet-settings-providers--providers",
  "settings-extensions": "quiet-settings-extensions--extensions",
  "settings-shortcuts": "quiet-settings-extensions--shortcuts",
  "settings-safety": "quiet-settings--safety",
  "settings-developer": "quiet-settings--bench",
  "settings-about": "quiet-notices--about",
  "settings-claude-import": "quiet-claude-import--claude-import-agents",
  "onboarding-1-welcome": "quiet-onboarding--onboarding-welcome",
  "onboarding-2-models": "quiet-onboarding--onboarding-models",
  "onboarding-3-folders": "quiet-onboarding--onboarding-folders",
  "onboarding-4-permissions": "quiet-onboarding--onboarding-permissions",
  "onboarding-5-theme": "quiet-onboarding--onboarding-theme",
  "onboarding-6-import": "quiet-onboarding--onboarding-import",
}

mkdirSync(out, { recursive: true })

const browser = await chromium.launch({ channel: "chrome" })

try {
  for (const [name, story] of Object.entries(STORIES)) {
    if (only && !only.includes(name)) continue

    for (const theme of ["light", "dark"]) {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", deviceScaleFactor: 1 })
      const page = await context.newPage()
      const errors = []

      page.on("pageerror", (error) => errors.push(error.message))
      await prepare(page, { theme })
      await page.goto(`${base}/?id=${story}&globals=theme:${theme}`)
      await page.waitForSelector("[data-quiet='root'], [data-quiet='onboarding']", { timeout: 20_000 }).catch(() => errors.push("no root"))
      await page.evaluate(() => document.fonts.ready)
      await page.waitForTimeout(400)

      const file = join(out, `${name}.${theme}.png`)

      await page.screenshot({ path: file })
      console.log(file, errors.length ? `ERRORS: ${errors.join(" | ")}` : "")
      await context.close()
    }
  }
} finally {
  await browser.close()
}
