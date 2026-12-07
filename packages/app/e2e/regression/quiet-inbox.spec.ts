import { expect, test, type Page } from "@playwright/test"
import { provider } from "../utils/app"
import { fakeSidebar } from "../utils/sidebar"
import { expectSessionTitle } from "../utils/waits"
import { mockWorkspace } from "../utils/workspace"

// The Inbox screen on the app's own data: a session that asks for a permission, one at work, and a result the board store
// kept. The sidebar's Inbox opens it, the rows open their sessions, and Dismiss goes to the store. The mock publishes no
// `changed` event, so a dismissed row stays until the next read; the test checks the call, not the list.

const ROOT = "/Users/molly/dev"

const directory = `${ROOT}/molly`

const projectID = "proj_molly"

const sessions = [
  { id: "ses_inbox_ask", title: "Clean the build folder" },
  { id: "ses_inbox_run", title: "Fix the flaky reconnect test" },
  { id: "ses_inbox_idle", title: "Read the release notes" },
].map((item, index) => ({
  ...item,
  directory,
  projectID,
  time: { created: 1_700_000_000_000 + index * 60_000, updated: 1_700_000_000_000 + index * 60_000 },
}))

const request = {
  id: "perm_inbox",
  sessionID: sessions[0]!.id,
  action: "shell",
  resources: ["rm -rf dist"],
  metadata: { input: { command: "rm -rf dist" } },
  save: [],
}

const result = {
  id: "res_1",
  key: "auto_1:3",
  title: "Ticket triage: 14 handled, 2 need a reply",
  source: "Shift ticket triage · 09:12",
  project: "molly",
  body: "Two clients wrote again after the first answer.",
  time: 1_700_000_500_000,
  read: false,
}

const sidebarRpc = fakeSidebar({}).rpc

async function open(page: Page) {
  const calls: string[] = []
  let stored: (typeof result)[] = [result]

  await mockWorkspace(page, {
    name: "molly",
    directory,
    project: { id: projectID, name: "molly" },
    provider: provider(),
    sessions,
    pageMessages: () => ({ items: [] }),
    sessionStatus: () => ({ [sessions[1]!.id]: { type: "busy" } }),
    permissions: [request],
    sessionPermissions: { [sessions[0]!.id]: [request] },
    rpc: (call) => {
      if (call.rpcID === "molly.onboarding" && call.method === "get") return { done: true, at: 1 }

      if (call.rpcID === "molly.board") {
        calls.push(call.method)

        if (call.method === "ideas.list") return []

        if (call.method === "inbox.list") return stored

        if (call.method === "inbox.dismiss") {
          stored = []

          return { removed: true }
        }

        return null
      }

      return sidebarRpc(call)
    },
    seed: { tabs: [] },
  })

  return { calls }
}

const root = (page: Page) => page.locator('[data-quiet="root"]')

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
})

test("the sidebar's Inbox opens the screen with what waits, what runs and what the automations brought", async ({ page }) => {
  await open(page)
  await page.goto("/")
  await page.locator('[data-quiet="navInbox"]').click()
  await expect(root(page)).toHaveAttribute("data-screen", "inbox")

  const waiting = page.locator('[data-quiet="inboxWaiting"] [data-qk-roving]')
  await expect(waiting).toHaveCount(1)
  await expect(waiting.first()).toContainText(sessions[0]!.title)
  await expect(waiting.first()).toContainText("Needs approval")
  await expect(waiting.first()).toContainText("rm -rf dist")

  const working = page.locator('[data-quiet="inboxWorking"] [data-qk-roving]')
  await expect(working).toHaveCount(1)
  await expect(working.first()).toContainText(sessions[1]!.title)

  // The idle session is in neither list.
  await expect(page.locator('[data-quiet="inboxPage"]')).not.toContainText(sessions[2]!.title)

  const results = page.locator('[data-quiet="inboxResults"] [data-qk-roving]')
  await expect(results).toHaveCount(1)
  await expect(results.first()).toContainText(result.title)
})

test("Enter on a waiting row opens its session", async ({ page }) => {
  await open(page)
  await page.goto("/inbox")

  const row = page.locator('[data-quiet="inboxWaiting"] [data-qk-roving]').first()
  await expect(row).toBeVisible()
  await row.focus()
  await page.keyboard.press("Enter")
  await expectSessionTitle(page, sessions[0]!.title)
})

test("Dismiss on a result asks the store and opens nothing", async ({ page }) => {
  const { calls } = await open(page)
  await page.goto("/inbox")

  const results = page.locator('[data-quiet="inboxResults"] [data-qk-roving]')
  await expect(results).toHaveCount(1)
  await results.first().getByRole("button", { name: "Dismiss" }).click()
  await expect.poll(() => calls).toContain("inbox.dismiss")
  await expect(root(page)).toHaveAttribute("data-screen", "inbox")
})
