// Environments on the REAL app, server and sandbox, on temporary git repositories. A saved environment (main folder with a
// worktree, one extra repository with its own worktree, one extra plain folder) starts a real session through the UI; a
// scripted model then runs one shell command in it, which must be able to write in the extra folders and nowhere beside
// them. Then the header, the Inspector, and the archive offer (both worktrees, taken back).
//
// The app has to be running under an isolated MOLLY_HOME with the mock model as its provider (see the setup in
// quiet-fidelity/README.md and `script/molly-mock-model.mjs`): this script starts the mock itself, after it has made the
// repositories whose paths the scripted command names.
//
//   CDP=http://127.0.0.1:19555 APP_URL=http://localhost:5174/index.html \
//   SERVICE_STATE=<state>/opencode/service-local.json MOLLY_HOME=<iso>/molly-home MOCK_PORT=4011 \
//     node quiet-fidelity/real-environments.mjs
import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const here = fileURLToPath(new URL(".", import.meta.url))
const out = process.env.OUT ?? join(homedir(), "dev/molly-smoke/dd-worktrees/real")
const root = join(homedir(), "dev/molly-smoke/dd-worktrees")
mkdirSync(out, { recursive: true })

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
  execFileSync("sh", ["-c", "echo hello > README.md"], { cwd: dir })
  git(dir, "add", ".")
  git(dir, "commit", "-q", "-m", "first")
  return dir
}

const folder = (name) => realpathSync(mkdtempSync(join(root, `${name}-`)))

// 1. Repositories: the main folder, an extra repository (gets a worktree) and a plain extra folder, and one beside them.
const main = repo("env-main")
const core = repo("env-core")
const box = folder("env-box")
const beside = folder("env-beside")
const tag = Date.now().toString(36).slice(-4)
const NAME = `acme-kit ${tag}`

// 2. The scripted model: one shell command, the paths computed from the repositories.
const command = [
  `T=$(git -C '${core}' worktree list --porcelain | sed -n 's/^worktree //p' | grep -v '^${core}$' | head -1)`,
  `echo in > "$T/written.txt"`,
  `echo in > '${box}/written.txt'`,
  `echo out > '${beside}/written.txt'`,
  `echo done`,
].join("; ")
const mock = spawn("node", [join(here, "../../../script/molly-mock-model.mjs"), process.env.MOCK_PORT ?? "4011"], {
  env: { ...process.env, MOLLY_MOCK_SHELL: command },
  stdio: ["ignore", "inherit", "inherit"],
})
process.on("exit", () => mock.kill())

// 3. The environment, saved through the server's RPC (what the Settings page does), and a session in the main folder so
// the project is known to the app.
const rpc = (method, input) =>
  call("POST", `/api/rpc/molly.environments/${method}?location%5Bdirectory%5D=${encodeURIComponent(main)}`, { input })
// A location's plugins start when it is first opened: the anchor session opens it, and the call waits for them.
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

const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19444")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
const shot = (name, scheme) => page.screenshot({ path: join(out, `${name}.${scheme}.png`) })

const reload = async (scheme) => {
  // A window left on an error page cannot touch localStorage: load the app first.
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html").catch(() => undefined)
  await page.evaluate((scheme) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", scheme)
  }, scheme)
  await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
  await page.waitForTimeout(6000)
  const toggle = page.locator('[data-quiet="inspectorToggle"][aria-pressed="true"]')
  if (await toggle.count()) {
    await toggle.click()
    await page.waitForTimeout(1500)
  }
  for (let attempt = 0; attempt < 3 && !(await page.locator('[data-quiet="sidebar"]').count()); attempt++) {
    await page.keyboard.press("Escape")
    await page.waitForTimeout(2500)
  }
}

// 4. The picker, in both themes.
for (const scheme of ["dark", "light"]) {
  await reload(scheme)
  await page.getByRole("button", { name: "New session" }).first().click()
  await page.waitForTimeout(1500)
  await page.locator('[data-quiet="sidebar"]').getByText(main.split("/").at(-1), { exact: true }).first().click()
  await page.waitForTimeout(2500)
  await page.locator('[data-action="prompt-worktree"]').click()
  await page.locator('[data-quiet="env-row"]').first().waitFor({ timeout: 20000 })
  const rows = await page.locator('[data-quiet="env-row"]').allInnerTexts()
  const repo = main.split("/").at(-1)
  expect(rows.some((row) => row.includes(NAME) && row.includes(repo)), `${scheme}: the picker lists ${NAME} with its repository ${repo} (${rows.map((row) => row.replace(/\s+/g, " ")).join(" | ")})`)
  await shot("env-picker", scheme)
  await page.locator(`[data-quiet="env-row"][data-env="${saved.id}"]`).click()
  await page.waitForTimeout(500)
  expect((await page.locator('[data-action="prompt-worktree"]').innerText()).includes(NAME), `${scheme}: the chip names the environment`)
  await page.locator('[data-action="prompt-worktree"]').click()
  await shot("env-picker-chosen", scheme)
  await page.keyboard.press("Escape")
}

// 5. Start a real session in it (dark): the prompt names the branch, the mock model runs the command.
await reload("dark")
await page.getByRole("button", { name: "New session" }).first().click()
await page.waitForTimeout(1500)
await page.locator('[data-quiet="sidebar"]').getByText(main.split("/").at(-1), { exact: true }).first().click()
await page.waitForTimeout(2500)
await page.locator('[data-action="prompt-worktree"]').click()
await page.locator(`[data-quiet="env-row"][data-env="${saved.id}"]`).click()
await page.locator('[data-component="composer-editor"]').click()
await page.keyboard.type("Fix the tunnel timeout")
await page.locator('[data-action="composer-submit"]').click()

let session
for (let tries = 0; tries < 60 && !session; tries++) {
  await page.waitForTimeout(1500)
  const list = (await call("GET", "/api/session?limit=50&order=desc")).body.data
  session = list.find((item) => item.location.directory !== main && item.location.directory.includes("fix-tunnel-timeout"))
}
expect(!!session, "the session was created in a worktree named after the task")

if (session) {
  const treeMain = realpathSync(session.location.directory)
  expect(git(treeMain, "symbolic-ref", "--short", "HEAD") === "molly/fix-tunnel-timeout", `the main folder's worktree is on molly/fix-tunnel-timeout (${git(treeMain, "symbolic-ref", "--short", "HEAD")})`)

  const trees = git(core, "worktree", "list", "--porcelain").split("\n").filter((line) => line.startsWith("worktree ")).map((line) => line.slice(9))
  const treeCore = trees.find((dir) => dir !== core)
  expect(!!treeCore && git(treeCore, "symbolic-ref", "--short", "HEAD") === "molly/fix-tunnel-timeout", "the extra repository got a worktree on the same branch")
  expect(existsSync(box) && !existsSync(join(box, ".git")), "the plain extra folder is used as it is")

  const binding = JSON.parse(readFileSync(join(mollyHome, "sandbox", "sessions", `${session.id}.json`), "utf8"))
  expect(binding.folders.length === 2 && binding.folders.includes(realpathSync(treeCore)) && binding.folders.includes(box), "the sandbox binding names the extra worktree and the plain folder")

  // The scripted shell command ran in the sandbox: wrote in the extra folders, was stopped beside them.
  for (let tries = 0; tries < 40 && !existsSync(join(box, "written.txt")); tries++) await page.waitForTimeout(1500)
  expect(existsSync(join(treeCore, "written.txt")), "the session could write in the extra repository's worktree")
  expect(existsSync(join(box, "written.txt")), "and in the plain extra folder")
  expect(!existsSync(join(beside, "written.txt")), "and not in a folder beside them")

  // The header and the Inspector.
  await page.waitForTimeout(2000)
  const header = await page.locator('[data-quiet="headerFolders"]').innerText().catch(() => "")
  expect(/\+2/.test(header), `the top bar says +2 (${header.trim()})`)
  await shot("env-session", "dark")
  const toggle = page.locator('[data-quiet="inspectorToggle"]')
  if ((await toggle.getAttribute("aria-pressed")) !== "true") await toggle.click()
  await page.locator('[data-quiet="folders"]').waitFor({ timeout: 20000 })
  const names = await page.locator('[data-quiet="folders"] [data-state]').allInnerTexts()
  expect(names.length === 3 && names.every((text) => text.includes("molly/fix-tunnel-timeout") || text.includes("env-box")), `the Inspector lists 3 folders with their branches (${names.map((text) => text.replace(/\s+/g, " ")).join(" | ")})`)
  await shot("env-inspector", "dark")
  await toggle.click()

  // Archive: both worktrees are offered, and taken back.
  await page.getByRole("textbox", { name: "Prompt" }).click()
  await page.keyboard.press("Meta+Shift+s")
  await page.locator('[data-quiet="worktree-remove"]').waitFor({ timeout: 20000 })
  expect((await page.getByText("Remove this session's worktrees?").count()) === 1, "archiving offers both worktrees")
  await shot("env-archive", "dark")
  await page.locator('[data-quiet="worktree-remove"]').click()
  await page.waitForTimeout(4000)
  // The session wrote a file in the extra repository's worktree: that one holds uncommitted work, so it is not removed
  // by the plain attempt; the clean one is, and the dialog asks again in other words.
  expect(!existsSync(treeMain) && existsSync(treeCore), "the clean worktree is gone, the one with uncommitted work is kept")
  const again = await page.locator('[data-quiet="worktree-remove"]').innerText()
  expect(/discard/i.test(again), `the dialog asks again for the folder with changes (${again.trim()})`)
  await shot("env-archive-dirty", "dark")
  await page.locator('[data-quiet="worktree-remove"]').click()
  await page.waitForTimeout(4000)
  expect(!existsSync(treeMain) && !existsSync(treeCore), "after the second, explicit confirmation both worktrees are gone")
  expect(git(main, "branch", "--list", "molly/fix-tunnel-timeout").includes("molly/fix-tunnel-timeout"), "and the branches stay")
  expect(existsSync(box), "the plain extra folder is untouched")
}

await browser.close()
mock.kill()
console.log(failures.length ? `\n${failures.length} failed` : "\nall ok")
process.exit(failures.length ? 1 : 0)
