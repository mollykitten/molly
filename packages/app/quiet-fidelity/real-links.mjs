// Link a repo and Unlink on the REAL app and server, on temporary git repositories. The folder dialog is the system's and
// cannot be clicked from here, so the link goes in as the same `/link "<path>"` command the button sends (through the session
// command endpoint); the rest is the UI: the empty Repos section with its button, the row and its Unlink button, the chip,
// the approval gate (an unapproved `.molly/links.json` keeps everything out and says how to approve it). Screenshots go to
// OUT (default ~/dev/molly-smoke/dd-worktrees/real).
//
//   CDP=http://127.0.0.1:19444 APP_URL=http://localhost:5174/index.html SERVICE_STATE=<state>/opencode/service-local.json \
//     node quiet-fidelity/real-links.mjs
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"

const out = process.env.OUT ?? join(homedir(), "dev/molly-smoke/dd-worktrees/real")
mkdirSync(out, { recursive: true })
const root = join(homedir(), "dev/molly-smoke/dd-worktrees")

const registration = JSON.parse(readFileSync(process.env.SERVICE_STATE, "utf8"))
const auth = `Basic ${Buffer.from(`opencode:${registration.password}`).toString("base64")}`

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const api = async (method, path, body, allow = false) => {
  const response = await fetch(`${registration.url}${path}`, {
    method,
    headers: { authorization: auth, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  if (!response.ok && !allow) throw new Error(`${method} ${path} -> ${response.status} ${text.slice(0, 300)}`)
  return { status: response.status, body: text ? JSON.parse(text) : undefined }
}

const repo = (name) => {
  const dir = realpathSync(mkdtempSync(join(root, `${name}-`)))
  for (const args of [["init", "-q", "-b", "main"], ["config", "user.email", "smoke@example.com"], ["config", "user.name", "Smoke"]])
    execFileSync("git", args, { cwd: dir })
  writeFileSync(join(dir, "README.md"), "hello\n")
  execFileSync("git", ["add", "."], { cwd: dir })
  execFileSync("git", ["commit", "-q", "-m", "first"], { cwd: dir })

  return dir
}

const tag = Date.now().toString(36).slice(-4)
const TITLE = `Links ${tag}`
const home = repo("links-home")
const other = repo("links-other")

const created = (await api("POST", "/api/session", { title: TITLE, location: { directory: home } })).body.data
const command = (text) => api("POST", `/api/session/${created.id}/command`, { name: "link", text }, true)

const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19444")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

const open = async (scheme) => {
  await page.evaluate((scheme) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", scheme)
  }, scheme)
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
  await page.waitForTimeout(6000)
  // The window restores its last route: this session with the inspector open (no sidebar then), or Settings, or home.
  // The restored session may be another one with its inspector open, which hides the sidebar: close it.
  const toggle = page.locator('[data-quiet="inspectorToggle"][aria-pressed="true"]')
  if (await toggle.count()) {
    await toggle.click()
    await page.waitForTimeout(1500)
  }
  const here = async () => (await page.locator('[data-quiet="headerTitle"]').innerText().catch(() => "")).includes(TITLE)
  for (let attempt = 0; attempt < 3 && !(await here()) && !(await page.locator('[data-quiet="sidebar"] a', { hasText: TITLE }).count()); attempt++) {
    await page.keyboard.press("Escape")
    await page.waitForTimeout(2500)
  }
  if (!(await here())) {
    await page.locator('[data-quiet="sidebar"] a', { hasText: TITLE }).first().click()
    await page.waitForTimeout(2500)
  }
  if ((await page.locator('[data-quiet="inspectorToggle"]').getAttribute("aria-pressed")) !== "true") await page.locator('[data-quiet="inspectorToggle"]').click()
  await page.waitForTimeout(1500)
}

const shot = (name, scheme) => page.screenshot({ path: join(out, `${name}.${scheme}.png`) })

for (const scheme of ["dark", "light"]) {
  await open(scheme)
  await page.locator('[data-quiet="repos-empty"]').waitFor({ timeout: 20000 })
  expect(true, `${scheme}: with nothing linked the inspector shows an empty Repos section`)
  const button = page.locator('[data-quiet="repos"] [data-quiet="repos-link"]')
  expect((await button.count()) === 1 && (await button.isEnabled()), `${scheme}: it has a Link a repo button on the desktop app`)
  expect((await page.locator('[data-quiet="repos-chip"]').count()) === 0, `${scheme}: the header chip stays hidden at zero`)
  await shot("repos-empty", scheme)
}

// The command the button sends, then the UI follows the plugin's own event.
await open("dark")
const linked = await command(`"${other}"`)
expect(linked.status < 300, `/link "<path>" is accepted (${linked.status})`)
expect(existsSync(join(home, ".molly/links.json")), "the project file was written")
await page.locator('[data-quiet="repos-chip"]').waitFor({ timeout: 20000 })
expect(/\+1 repo/.test(await page.locator('[data-quiet="repos-chip"]').innerText()), "the header chip says +1 repo")
await page.locator('[data-quiet="repos-chip"] button').click()
await shot("repos-popover", "dark")
expect((await page.locator('[data-quiet="repos-popover"] [data-quiet="repos-link"]').count()) === 1, "the chip's popover has the Link a repo button")
expect((await page.locator('[data-quiet="repo-unlink"]').count()) >= 1, "each row has an Unlink button")
await page.keyboard.press("Escape")

await page.locator('[data-quiet="repos"] [data-quiet="repo-unlink"]').first().click()
await page.waitForTimeout(2500)
// Taking off the last link removes the project file, and its approval with it.
expect(!existsSync(join(home, ".molly/links.json")), "Unlink removes the repo, and the file with the last one")
expect((await page.locator('[data-quiet="repos-empty"]').count()) === 1, "and the section is empty again")

// The gate: a file the user has not approved keeps everything out, and a new link says so instead of slipping through.
mkdirSync(join(home, ".molly"), { recursive: true })
writeFileSync(join(home, ".molly/links.json"), JSON.stringify({ repos: [{ path: other, name: "handwritten" }] }, null, 2))
await page.waitForTimeout(500)
const refused = await command(`"${repo("links-third")}"`)
const refusedText = JSON.stringify(refused.body)
expect(refused.status >= 400 && /\/link trust/.test(refusedText), `a link next to an unapproved file is refused and says how to approve (${refused.status})`)
expect(!/Command did not/.test(refusedText), "the server's own words come back")
await open("dark")
await page.waitForTimeout(1500)
await shot("repos-unapproved", "dark")

await browser.close()
console.log(failures.length ? `\n${failures.length} failed` : "\nall ok")
process.exit(failures.length ? 1 : 0)
