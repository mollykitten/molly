// The Notifications block of Settings -> Appearance on the real app: it is there, its switches follow the real settings,
// and a change survives a reload. Screenshots (1440x900, both themes) go to OUT (default ~/dev/molly-smoke/dd-worktrees/real).
//
//   CDP=http://127.0.0.1:19444 APP_URL=http://localhost:5174/index.html node quiet-fidelity/real-notifications.mjs
import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"

const out = process.env.OUT ?? join(homedir(), "dev/molly-smoke/dd-worktrees/real")
mkdirSync(out, { recursive: true })
const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19444")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const open = async (scheme) => {
  await page.evaluate((scheme) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", scheme)
  }, scheme)
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
  await page.waitForTimeout(6000)
  await page.keyboard.press("Meta+,")
  await page.waitForTimeout(2000)
  await page.locator('[data-quiet="notificationsSection"]').waitFor({ timeout: 20000 })
  await page.locator('[data-quiet="notificationsSection"]').scrollIntoViewIfNeeded()
}

const state = async () =>
  Object.fromEntries(
    await Promise.all(
      ["notifyFinished", "notifyAttention", "notifyFailed", "notifySound"].map(async (key) => [
        key,
        await page.locator(`[data-quiet="${key}"]`).getAttribute("aria-checked"),
      ]),
    ),
  )

for (const scheme of ["dark", "light"]) {
  await open(scheme)
  const before = await state()
  expect(before.notifyFinished === "true" && before.notifyAttention === "true" && before.notifyFailed === "true", `${scheme}: the three notifications are on by default (${JSON.stringify(before)})`)
  expect(before.notifySound === "false", `${scheme}: the sound is off by default`)
  await page.screenshot({ path: join(out, `settings-notifications.${scheme}.png`) })
}

await open("dark")
await page.locator('[data-quiet="notifySound"]').click()
await page.locator('[data-quiet="notifyFailed"]').click()
await page.waitForTimeout(800)
await open("dark")
const after = await state()
expect(after.notifySound === "true" && after.notifyFailed === "false", `a change survives a reload (${JSON.stringify(after)})`)
// Put them back.
await page.locator('[data-quiet="notifySound"]').click()
await page.locator('[data-quiet="notifyFailed"]').click()
await page.waitForTimeout(500)

await browser.close()
console.log(failures.length ? `\n${failures.length} failed` : "\nall ok")
process.exit(failures.length ? 1 : 0)
