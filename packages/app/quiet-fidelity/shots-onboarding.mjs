// Screenshots of the first-run setup (no mockup draws it): the six steps of src/quiet/onboarding.lab.tsx at 1440x900, both
// themes, plus the warning Bypass permissions asks first. Written to OUT (default ~/dev/molly-smoke/onboarding) as
// <NN>-<step>.<theme>.png.
//
//   LAB_URL=http://127.0.0.1:6417 node quiet-fidelity/shots-onboarding.mjs
import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const out = process.env.OUT ?? join(homedir(), "dev/molly-smoke/onboarding")
mkdirSync(out, { recursive: true })

const steps = ["welcome", "models", "folders", "permissions", "theme", "import"]

const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL ?? "chrome" })

for (const theme of ["dark", "light"]) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
  const open = async (step) => {
    await page.goto(`${base}/?id=quiet-onboarding--onboarding-${step}&globals=theme:${theme}`)
    await page.locator('[data-quiet="onboarding"]').waitFor()
    await page.waitForTimeout(1200)
  }
  const shot = (name) => page.screenshot({ path: join(out, `${name}.${theme}.png`) })

  for (const [index, step] of steps.entries()) {
    await open(step)

    // The import panel reads (sample) files when it mounts; wait for its list.
    if (step === "import") await page.locator('[data-quiet="claudeImport"] [role="tablist"]').waitFor()

    await shot(`${String(index + 1).padStart(2, "0")}-${step}`)
  }

  await open("permissions")
  await page.locator('[data-quiet="onboardingMode"][data-mode="bypass"]').click()
  await page.mouse.move(1300, 700)
  await page.waitForTimeout(500)
  await shot("07-permissions-bypass")

  await page.close()
}

await browser.close()
console.log(`written to ${out}`)
