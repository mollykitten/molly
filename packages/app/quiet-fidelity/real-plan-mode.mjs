// Plan mode in the REAL app, with the scripted models of `script/molly-modes-smoke.ts <root> --serve` (the app on that root's
// home, as `real-permission-modes.mjs` describes): from the start screen choose Plan, ask for a plan, get the Plan card, send it
// back with a comment, ask again and approve it with "Approve and accept edits": the badge and the picker read Accept edits and
// the transcript says so. Screenshots of the card in both schemes.
//
//   CDP=http://127.0.0.1:19555 APP_URL=http://localhost:5174/index.html OUT=<dir> node real-plan-mode.mjs
import { mkdirSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const here = dirname(fileURLToPath(import.meta.url))
const out = process.env.OUT ?? join(here, "out", "real-plan-mode")
mkdirSync(out, { recursive: true })

const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19555")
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
    await page.waitForTimeout(250)
  }
  throw new Error(`timed out: ${what}`)
}
const chip = () => page.getByRole("button", { name: "Permission mode" })
const badge = () => page.locator('[data-slot="status-permission"]')
const mode = async () => (await badge().getAttribute("data-mode").catch(() => null)) ?? ""
const editor = () => page.locator('[data-component="composer-editor"]')

async function scheme(value) {
  await page.evaluate((value) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", value)
  }, value)
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
  await page.waitForTimeout(5000)
}

async function send(text) {
  await editor().click()
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
}

for (const value of ["light", "dark"]) {
  await scheme(value)
  console.log(`-- ${value}`)
  await page.getByRole("button", { name: "New session" }).first().click()
  await until(() => chip().isVisible(), "the picker on the start screen")
  await chip().click()
  await page.getByRole("menuitemradio", { name: /^Plan/ }).click()
  await send(`PLANSUBMIT show the plan (${value})`)
  await until(async () => (await mode()) === "plan", "the session is in Plan mode")

  const approve = page.getByRole("button", { name: "Approve and accept edits" })
  await until(() => approve.isVisible(), "the Plan card")
  expect(await page.getByRole("button", { name: "Approve (manual)" }).isVisible(), `${value}: the card offers Approve (manual)`)
  expect(await page.getByRole("button", { name: "Keep planning" }).isVisible(), `${value}: the card offers Keep planning`)
  expect(!(await page.getByRole("button", { name: /^Always/ }).count()), `${value}: the card has no Always`)
  expect(await page.getByText("Add out/planned.txt").first().isVisible(), `${value}: the plan is on the card`)
  expect((await mode()) === "plan", `${value}: still in Plan mode while the card is open`)
  await page.screenshot({ path: join(out, `plan-card-${value}.png`) })

  // Keep planning, with a comment: the agent goes on, the mode stays.
  await page.getByRole("button", { name: "Keep planning" }).click()
  const comment = page.getByRole("textbox", { name: /./ }).last()
  await comment.fill("Also add the tests")
  await page.screenshot({ path: join(out, `plan-feedback-${value}.png`) })
  await page.getByRole("button", { name: "Send to the agent" }).click()
  await until(() => page.getByText(/Plan sent back: .*Also add the tests/).first().isVisible(), "the 'Plan sent back' line")
  expect((await mode()) === "plan", `${value}: still in Plan mode after it was sent back`)

  // Ask again and approve.
  await until(async () => !(await approve.count()), "the card is gone")
  await send(`PLANSUBMIT show the plan again (${value})`)
  await until(() => approve.isVisible(), "the second Plan card")
  await approve.click()
  await until(async () => (await mode()) === "acceptEdits", "the session moves to Accept edits")
  expect((await chip().textContent())?.includes("Accept edits"), `${value}: the picker reads Accept edits`)
  await until(() => page.getByText(/Plan approved: Accept edits/).first().isVisible(), "the 'Plan approved' line")
  expect(true, `${value}: the transcript says the plan was approved`)
  await page.screenshot({ path: join(out, `plan-approved-${value}.png`) })
}

if (failures.length > 0) {
  console.log(`${failures.length} checks failed`)
  process.exit(1)
}
console.log("all plan-mode checks passed")
process.exit(0)
