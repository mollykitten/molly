// Worktrees on the REAL app and server, on a temporary git repository: a worktree is created through the server with a
// named branch, a session runs in it, and the UI shows it (sidebar, top bar, the place chip's list). Archiving the session
// offers to remove the worktree; keeping it removes nothing, removing it takes the folder off the disk and leaves the branch.
// Screenshots (1440x900, both themes) go to OUT (default ~/dev/molly-smoke/dd-worktrees/real).
//
//   Start the dev app as quiet-fidelity/README.md says, with a service port of its own when another dev app is running
//   (`{"port": 49411}` in $XDG_CONFIG_HOME/opencode/service-local.json), then:
//   CDP=http://127.0.0.1:19444 APP_URL=http://localhost:5174/index.html SERVICE_STATE=<state>/opencode/service-local.json \
//     node quiet-fidelity/real-worktree.mjs
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, unlinkSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, join } from "node:path"
import { chromium } from "@playwright/test"

const out = process.env.OUT ?? join(homedir(), "dev/molly-smoke/dd-worktrees/real")
mkdirSync(out, { recursive: true })
const work = mkdtempSync(join(homedir(), "dev/molly-smoke/dd-worktrees/repo-"))
const repo = realpathSync(work)

const registration = JSON.parse(readFileSync(process.env.SERVICE_STATE, "utf8"))
const auth = `Basic ${Buffer.from(`opencode:${registration.password}`).toString("base64")}`
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim()

const tag = Date.now().toString(36).slice(-4)
const MAIN = `Main checkout work ${tag}`
const TREE = `Fix the tunnel ${tag}`

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const api = async (method, path, body) => {
  const response = await fetch(`${registration.url}${path}`, {
    method,
    headers: { authorization: auth, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  if (!response.ok) throw new Error(`${method} ${path} -> ${response.status} ${text.slice(0, 300)}`)
  return text ? JSON.parse(text) : undefined
}

// 1. The repository and the server's view of it.
git(repo, "init", "-q", "-b", "main")
git(repo, "config", "user.email", "smoke@example.com")
git(repo, "config", "user.name", "Smoke")
execFileSync("sh", ["-c", "echo hello > README.md; echo .env > .gitignore"], { cwd: repo })
git(repo, "add", ".")
git(repo, "commit", "-q", "-m", "first")

const info = await api("GET", `/api/location?location%5Bdirectory%5D=${encodeURIComponent(repo)}`)
const projectID = info.project.id
expect(!!projectID && info.project.canonical === repo, "the server knows the temporary repository as a project")

// 2. A worktree with a named branch, made by the server.
const created = await api("POST", "/api/worktree", {
  projectID,
  from: info.project.canonical,
  newBranch: "fix/vpn-timeout",
  name: "fix-vpn-timeout",
})
const tree = realpathSync(created.directory)
expect(git(tree, "symbolic-ref", "--short", "HEAD") === "fix/vpn-timeout", "the worktree has the branch it was asked for, not a detached HEAD")
expect(tree.endsWith("fix-vpn-timeout"), "its folder is named after the branch")
expect(git(tree, "rev-parse", "HEAD") === git(repo, "rev-parse", "HEAD"), "the branch starts at the base's commit")
const listed = await api("GET", `/api/worktree?projectID=${projectID}`)
expect(listed.some((item) => item.directory === tree && item.strategy), "the server lists the worktree as one it manages")

// 3. Two sessions: one in the checkout, one in the worktree.
const make = async (title, directory) =>
  (await api("POST", "/api/session", { title, location: { directory } })).data ?? (await Promise.reject(new Error("no session")))
const inMain = await make(MAIN, repo)
// The session records the worktree it made, as the app does when it starts one: only recorded worktrees are offered.
const inTree = (
  await api("POST", "/api/session", {
    title: TREE,
    location: { directory: tree },
    metadata: { "molly.worktrees": [{ directory: tree, branch: "fix/vpn-timeout" }] },
  })
).data
expect(inMain.location.directory === repo && inTree.location.directory === tree, "sessions are created where they were asked to run")

// 4. The UI.
const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19444")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

// The window restores the route it last had (a session, the home screen, Settings), so right after a load the app is on
// a route of its own choosing and may still move. Nothing here sleeps for a guessed time: a step waits for the sidebar,
// then for the address to stay the same for a while, and the steps that follow go to the screen they need by a click.
const STABLE_MS = 1500
const settled = () =>
  page.evaluate(
    (quiet) =>
      new Promise((resolve) => {
        let last = location.href
        let since = performance.now()
        const tick = () => {
          if (location.href !== last) {
            last = location.href
            since = performance.now()
          }
          if (performance.now() - since >= quiet) return resolve(last)
          setTimeout(tick, 100)
        }
        tick()
      }),
    STABLE_MS,
  )

const reload = async (scheme) => {
  await page.evaluate(
    (scheme) => {
      localStorage.setItem("opencode-theme-id", "quiet")
      localStorage.setItem("opencode-color-scheme", scheme)
    },
    scheme,
  )
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
  await page.locator('[data-quiet="sidebar"]').first().waitFor({ timeout: 60000 })
  await settled()
}

const shot = (name, scheme) => page.screenshot({ path: join(out, `${name}.${scheme}.png`) })

// The home sidebar lists recent sessions, the session screen's sidebar groups them by project: both rows are links.
const openSession = async (title) => {
  const row = page.locator('[data-quiet="sidebar"] a', { hasText: title }).first()
  await row.waitFor({ timeout: 30000 })
  const before = page.url()
  await row.click()
  // Another session: the address moves to its route. The one the window restored: it stays, so the wait ends by itself.
  await page.waitForURL((url) => url.href !== before, { timeout: 3000 }).catch(() => undefined)
  await page.getByRole("textbox", { name: "Prompt" }).waitFor({ timeout: 30000 })
  await settled()
}

for (const scheme of ["dark", "light"]) {
  await reload(scheme)
  await page.locator('[data-quiet="sidebar"] a, [data-quiet="sidebar"] button', { hasText: TREE }).first().waitFor({ timeout: 30000 })
  await openSession(TREE)

  const row = (title) => page.locator('[data-quiet="sidebar"] a', { hasText: title }).first()
  expect((await row(TREE).locator('[data-quiet="sessionPlace"]').innerText()).trim() === "fix-vpn-timeout", `${scheme}: the worktree session has its folder name in the sidebar`)
  expect((await row(MAIN).locator('[data-quiet="sessionPlace"]').count()) === 0, `${scheme}: the checkout session has none`)

  await openSession(TREE)
  const header = await page.locator('[data-quiet="headerPlace"]').innerText().catch(() => "")
  expect(header.includes("fix/vpn-timeout"), `${scheme}: the top bar shows the branch (${header.trim()})`)
  await shot("session-in-worktree", scheme)

  await openSession(MAIN)
  expect((await page.locator('[data-quiet="headerPlace"]').count()) === 0, `${scheme}: a session in the checkout shows no worktree`)

  // The place chip of a new session in this project lists the worktree the server knows.
  await page.getByRole("button", { name: "New session" }).first().click()
  await page.locator('[data-quiet="sidebar"]').getByText(basename(repo), { exact: true }).first().click()
  await page.locator('[data-action="prompt-worktree"]').waitFor({ timeout: 30000 })
  await settled()
  // The last choice is remembered per project: start each run from the project's own folder.
  await page.locator('[data-action="prompt-worktree"]').click()
  await page.locator('[data-quiet="place-recent"]').filter({ hasText: basename(repo) }).first().click()
  await page.waitForTimeout(500)
  expect((await page.locator('[data-action="prompt-worktree"]').innerText()).includes(basename(repo)), `${scheme}: the project's own folder can be chosen, and the chip names it`)
  await shot("home-place-chip", scheme)
  await page.locator('[data-action="prompt-worktree"]').click()
  await shot("home-place-popover", scheme)
  await page.locator('[data-quiet="place-existing"]').click()
  expect((await page.locator('[data-quiet="existing-worktree"]').allInnerTexts()).some((text) => text.trim() === "fix-vpn-timeout"), `${scheme}: the existing-worktree list has the folder`)
  await shot("home-place-existing", scheme)
  await page.locator('[data-quiet="place-new"]').click()
  await page.locator('[data-quiet="place-base"]').click()
  await page.locator('[data-quiet="place-base-list"] [role="option"]').nth(1).waitFor({ timeout: 15000 }).catch(() => undefined)
  const bases = await page.locator('[data-quiet="place-base-list"] [role="option"]').allInnerTexts()
  expect(bases.some((text) => text.trim() === "main"), `${scheme}: the base list has the repo's branches (${bases.map((text) => text.trim()).join(", ")})`)
  await shot("home-place-new-worktree", scheme)
  await page.keyboard.press("Escape")
  await page.keyboard.press("Escape")
}

// 5. A file git ignores (a .env) keeps the worktree: removing it would delete the file without a word.
writeFileSync(join(tree, ".env"), "SECRET=1\n")
await reload("dark")
await openSession(TREE)
await page.getByRole("textbox", { name: "Prompt" }).click()
await page.keyboard.press("Meta+Shift+s")
await page.locator('[data-quiet="worktree-kept"]').waitFor({ timeout: 20000 })
const kept = await page.locator('[data-quiet="worktree-kept"]').innerText()
expect(kept.includes(".env"), `a worktree holding a .env stays and the dialog names it (${kept.replace(/\s+/g, " ").trim()})`)
expect((await page.locator('[data-quiet="worktree-remove"]').count()) === 0, "and offers no Remove button")
await shot("archive-kept-ignored", "dark")
await page.locator('[data-quiet="worktree-keep"]').click()
await page.waitForTimeout(800)
expect(existsSync(join(tree, ".env")), "the ignored file is still there")
unlinkSync(join(tree, ".env"))
await api("PATCH", `/api/session/${inTree.id}`, { archived: false })

// Archiving offers the worktree, once per session; keeping removes nothing.
await reload("dark")
await openSession(TREE)
await page.getByRole("textbox", { name: "Prompt" }).click()
await page.keyboard.press("Meta+Shift+s")
await page.locator('[data-quiet="worktree-keep"]').waitFor({ timeout: 20000 })
expect(true, "archiving the worktree session offers to remove its worktree")
await shot("archive-offer", "dark")
await page.locator('[data-quiet="worktree-keep"]').click()
await page.waitForTimeout(800)
expect(existsSync(tree), "keeping the worktree leaves its folder")

// The checkout's own session gets no offer.
await openSession(MAIN)
await page.getByRole("textbox", { name: "Prompt" }).click()
await page.keyboard.press("Meta+Shift+s")
await page.waitForTimeout(2500)
expect((await page.locator('[data-quiet="worktree-remove"]').count()) === 0, "archiving a session in the checkout offers nothing")

// Uncommitted work is never discarded unasked: the first removal is refused and the dialog says so.
writeFileSync(join(tree, "unsaved.txt"), "not committed\n")
await api("PATCH", `/api/session/${inTree.id}`, { archived: false })
await reload("dark")
await openSession(TREE)
await page.getByRole("textbox", { name: "Prompt" }).click()
await page.keyboard.press("Meta+Shift+s")
await page.locator('[data-quiet="worktree-remove"]').waitFor({ timeout: 20000 })
await page.locator('[data-quiet="worktree-remove"]').click()
// The moment the button turns into "discard", watch it: it must not be live yet, and the focus must already be on Keep.
const moment = await page.evaluate(
  () =>
    new Promise((resolve) => {
      const start = performance.now()
      const tick = () => {
        const button = document.querySelector('[data-quiet="worktree-remove"]')
        if (button && /discard/i.test(button.textContent ?? ""))
          return resolve({ disabled: button.disabled, onKeep: document.activeElement?.getAttribute("data-quiet") === "worktree-keep" })
        if (performance.now() - start > 10000) return resolve(null)
        requestAnimationFrame(tick)
      }
      tick()
    }),
)
expect(moment?.disabled === true, "the red button is not live in the moment it starts to mean discard")
expect(moment?.onKeep === true || (await page.evaluate(() => document.activeElement?.getAttribute("data-quiet") === "worktree-keep")), "focus moves to Keep, so Enter cannot reach the new meaning of the red button")
await page.waitForTimeout(3000)
expect(existsSync(tree) && existsSync(join(tree, "unsaved.txt")), "a worktree with uncommitted work is not removed by the first, unforced attempt")
const dirtyLabel = await page.locator('[data-quiet="worktree-remove"]').innerText()
expect(/discard/i.test(dirtyLabel), `the dialog asks again in other words (${dirtyLabel.trim()})`)
expect(await page.locator('[data-quiet="worktree-remove"]').isEnabled(), "then it is")
await shot("archive-dirty", "dark")
await page.locator('[data-quiet="worktree-keep"]').click()
await page.waitForTimeout(800)
expect(existsSync(join(tree, "unsaved.txt")), "keeping after the warning still leaves the work")
unlinkSync(join(tree, "unsaved.txt"))

// Removal: unarchive the worktree session, archive it again, and remove.
await api("PATCH", `/api/session/${inTree.id}`, { archived: false })
await reload("dark")
await openSession(TREE)
await page.getByRole("textbox", { name: "Prompt" }).click()
await page.keyboard.press("Meta+Shift+s")
await page.locator('[data-quiet="worktree-remove"]').waitFor({ timeout: 20000 })
await page.locator('[data-quiet="worktree-remove"]').click()
for (let waited = 0; existsSync(tree) && waited < 20000; waited += 250) await page.waitForTimeout(250)
expect(!existsSync(tree), "removing takes the worktree folder off the disk")
expect(git(repo, "branch", "--list", "fix/vpn-timeout").includes("fix/vpn-timeout"), "and the branch stays")
expect(!git(repo, "worktree", "list").includes("fix-vpn-timeout"), "git no longer lists the worktree")

await browser.close()
console.log(failures.length ? `\n${failures.length} failed` : "\nall ok")
process.exit(failures.length ? 1 : 0)
