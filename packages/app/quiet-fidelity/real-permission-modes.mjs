// Permission modes in the REAL app, on the server's data (the home that `script/molly-modes-smoke.ts` left behind: a session
// "Modes" in a project, with the lines Auto wrote in it). The picker in the composer, Shift+Tab, the badge in the header, the
// transcript lines, and the Settings pages, in both schemes, with screenshots.
//
//   CDP=http://127.0.0.1:19444 APP_URL=http://localhost:5174/index.html OUT=<dir> MODES_DIR=<home>/.molly/sandbox/modes node real-permission-modes.mjs
//
// Start the app on that home as `quiet-fidelity/README.md` says (isolated directories, a debugging port that no other
// session's app holds), with `service-local.json` in its config directory naming a free port.
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const here = dirname(fileURLToPath(import.meta.url))
const out = process.env.OUT ?? join(here, "out", "real-permission-modes")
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
const until = async (check, what, ms = 30000) => {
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
const mode = async () => (await badge().getAttribute("data-mode")) ?? ""

async function scheme(value) {
  await page.evaluate((value) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", value)
  }, value)
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
  await page.waitForTimeout(5000)
}

async function openSession() {
  // Sessions the start-screen step makes are titled "Modes" too (the scripted model names them so): the smoke's own is the one
  // with the lines Auto wrote in it.
  const links = page.getByRole("link", { name: /Modes/ })
  await until(() => links.first().isVisible(), "a session in the sidebar")
  const count = await links.count()
  for (let index = 0; index < count; index++) {
    await links.nth(index).click()
    await page.waitForTimeout(1500)
    if (await page.getByText(/Auto declined: Sends \.env/).first().isVisible().catch(() => false)) break
  }
  await until(() => chip().isVisible(), "the mode picker in the composer")
}

// A session started from the start screen with a mode other than the default: the mode must reach the server before the
// first prompt goes in (the file the plugin wrote, for a session that did not exist when the mode was chosen).
async function startWithMode(label, name) {
  const modes = process.env.MODES_DIR
  const before = modes && existsSync(modes) ? new Set(readdirSync(modes)) : new Set()
  await page.getByRole("button", { name: "New session" }).first().click()
  await until(() => chip().isVisible(), "the picker on the start screen")
  await chip().click()
  await page.getByRole("menuitemradio", { name: new RegExp(`^${name}`) }).click()
  await until(async () => (await chip().textContent())?.includes(name), `the picker shows ${name}`)
  const editor = page.locator('[data-component="composer-editor"]')
  await editor.click()
  await page.keyboard.type("Hello from the start screen")
  await page.keyboard.press("Enter")
  await until(async () => (await badge().count()) > 0, "the new session's header badge")
  if (modes) {
    const fresh = await until(() => readdirSync(modes).filter((file) => !before.has(file)), "a mode file for the new session").catch(() => [])
    const written = fresh.map((file) => JSON.parse(readFileSync(join(modes, file), "utf8")).mode)
    expect(written.includes(label), `a session started from the start screen in ${name} has that mode on the server (${written.join(",") || "none"})`)
  }
  expect((await mode()) === label, `the new session's badge reads ${name}`)
  await page.screenshot({ path: join(out, `start-screen-${name.toLowerCase().replace(/\s+/g, "-")}.png`) })
}

await scheme("light")
await startWithMode("auto", "Auto")

for (const value of ["light", "dark"]) {
  await scheme(value)
  console.log(`-- ${value}`)
  await openSession()

  // The session ended the live check in Manual.
  await until(async () => (await mode()) === "manual", `the badge reads Manual (it reads "${await mode()}")`).catch(async (error) => {
    await page.screenshot({ path: join(out, `stuck-${value}.png`) })
    throw error
  })
  expect((await chip().textContent())?.includes("Manual"), `${value}: the picker shows Manual`)

  // The lines Auto wrote are in the transcript, quiet, and the declined one is in the warning tone.
  const allowed = page.getByText(/Auto allowed git status/).first()
  const declined = page.getByText(/Auto declined: Sends \.env/).first()
  await until(() => allowed.isVisible(), "the 'Auto allowed' line")
  expect(await declined.isVisible(), `${value}: the 'Auto declined' line with its reason`)
  const tone = async (locator) => locator.evaluate((element) => getComputedStyle(element).color)
  expect((await tone(allowed)) !== (await tone(declined)), `${value}: a declined line is in another tone than an allowed one`)
  await page.screenshot({ path: join(out, `transcript-${value}.png`) })

  // Shift+Tab in the editor walks Manual, Accept edits, Plan, Auto and back; Bypass is passed by.
  const editor = page.locator('[data-component="composer-editor"]')
  await editor.click()
  for (const next of ["acceptEdits", "plan", "auto", "manual"]) {
    await page.keyboard.press("Shift+Tab")
    await until(async () => (await mode()) === next, `Shift+Tab moves to ${next}`)
    expect((await mode()) === next, `${value}: Shift+Tab -> ${next}`)
  }
  await page.keyboard.press("Shift+Tab")
  await until(async () => (await mode()) === "acceptEdits", "Accept edits")
  await page.screenshot({ path: join(out, `accept-edits-${value}.png`) })

  // Bypass from the menu: the chip and the badge turn to the warning tone.
  await chip().click()
  await page.getByRole("menuitemradio", { name: /^Bypass permissions/ }).waitFor()
  await page.screenshot({ path: join(out, `menu-${value}.png`) })
  await page.getByRole("menuitemradio", { name: /^Bypass permissions/ }).click()
  // The first choice of Bypass in this window asks first; nothing changes until it is allowed.
  await page.getByRole("alertdialog").getByRole("button", { name: "Allow Bypass" }).click()
  await until(async () => (await mode()) === "bypass", "Bypass")
  expect((await badge().getAttribute("data-state")) === "warning", `${value}: the badge is in the warning tone in Bypass`)
  await page.screenshot({ path: join(out, `bypass-${value}.png`) })

  // The choice reached the server: the plugin wrote the session's mode file in the server's home.
  const modes = process.env.MODES_DIR
  if (modes && existsSync(modes)) {
    const written = readdirSync(modes).map((file) => JSON.parse(readFileSync(join(modes, file), "utf8")).mode)
    expect(written.includes("bypass"), `${value}: the server wrote the mode (${written.join(",")})`)
  }

  // Back to Manual for the next scheme.
  await chip().click()
  await page.getByRole("menuitemradio", { name: /^Manual/ }).click()
  await until(async () => (await mode()) === "manual", "Manual")

  // Settings: Default mode, the sandbox switch, the Auto reviewer slot.
  await page.keyboard.press("Meta+,")
  await page.waitForTimeout(2000)
  const nav = (name) => page.locator("[data-quiet=settingsNav] a", { hasText: new RegExp(`^${name}$`) })
  await nav("Safety").click()
  await page.waitForTimeout(3000)
  const labels = await page.evaluate(() => [...document.querySelectorAll('[data-quiet="modeSegment"] button')].map((button) => button.textContent?.trim()))
  expect(labels.join("|") === "Manual|Accept edits|Plan|Auto|Bypass permissions", `${value}: Safety has Default mode with five options (${labels.join("|")})`)
  expect(!labels.includes("Off") && !labels.includes("Ask") && !labels.includes("On"), `${value}: the Off / Ask / On selector is gone`)
  await page.screenshot({ path: join(out, `settings-safety-${value}.png`), fullPage: true })
  for (const name of ["Bench", "Models"]) {
    await nav(name).click()
    await page.waitForTimeout(3000)
    if (name === "Models") {
      const slots = await page.evaluate(() => [...document.querySelectorAll('[data-quiet="slotsSection"] .qk-row')].map((row) => row.textContent?.replace(/\s+/g, " ").trim()))
      expect(slots.length === 4 && slots.some((text) => /Auto reviewer/.test(text ?? "")), `${value}: Models has the Auto reviewer slot (${slots.length})`)
    }
    await page.screenshot({ path: join(out, `settings-${name.toLowerCase()}-${value}.png`), fullPage: true })
  }
  await page.keyboard.press("Escape")
  await page.waitForTimeout(1000)
}

if (failures.length > 0) {
  console.log(`${failures.length} checks failed`)
  process.exit(1)
}
console.log("all permission-mode checks passed")
process.exit(0)
