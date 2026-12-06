// The first-run setup and the import from Claude Code on the REAL app and server, with a made-up home (never the real
// ~/.claude): the app is started with HOME=<fake home> and MOLLY_HOME=<fake molly home>, this script writes a Claude Code setup
// into the fake home, walks the setup through the UI, imports two agents, a skill and a server, and checks what the server
// wrote and what Settings shows. Screenshots of every step are written to OUT (default ~/dev/molly-smoke/onboarding/real).
//
//   ISO=$(mktemp -d); mkdir -p $ISO/{config,data,state,cache,userdata,home,molly-home}
//   HOME=$ISO/home MOLLY_HOME=$ISO/molly-home XDG_CONFIG_HOME=$ISO/config XDG_DATA_HOME=$ISO/data XDG_STATE_HOME=$ISO/state \
//   XDG_CACHE_HOME=$ISO/cache OPENCODE_CONFIG_DIR=$ISO/config/opencode OPENCODE_DISABLE_AUTOUPDATE=1 \
//   OPENCODE_DESKTOP_USER_DATA=$ISO/userdata OPENCODE_DESKTOP_REMOTE_DEBUGGING_PORT=19444 OPENCODE_DESKTOP_ISOLATED_SERVER=0 \
//     bun run dev:desktop &
//   CDP=http://127.0.0.1:19444 FAKE_HOME=$ISO/home MOLLY_HOME=$ISO/molly-home node quiet-fidelity/real-onboarding.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { dirname, join } from "node:path"
import { chromium } from "@playwright/test"

const fakeHome = process.env.FAKE_HOME
const mollyHome = process.env.MOLLY_HOME
if (!fakeHome || !mollyHome) throw new Error("FAKE_HOME and MOLLY_HOME name the isolated run's directories")
if (fakeHome === homedir() || mollyHome === join(homedir(), ".molly")) throw new Error("this check never runs on the real home")

const out = process.env.OUT ?? join(homedir(), "dev/molly-smoke/onboarding/real")
mkdirSync(out, { recursive: true })

const put = (file, text) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const claude = (name) => join(fakeHome, ".claude", name)
put(claude("CLAUDE.md"), "# My rules\nBe brief.\n")
put(claude("agents/finder.md"), "---\nname: finder\ndescription: Finds where things are.\ntools: Read, Grep\nmodel: haiku\n---\nFind things and report file and line.\n")
put(claude("agents/checker.md"), "---\nname: checker\ndescription: Checks a change.\nmodel: sonnet\n---\nCheck the change against the rules.\n")
put(claude("skills/deploy/SKILL.md"), "---\nname: deploy\ndescription: Ship a build to testers.\n---\nBuild, then share the link.\n")
put(join(fakeHome, ".claude.json"), JSON.stringify({ oauthAccount: { accessToken: "REAL-E2E-OAUTH-SECRET" }, mcpServers: { files: { command: "node", args: [join(dirname(new URL(import.meta.url).pathname), "../e2e/utils/fake-mcp-server.mjs")], env: { API_KEY: "REAL-E2E-ENV-SECRET" } } } }))

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19444")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
const shot = (name) => page.screenshot({ path: join(out, `${name}.png`) })

// A fresh MOLLY_HOME has no onboarding.json: the setup is over the app. A window that was open before the fixtures were
// written is reloaded so it starts from the server's answer.
await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
const overlay = page.locator('[data-quiet="onboarding"]')
await overlay.waitFor({ timeout: 60000 })
expect(true, "a fresh Molly opens the setup")
expect(!existsSync(join(mollyHome, "AGENTS.md")), "nothing was imported before the import screen was opened")

const step = (name) => page.locator(`[data-quiet="onboarding"] [data-step="${name}"]`)
const next = page.locator('[data-quiet="onboardingNext"]')
await step("welcome").waitFor()
await shot("01-welcome")
await next.click()
await step("models").waitFor()
await shot("02-models")
await next.click()
await step("folders").waitFor()
await shot("03-folders")
await next.click()
await step("permissions").waitFor()
await page.locator('[data-quiet="onboardingMode"][data-mode="accept-edits"]').click()
await shot("04-permissions")
await next.click()
await step("theme").waitFor()
await shot("05-theme")
await next.click()
await step("import").waitFor()

const panel = step("import").locator('[data-quiet="claudeImport"]')
await panel.waitFor()
await panel.locator('[data-quiet="importLoading"]').waitFor({ state: "detached", timeout: 30000 })
await shot("06-import-claude-md")
expect((await panel.locator('[data-quiet="importGo"]').isDisabled()), "nothing is ticked at first")

await panel.getByRole("tab", { name: /Agents/ }).click()
await panel.getByLabel("finder", { exact: true }).check()
await panel.getByLabel("checker", { exact: true }).check()
await shot("06-import-agents")
await panel.getByRole("tab", { name: /Skills/ }).click()
await panel.getByLabel("deploy", { exact: true }).check()
await panel.getByRole("tab", { name: /MCP servers/ }).click()
await panel.getByLabel("files", { exact: true }).check()
expect((await panel.locator('[data-quiet="importSecrets"]').first().innerText()).includes("API_KEY"), "the server names its secret")
expect(!(await panel.innerText()).includes("REAL-E2E-ENV-SECRET"), "the value of the secret is not on the screen")
await shot("06-import-mcp")
await panel.locator('[data-quiet="importGo"]').click()
await panel.locator('[data-quiet="importResult"]').waitFor({ timeout: 30000 })
expect((await panel.locator('[data-quiet="importDoneRow"]').count()) === 4, "four items were imported")
await shot("06-import-report")
await next.click()
await overlay.waitFor({ state: "detached" })
expect(existsSync(join(mollyHome, "onboarding.json")), "the server remembers the setup is done")

// What the server wrote.
expect(readFileSync(join(mollyHome, "agents/finder.md"), "utf8").includes("Find things and report file and line."), "the agent's text is in $MOLLY_HOME/agents")
// The server already lists a skill called `deploy` (it reads Claude's own skills folder in the fake home), so the default
// answer, Keep both, brings it in as `deploy-claude`. Either folder is the skill having arrived.
expect(
  existsSync(join(mollyHome, "skills/deploy/SKILL.md")) || existsSync(join(mollyHome, "skills/deploy-claude/SKILL.md")),
  "the skill is in $MOLLY_HOME/skills",
)
const servers = join(mollyHome, "mcp/servers.json")
expect((statSync(servers).mode & 0o777) === 0o600, "servers.json is private")
expect(JSON.parse(readFileSync(servers, "utf8")).servers.files?.environment?.API_KEY === "REAL-E2E-ENV-SECRET", "the secret reached the server's own file")
expect(readdirSync(join(mollyHome, "imports")).includes("claude.json"), "the import is recorded")
expect(readFileSync(claude("CLAUDE.md"), "utf8") === "# My rules\nBe brief.\n", "Claude's own files are untouched")

// Settings lists them.
await page.locator('[data-quiet="navSettings"]').click()
await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name: "Extensions", exact: true }).click()
await page.locator('[data-quiet="mcpSection"]').waitFor()
await page.waitForTimeout(2500)
expect((await page.locator('[data-quiet="mcpSection"]').innerText()).includes("files"), "Settings lists the server")
expect((await page.locator("body").innerText()).includes("deploy"), "Settings lists the skill")
await shot("07-extensions")

// Run the import again: the agents are in Molly, remembered with where they came from.
await page.getByRole("button", { name: "Import from Claude Code" }).click()
const again = page.locator('[data-quiet="claudeImport"]')
await again.locator('[data-quiet="importLoading"]').waitFor({ state: "detached", timeout: 30000 })
await again.getByRole("tab", { name: /Agents/ }).click()
const state = (name) => again.locator('[data-quiet="importRow"]').filter({ hasText: name }).locator('[data-quiet="importState"]').innerText()
expect((await state("finder")).includes("Already in Molly"), "an agent that was imported shows as already in Molly")
await shot("08-import-again")
await page.keyboard.press("Escape")

// About: run the setup again.
await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name: "About", exact: true }).click()
await page.locator('[data-quiet="runSetupAgain"]').click()
await overlay.waitFor({ timeout: 15000 })
expect(true, "Run setup again opens the setup")
await page.locator('[data-quiet="onboardingSkipAll"]').click()
await overlay.waitFor({ state: "detached" })

await browser.close()
if (failures.length) {
  console.log(`\n${failures.length} FAILED`)
  process.exit(1)
}
console.log("\nall ok")
