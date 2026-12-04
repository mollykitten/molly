// Sub-sessions in the REAL app, end to end, with a scripted model (packages/plugin-team/script/subsessions-demo-model.ts):
// the user asks for a worker, the brain calls session_start, the new session appears under it in the sidebar and answers,
// and the brain gets the report as a note and goes on. Screenshots of both schemes.
//
//   CDP=http://127.0.0.1:19333 OUT=<dir> node real-subsessions.mjs
//
// Start the model and the app as the script's header says (isolated directories, a debugging port). The app must be on
// its start screen with the scripted model selected.
import { mkdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const here = dirname(fileURLToPath(import.meta.url))
const out = process.env.OUT ?? join(here, "out", "real-subsessions")
mkdirSync(out, { recursive: true })

const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19333")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}
const until = async (check, what, ms = 60000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const value = await Promise.resolve().then(check).catch(() => undefined)
    if (value) return value
    await page.waitForTimeout(300)
  }
  throw new Error(`timed out: ${what}`)
}

const scheme = async (value) => {
  await page.evaluate((value) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", value)
  }, value)
  await page.reload()
  await page.waitForTimeout(4000)
}

await scheme("light")

// 1. The user asks for a worker (from the start screen, or from a session already open: the check counts what is new).
const list = page.getByRole("group", { name: /^Sub-sessions of/ })
const before = (await list.count()) ? (await list.getByRole("link").count()) : 0
const editor = page.locator('[data-component="composer-editor"]')
await until(() => editor.isVisible(), "the composer")
await editor.click()
await page.keyboard.type("Please start a worker for the notes.")
await page.keyboard.press("Enter")

// 2. The sub-session appears under its parent in the sidebar.
await until(async () => (await list.count()) && (await list.getByRole("link").count()) === before + 1, "the sub-session nests under its parent")
const children = await list.getByRole("link").allTextContents()
expect(/notes/i.test(children.at(-1) ?? ""), `the sidebar nests the new sub-session under the brain (${children.join(", ")})`)
expect((await page.getByRole("img", { name: "Started sub-sessions" }).count()) === 1, "the parent shows that it started sub-sessions")

// 3. It answers, and the brain gets the report as a note, and goes on.
await until(() => page.getByText("The worker reported back: the notes are written.").count(), "the brain continues on the report")
expect((await page.getByText("From another session").count()) >= 1, "the report shows as a quiet note from another session")
await until(() => list.getByRole("img", { name: "Idle" }).count(), "the sub-session settles to idle")
expect(true, "the sub-session finished its turn and is idle")
await page.waitForTimeout(800)
await page.screenshot({ path: join(out, "light.png") })

// 4. The same in the dark scheme.
await scheme("dark")
await until(() => list.count(), "the nesting survives a reload")
await page.waitForTimeout(800)
await page.screenshot({ path: join(out, "dark.png") })

// 5. A note opens the sub-session.
await page.getByRole("button", { name: "Open", exact: true }).first().click()
await until(() => page.locator('[data-quiet="headerTitle"]').filter({ hasText: "Write the notes" }).count(), "the note opens the sub-session")
expect(true, "the note's Open button opens the sub-session")
await page.waitForTimeout(500)
await page.screenshot({ path: join(out, "child-dark.png") })

await browser.close()
if (failures.length) {
  console.error(`${failures.length} check(s) failed`)
  process.exit(1)
}
console.log("all sub-session checks passed")
