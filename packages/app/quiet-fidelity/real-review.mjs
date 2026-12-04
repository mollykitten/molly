// Reviews and a terminal in the REAL desktop app (Electron over CDP), on the real server, no model needed:
//   1. a git project and a session of it; a file of the project is edited on disk;
//   2. the Changes tab shows the edit under "Working tree", and reverting the file puts it back on disk;
//   3. a terminal opened from the panel runs a command in the session's folder (it writes a file there), and its
//      environment holds no server password or address.
//
//   CDP=http://127.0.0.1:19333 node quiet-fidelity/real-review.mjs      (start the app as README.md says)
//   SHOTS=<dir> also writes screenshots of each step there. A packaged app has no dev server: APP_URL=oc://renderer/index.html
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { chromium } from "@playwright/test"

const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19333")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
await cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const shots = process.env.SHOTS
const shot = (name) => shots && (mkdirSync(shots, { recursive: true }), page.screenshot({ path: join(shots, `real-${name}.png`) }))

// The project is outside any temp directory, so the sandbox's "writes outside the worktree" rules are not in play.
const root = join(homedir(), "dev", "molly-smoke", "dd-review")
mkdirSync(root, { recursive: true })
const work = mkdtempSync(join(root, "real-review-"))
const git = (...args) => execFileSync("git", ["-c", "user.name=molly", "-c", "user.email=molly@example.com", ...args], { cwd: work })
const original = Array.from({ length: 10 }, (_, index) => `line ${index + 1}\n`).join("")

git("init", "-q")
writeFileSync(join(work, "a.txt"), original)
git("add", ".")
git("commit", "-qm", "init")

// The renderer reaches the server with the app's own credentials.
const created = await page.evaluate(async (directory) => {
  const api = performance.getEntriesByType("resource").map((entry) => entry.name).find((name) => /127\.0\.0\.1:\d+\/api/.test(name))
  const response = await fetch(`${new URL(api).origin}/api/session`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ location: { directory } }),
  })

  return { status: response.status, id: (await response.json()).data?.id }
}, work)
expect(created.status === 200 && !!created.id, `a session of the project is created (${created.id})`)

writeFileSync(join(work, "a.txt"), original.replace("line 2\n", "line 2 edited\n").replace("line 9\n", "line 9 edited\n"))

await page.goto(process.env.APP_URL ?? "http://localhost:5173/index.html")
await page.waitForTimeout(6000)

// The window restores its last route. A new session's screen lists the recent sessions, newest first.
if (!(await page.getByText("Untitled").count())) {
  await page.getByRole("button", { name: "New session" }).first().click()
  await page.waitForTimeout(2500)
}

await page.getByText("Untitled").first().click()
await page.waitForTimeout(2500)

const panel = page.getByRole("complementary", { name: "Review and files", exact: true })

if (!(await panel.count())) await page.locator('[data-quiet="inspectorToggle"]').click()
await panel.waitFor({ timeout: 15000 })

await panel.getByRole("button", { name: "Add tab", exact: true }).click()
await page.getByRole("button", { name: /^Changes/ }).click()

const changes = page.locator('[data-quiet="changes"]')
await changes.waitFor({ timeout: 15000 })
expect(true, "Changes opens from the panel's plus menu as a tab of its own")

// The session has no turns, so what the agent changed is empty; the working tree has the edit.
await changes.getByRole("button", { name: "Working tree", exact: true }).click()
const card = changes.locator('[data-quiet="changesCard"][data-path="a.txt"]')
await card.waitFor({ timeout: 15000 })
// The viewer draws into a shadow root; its rows are what the card counts.
await card.locator("[data-line]").nth(9).waitFor({ timeout: 15000 }).catch(() => {})
expect((await card.locator("[data-line]").count()) >= 10 && (await card.getByText("edited").count()) > 0, "the working tree's diff of the edited file is drawn")
expect((await card.innerText()).includes("2 changes") || (await card.locator('[data-quiet="changesBlocks"]').innerText()).includes("2 changes"), "the file has two separate changes")
await shot("changes")

// Reverting one change writes the file with that change taken out and the other kept.
await card.locator('[data-quiet="changesBlocks"]').click()
const rows = card.locator('[data-quiet="changesBlockList"] li')
await rows.first().getByRole("button", { name: "Revert change", exact: true }).click()
await rows.first().getByRole("button", { name: "Revert", exact: true }).click()
await page.waitForTimeout(2500)
const afterBlock = readFileSync(join(work, "a.txt"), "utf8")
expect(afterBlock.includes("line 2\n") && !afterBlock.includes("line 2 edited") && afterBlock.includes("line 9 edited"), "reverting one change leaves the other in the file on disk")

// Reverting the file puts the committed text back.
await card.getByRole("button", { name: "Revert file", exact: true }).click()
await shot("revert-ask")
await card.getByRole("button", { name: "Revert", exact: true }).last().click()
await page.waitForTimeout(2500)
expect(readFileSync(join(work, "a.txt"), "utf8") === original, "reverting the file puts the committed text back on disk")
expect((await changes.locator('[data-quiet="changesCard"]').count()) === 0, "the reverted file leaves the list")
await shot("revert-done")

// A terminal of the session, a real pty in its folder.
await panel.getByRole("button", { name: "Add tab", exact: true }).click()
await page.getByRole("button", { name: /^Terminal/ }).click()
const screen = page.locator('[data-component="terminal"] textarea').first()
await screen.waitFor({ state: "attached", timeout: 20000 })
await page.waitForTimeout(2500)
await screen.focus()
await page.keyboard.type("echo molly-terminal > from-terminal.txt && echo molly-echo")
await page.keyboard.press("Enter")
await page.waitForTimeout(2500)
expect(existsSync(join(work, "from-terminal.txt")) && readFileSync(join(work, "from-terminal.txt"), "utf8").trim() === "molly-terminal", "a command typed in the terminal ran in the session's folder")
// The terminal gets the server's environment, never the server's own password or address.
await page.keyboard.type("env | cut -d= -f1 | sort > env-names.txt")
await page.keyboard.press("Enter")
await page.waitForTimeout(2000)
const names = existsSync(join(work, "env-names.txt")) ? readFileSync(join(work, "env-names.txt"), "utf8").split("\n").filter(Boolean) : []
expect(names.length > 5 && !names.some((name) => /^OPENCODE_(SERVER_)?PASSWORD$|^OPENCODE_SERVER|^OPENCODE_(HOST|PORT|URL)$|^MOLLY_.*(PASSWORD|TOKEN|URL|PORT)/.test(name)), "the terminal's environment has no server password or address")
await shot("terminal")

// Leave nothing behind: the session and the project folder.
await page.evaluate(async (id) => {
  const api = performance.getEntriesByType("resource").map((entry) => entry.name).find((name) => /127\.0\.0\.1:\d+\/api/.test(name))

  await fetch(`${new URL(api).origin}/api/session/${id}`, { method: "DELETE" })
}, created.id)
rmSync(work, { recursive: true, force: true })
await browser.close()

if (failures.length) {
  console.log(`\n${failures.length} real-app review check(s) failed`)
  process.exit(1)
}

console.log("all real-app review checks passed")
