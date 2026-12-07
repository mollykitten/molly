// A sub-session takes its parent's environment, on the REAL app, server and sandbox, on temporary git repositories. A saved
// environment (a main folder with a worktree, one extra repository with its own worktree, one extra plain folder) starts a
// real session through the UI; a scripted model then makes that session call `session_start`. The sub-session must get a
// worktree of its own for the extra repository and nothing of the plain folder, be bound to those worktrees only, show the
// environment in the Inspector, and take every worktree back through its own archive dialog.
//
// The app has to run under an isolated home (`script/molly-smoke-launch.sh <root> --app <Molly Beta.app>` with
// OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT), with the mock model as its provider and onboarding done; see the header of
// `real-environments.mjs` for the shape. The script starts the mock itself, after it has made the repositories.
//
//   CDP=http://127.0.0.1:19477 APP_URL=<the app's url> SERVICE_STATE=<home>/.local/state/opencode/service-local.json \
//   MOLLY_HOME=<home>/.molly MOCK_PORT=4011 OUT=<dir> REPOS=<dir outside any temp folder> node quiet-fidelity/real-subenv.mjs
import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const here = fileURLToPath(new URL(".", import.meta.url))
const root = process.env.REPOS ?? join(homedir(), "dev/molly-smoke/sub-env/repos")
const out = process.env.OUT ?? join(homedir(), "dev/molly-smoke/sub-env/after")
mkdirSync(out, { recursive: true })
mkdirSync(root, { recursive: true })

const registration = JSON.parse(readFileSync(process.env.SERVICE_STATE, "utf8"))
const auth = `Basic ${Buffer.from(`opencode:${registration.password}`).toString("base64")}`
const mollyHome = process.env.MOLLY_HOME
if (!mollyHome || mollyHome === join(homedir(), ".molly")) throw new Error("MOLLY_HOME must name the isolated run's directory, never the real one")

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const call = async (method, path, body, allow = false) => {
  const response = await fetch(`${registration.url}${path}`, {
    method,
    headers: { authorization: auth, "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  })
  const text = await response.text()
  if (!response.ok && !allow) throw new Error(`${method} ${path} -> ${response.status} ${text.slice(0, 300)}`)
  return { status: response.status, body: text ? JSON.parse(text) : undefined }
}

const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim()

const repo = (name) => {
  const dir = realpathSync(mkdtempSync(join(root, `${name}-`)))
  for (const args of [["init", "-q", "-b", "main"], ["config", "user.email", "smoke@example.com"], ["config", "user.name", "Smoke"]]) git(dir, ...args)
  // The repository's name in its first commit: two repositories made in the same second must not share a root commit (a project is that hash).
  execFileSync("sh", ["-c", `echo ${name} > README.md`], { cwd: dir })
  git(dir, "add", ".")
  git(dir, "commit", "-q", "-m", "first")
  return dir
}
const folder = (name) => realpathSync(mkdtempSync(join(root, `${name}-`)))

// 1. The main folder, an extra repository (gets a worktree) and a plain extra folder (cannot be copied).
const main = repo("sub-main")
const core = repo("sub-core")
const box = folder("sub-box")
const tag = Date.now().toString(36).slice(-4)
const NAME = `acme-kit ${tag}`

// 2. The scripted model: the first turn of "Start a worker" calls session_start, with a worktree of its own.
const mock = spawn("node", [join(here, "../../../script/molly-mock-model.mjs"), process.env.MOCK_PORT ?? "4011"], {
  env: {
    ...process.env,
    MOLLY_MOCK_WHEN: "Start a worker",
    MOLLY_MOCK_TOOL: JSON.stringify({
      name: "session_start",
      args: { title: "Write the docs", name: "docs", prompt: "Write the docs.", initiation: "user_asked", use_worktree: true },
    }),
  },
  stdio: ["ignore", "inherit", "inherit"],
})
process.on("exit", () => mock.kill())

// 3. The environment, saved through the server's RPC (what the Settings page does).
const rpc = (method, input) =>
  call("POST", `/api/rpc/molly.environments/${method}?location%5Bdirectory%5D=${encodeURIComponent(main)}`, { input })
await call("POST", "/api/session", { title: `Anchor ${tag}`, location: { directory: main } })
let ready = false
for (let tries = 0; tries < 30 && !ready; tries++) {
  ready = (await rpc("list", {}).then(() => true, () => false)) || (await new Promise((resolve) => setTimeout(() => resolve(false), 1000)))
}
const saved = (
  await rpc("save", {
    environment: {
      name: NAME,
      target: { kind: "local", cwd: main, additionalFolders: [core, box], folderSettings: { [core]: { worktree: true, branch: "main" } } },
      settings: { worktree: true, branch: "main" },
    },
  })
).body.output
expect(!!saved?.id, `the environment is saved (${NAME})`)

const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19477")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
const shot = (name, scheme) => page.screenshot({ path: join(out, `${name}.${scheme}.png`) })

const reload = async (scheme) => {
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html").catch(() => undefined)
  await page.evaluate((scheme) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", scheme)
  }, scheme)
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
  await page.waitForTimeout(6000)
  for (let attempt = 0; attempt < 3 && !(await page.locator('[data-quiet="sidebar"]').count()); attempt++) {
    await page.keyboard.press("Escape")
    await page.waitForTimeout(2500)
  }
}

// 4. Start the parent in the environment through the UI and ask for a worker.
await reload("dark")
await page.getByRole("button", { name: "New session" }).first().click()
await page.waitForTimeout(1500)
await page.locator('[data-quiet="sidebar"]').getByText(main.split("/").at(-1), { exact: true }).first().click()
await page.waitForTimeout(2500)
await page.locator('[data-action="prompt-worktree"]').click()
await page.locator(`[data-quiet="env-row"][data-env="${saved.id}"]`).click()
await page.locator('[data-component="composer-editor"]').click()
await page.keyboard.type("Start a worker for the docs")
await page.locator('[data-action="composer-submit"]').click()

const sessions = async () => (await call("GET", "/api/session?limit=100&order=desc")).body.data
const linkOf = (item) => item.metadata?.["molly.subsession"]
let parent
let child
for (let tries = 0; tries < 80 && !child; tries++) {
  await page.waitForTimeout(1500)
  const list = await sessions()
  child = list.find((item) => linkOf(item)?.sessionID === item.id)
  parent = child && list.find((item) => item.id === linkOf(child).parentID)
}
expect(!!child && !!parent, "the brain started a sub-session")

if (child && parent) {
  const link = linkOf(child)
  const treeMain = realpathSync(child.location.directory)
  const bindingOf = (id) => {
    const file = join(mollyHome, "sandbox", "sessions", `${id}.json`)
    return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")).folders : undefined
  }

  // The parent's own worktrees and binding, and the child's.
  const parentBinding = bindingOf(parent.id) ?? []
  const childBinding = bindingOf(child.id) ?? []
  expect(parentBinding.length === 2 && parentBinding.includes(box), `the parent is bound to its extra worktree and the plain folder (${parentBinding.length})`)
  expect(childBinding.length === 1, `the child is bound to one folder (${childBinding.join(", ")})`)
  expect(childBinding.every((dir) => !parentBinding.includes(dir)) && !childBinding.includes(box), "none of the child's folders is one of the parent's, and the plain folder is not among them")
  expect(realpathSync(child.location.directory) !== realpathSync(parent.location.directory), "the child works in a worktree of its own")
  expect(git(treeMain, "symbolic-ref", "--short", "HEAD") === link.branch, `the child's main worktree is on ${link.branch}`)
  const copied = link.environment?.folders?.find((item) => item.own)
  expect(!!copied && git(realpathSync(copied.directory), "symbolic-ref", "--short", "HEAD") === link.branch, "the extra repository got a worktree on the same branch")
  expect(link.environment?.name === NAME, `the link names the parent's environment (${link.environment?.name})`)
  expect(link.environment?.skipped?.length === 1, "the plain folder is recorded as not copied")
  const recorded = child.metadata?.["molly.worktrees"] ?? []
  expect(recorded.length === 2, `both worktrees are recorded for the archive dialog (${recorded.length})`)

  // Open the sub-session from the sidebar and look at its Inspector.
  await page.waitForTimeout(1500)
  const nested = page.getByRole("group", { name: /^Sub-sessions of/ }).getByRole("link").first()
  await nested.click()
  await page.waitForTimeout(2500)
  const toggle = page.locator('[data-quiet="inspectorToggle"]')
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click()
  await page.locator('[data-quiet="folders"]').waitFor({ timeout: 30000 })
  const text = await page.locator('[data-quiet="inspector"]').innerText().catch(() => page.locator("body").innerText())
  expect(/Started by/.test(text), "the Inspector says who started the sub-session")
  expect(text.includes(NAME), "and names the environment")
  expect(/Worktrees\s+Its own/.test(text.replace(/\n+/g, " ")), "and says its worktrees are its own")
  expect(/Not copied, not a git repository/.test(text), "and says which folder was not copied")
  const names = await page.locator('[data-quiet="folders"] [data-state]').allInnerTexts()
  expect(names.length === 2, `the Folders section lists its two folders (${names.map((value) => value.replace(/\s+/g, " ")).join(" | ")})`)
  // The panel slides in: a picture taken at once shows it half way.
  await page.waitForTimeout(1500)
  await shot("child-inspector", "dark")
  // The other scheme on the same screen: the route stays, so the sub-session is still the one open.
  await page.evaluate(() => localStorage.setItem("opencode-color-scheme", "light"))
  await page.reload()
  await page.waitForTimeout(6000)
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click()
  await page.locator('[data-quiet="folders"]').waitFor({ timeout: 30000 })
  await page.waitForTimeout(1500)
  await shot("child-inspector", "light")

  // Archive the sub-session: both of its worktrees are offered, and taken back; the parent's are not touched.
  await page.getByRole("textbox", { name: "Prompt" }).click()
  await page.keyboard.press("Meta+Shift+s")
  await page.locator('[data-quiet="worktree-remove"]').waitFor({ timeout: 20000 })
  await shot("child-archive", "light")
  await page.locator('[data-quiet="worktree-remove"]').click()
  await page.waitForTimeout(5000)
  expect(!existsSync(treeMain) && !(copied && existsSync(copied.directory)), "archiving took both of the child's worktrees back")
  expect(existsSync(realpathSync(parent.location.directory)) && parentBinding.every((dir) => existsSync(dir)), "the parent's worktrees are untouched")
  // Archiving keeps what holds a sub-session (its binding, its family record, its links entry); deleting it takes them back.
  const familyFile = join(mollyHome, "sandbox", "family", `${child.id}.json`)
  const family = existsSync(familyFile) ? JSON.parse(readFileSync(familyFile, "utf8")) : undefined
  expect(family?.parent === parent.id, "the server recorded the family of the sub-session (its parent)")
  expect(
    [parent.location.directory, ...parentBinding].every((dir) => family?.keepOut?.some((kept) => realpathSync(kept) === realpathSync(dir))),
    "and the parent's directory and extra folders as the places the child keeps out of",
  )
  expect(bindingOf(child.id) !== undefined, "the archived child is still bound to its worktrees")
  const inheritFile = join(mollyHome, "links", "inherit.json")
  expect(existsSync(inheritFile) && readFileSync(inheritFile, "utf8").includes(child.location.directory), "and still takes the parent's links")
  await call("DELETE", `/api/session/${child.id}`, undefined, true)
  await page.waitForTimeout(3000)
  expect(bindingOf(child.id) === undefined, "deleting the child takes its binding back")
  expect(!existsSync(familyFile), "and its family record")
  const inherit = existsSync(inheritFile) ? readFileSync(inheritFile, "utf8") : ""
  expect(!inherit.includes(child.location.directory), "and its links entry")
}

await browser.close()
mock.kill()
console.log(failures.length ? `\n${failures.length} failed` : "\nall ok")
process.exit(failures.length ? 1 : 0)
