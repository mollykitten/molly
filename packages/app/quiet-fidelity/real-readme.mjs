// The README screenshots, taken in the REAL app on the demo home of `script/molly-readme-demo.ts`:
// it runs the two demo conversations, then shoots the hero session and the feature cards in both schemes.
//
// From the repository root, with ROOT a directory for the run (the fake home is $ROOT/home):
//
//   bun script/molly-readme-demo.ts "$ROOT" 14852 47611 &
//   OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT=19611 script/molly-smoke-launch.sh "$ROOT" --app <Molly Beta.app> &
//   ROOT="$ROOT" OUT=<dir> node packages/app/quiet-fidelity/real-readme.mjs
//   bun script/molly-readme-shots.ts <dir>
//
// CDP (default http://127.0.0.1:19611) and PROJECT (default $ROOT/home/acme-api) override the defaults.
// A packaged build needs the beta channel (a `latest` build opens no debugging port). The raw PNGs land in OUT, two per
// shot (`<name>-light.png`, `<name>-dark.png`), at twice the CSS size. `SKIP_RUN=1` shoots again without sending the
// prompts (the sessions from an earlier run are still there).
import { mkdirSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"

const out = process.env.OUT ?? join(import.meta.dirname, "out", "real-readme")
const expand = (value) => value?.replace(/^~(?=\/)/, homedir())
const root = expand(process.env.ROOT)
const project = expand(process.env.PROJECT) ?? (root && join(root, "home", "acme-api"))
if (!project) throw new Error("ROOT=<the demo root> (or PROJECT=<the demo project's folder>) is required")
mkdirSync(out, { recursive: true })

const endpoint = process.env.CDP ?? "http://127.0.0.1:19611"
const browser = await chromium.connectOverCDP(endpoint)
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)

const size = (width, height) =>
  cdp.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 2, mobile: false })

const until = async (check, what, ms = 60000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const value = await Promise.resolve()
      .then(check)
      .catch(() => undefined)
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
  await page.waitForTimeout(3000)
}

const editor = page.locator('[data-component="composer-editor"]')
const place = page.getByRole("button", { name: "Where the session runs" })

// A new draft in the demo project. The place is the window's "last place", so it is set before the draft opens.
const draft = async () => {
  for (let attempt = 0; attempt < 3; attempt++) {
    await page.evaluate(
      (directory) => localStorage.setItem("molly.place.last", JSON.stringify({ server: "sidecar", directory })),
      project,
    )
    await page
      .getByRole("link", { name: "New session" })
      .or(page.getByRole("button", { name: "New session" }))
      .first()
      .click()
    await until(() => editor.isVisible(), "the composer")
    await page.waitForTimeout(800)
    if ((await place.innerText()).includes("acme-api")) return
    await page.reload()
    await page.waitForTimeout(3000)
  }
  throw new Error("the draft did not open in the demo project")
}

const mode = async (name) => {
  await page.getByRole("button", { name: "Permission mode" }).click()
  await page
    .getByRole("menuitemradio", { name: new RegExp(`^${name}`) })
    .or(page.getByRole("menuitem", { name: new RegExp(`^${name}`) }))
    .first()
    .click()
}

const send = async (text) => {
  await editor.click()
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
}

const open = async (title) => {
  await page.getByRole("link", { name: title }).first().click()
  await page.waitForTimeout(1200)
}

const settings = async (section) => {
  await page
    .getByRole("link", { name: "Settings", exact: true })
    .or(page.getByRole("button", { name: "Settings", exact: true }))
    .first()
    .click()
  await page.waitForTimeout(800)
  await page
    .getByRole("link", { name: section, exact: true })
    .or(page.getByRole("button", { name: section, exact: true }))
    .or(page.getByRole("tab", { name: section, exact: true }))
    .first()
    .click()
  await page.waitForTimeout(1200)
}

const leave = async () => {
  const back = page.getByText("Back to the app", { exact: true })
  if (await back.isVisible().catch(() => false)) await back.click()
  await page.waitForTimeout(600)
}

const snap = async (name, value) => {
  // No hover state or caret in the frame.
  await page.mouse.move(2, 2)
  await page.evaluate(() => document.activeElement instanceof HTMLElement && document.activeElement.blur())
  await page.waitForTimeout(500)
  const file = join(out, `${name}-${value}.png`)
  await page.screenshot({ path: file, scale: "device" })
  console.log(`shot ${file}`)
}

// The live background (Settings, Appearance, Background: a field of flickering characters with cats at the bottom) is
// on by default. In a still frame it reads as noise behind the content, so the shots run with it off, through the same
// setting a user would change.
const backgroundOff = async () => {
  await settings("Appearance")
  await page.getByText("Off", { exact: true }).first().click()
  await page.waitForTimeout(400)
  await leave()
}

// The debugging port may belong to another Molly. Nothing below changes a setting or localStorage until the window
// shows the demo's model or the demo project, so a wrong target is left as it was.
const demo = await until(
  async () =>
    (await page.getByText("Demo model", { exact: true }).first().isVisible()) ||
    (await page.getByText("acme-api", { exact: true }).first().isVisible()),
  "the demo window",
  15000,
).catch(() => false)
if (!demo) {
  console.error(`${endpoint} is not the demo app (no "Demo model", no acme-api in the window): nothing was changed`)
  process.exit(1)
}

await backgroundOff()

// 1. The conversations: a brain that splits the release into two sub-sessions, then the hero session.
if (process.env.SKIP_RUN !== "1") {
  await size(1440, 900)
  await scheme("light")
  await draft()
  await send("Prepare the 2.4 release: update the changelog and check the API docs in parallel.")
  await until(() => page.getByText(/ready for your review/).isVisible(), "the brain sums up both reports")

  await draft()
  await mode("Accept edits")
  await send("Add rate limiting to POST /login: 5 attempts per minute per IP. Cover it with a test.")
  await until(
    () => page.getByText(/a shared store such as Redis is the next step/).isVisible(),
    "the hero session finishes",
  )
}

// 2. The shots, in both schemes.
for (const value of ["light", "dark"]) {
  await size(1440, 900)
  await scheme(value)

  await open("Rate limit the login route")
  const group = page.getByText(/^Done in .* edits/).first()
  if ((await group.getAttribute("aria-expanded").catch(() => null)) !== "true") await group.click()
  await snap("hero", value)

  // The cards are smaller windows, so their text stays readable at half the README's width.
  await size(1200, 800)
  // One edit opened as a diff, scrolled so the turn reads from the agent's plan down.
  if (
    !(await page
      .getByText("const limit = rateLimit", { exact: false })
      .isVisible()
      .catch(() => false))
  )
    await page.getByText("src/routes/login.ts", { exact: true }).first().click()
  await page.waitForTimeout(500)
  await page
    .getByText(/^The route has no limit yet/)
    .first()
    .evaluate((element) => element.scrollIntoView({ block: "start" }))
  await snap("diff", value)

  await open("Prepare the 2.4 release")
  // The two session_start calls, open, so the card shows how the sub-sessions began.
  const calls = page.getByText(/^2 tool calls$/).first()
  if ((await calls.getAttribute("aria-expanded").catch(() => null)) !== "true") await calls.click()
  await snap("team", value)

  // The mode menu over the same finished session, where only prose sits behind it (the start screen would put the
  // mascot behind it, the hero session its open diff).
  await page.getByRole("button", { name: "Permission mode" }).click()
  await page.waitForTimeout(600)
  await snap("modes", value)
  await page.keyboard.press("Escape")

  await settings("Safety")
  await snap("safety", value)
  await settings("Models")
  await snap("models", value)
  await settings("Usage")
  await snap("usage", value)
  await leave()
}

await browser.close()
