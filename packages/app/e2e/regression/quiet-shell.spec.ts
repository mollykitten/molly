import { expect, test } from "@playwright/test"
import { NO_PROVIDER, SERVER, provider, sessionHref } from "../utils/app"
import { expectSessionTitle } from "../utils/waits"
import { mockWorkspace, openDraft, type WorkspaceInput } from "../utils/workspace"

// molly's Quiet shell: the sidebar, the start screen and a new session, and the way into Settings.

const NAME = "QuietShell"

const sessions = [
  { id: "ses_quiet_first", title: "Fix the flaky build" },
  { id: "ses_quiet_second", title: "Write the release notes" },
]

const model = { id: "quiet-model", name: "Quiet Model" }

async function home(page: Parameters<typeof mockWorkspace>[0], input: Partial<WorkspaceInput> = {}) {
  await mockWorkspace(page, { name: NAME, sessions, provider: provider(model), ...input })
  await page.goto("/")
  await expect(page.locator('[data-quiet="sidebar"]')).toBeVisible()
}

test("Home lists the project with its session count and the recent sessions", async ({ page }) => {
  await home(page)

  const projects = page.locator('[data-quiet="projects"]')
  await expect(projects).toContainText(NAME)
  await expect(projects.locator(".qk-nav-meta")).toHaveText("2")

  const recent = page.locator('[data-quiet="recent"]').getByRole("link")
  await expect(recent).toHaveText(sessions.map((item) => item.title).toReversed())
  await expect(page.getByRole("heading", { name: "What are we doing today?" })).toBeVisible()
})

test("a recent session opens in the conversation, and the sidebar marks it", async ({ page }) => {
  await home(page)
  await page.locator('[data-quiet="recent"]').getByRole("link", { name: sessions[1]!.title, exact: true }).click()

  await expect(page).toHaveURL(sessionHref(sessions[1]!.id, SERVER))
  await expectSessionTitle(page, sessions[1]!.title)
  await expect(page.locator('[data-quiet="activeSession"]')).toHaveText(sessions[1]!.title)
})

test("without a connected model Home says so and leads to Providers", async ({ page }) => {
  await home(page, { provider: NO_PROVIDER })

  const note = page.locator('[data-quiet="noModel"]')
  await expect(note).toContainText("No model is connected")
  await note.locator('[data-quiet="noModelConnect"]').click()

  await expect(page.locator('[data-quiet="headerTitle"]')).toHaveText("Settings · Providers")
  await expect(page.locator('[data-quiet="navActive"]')).toHaveText("Providers")
})

test("New session opens a draft in the project", async ({ page }) => {
  await home(page)
  await page.locator('[data-quiet="newSession"]').click()

  await expect(page).toHaveURL(/\/new-session\?draftId=/)
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()
})

test("sending from a draft creates the session and posts the prompt to it", async ({ page }) => {
  const created: unknown[] = []
  const prompts: { sessionID: string; text: unknown }[] = []

  const draft = await openDraft(page, {
    name: NAME,
    provider: provider(model),
    createdSessionTitle: "Plan the migration",
    onSessionCreate: (body) => void created.push(body.location),
    onPrompt: (prompt) => prompts.push({ sessionID: prompt.sessionID, text: prompt.body.text }),
  })

  await draft.editor.fill("Plan the migration to Postgres")
  await page.keyboard.press("Enter")

  await expect.poll(() => created).toHaveLength(1)
  await expect.poll(() => prompts).toHaveLength(1)
  expect(prompts[0]?.text).toBe("Plan the migration to Postgres")
  await expect(page).toHaveURL(sessionHref(prompts[0]!.sessionID, SERVER))
  await expectSessionTitle(page, "Plan the migration")
})

test("Settings has its twelve pages, opens on Appearance, and Back returns to the app", async ({ page }) => {
  await home(page)
  await page.locator('[data-quiet="navSettings"]').click()

  const nav = page.locator('[data-quiet="settingsNav"]')
  await expect(nav.getByRole("link")).toHaveText([
    "Appearance",
    "Models",
    "Usage",
    "Environments",
    "Providers",
    "Forges",
    "Extensions",
    "Shortcuts",
    "Safety",
    "Developer",
    "Bench",
    "About",
    "Back to the app",
  ])
  await expect(page.locator('[data-quiet="navActive"]')).toHaveText("Appearance")

  for (const name of ["Models", "Usage", "Providers", "Safety", "About"])
    await test.step(name, async () => {
      await nav.getByRole("link", { name, exact: true }).click()
      await expect(page.locator('[data-quiet="navActive"]')).toHaveText(name)
      await expect(page.locator('[data-quiet="headerTitle"]')).toHaveText(`Settings · ${name}`)
    })

  await nav.getByRole("link", { name: "Back to the app", exact: true }).click()
  await expect(page.locator('[data-quiet="settingsNav"]')).toHaveCount(0)
  await expect(page.locator('[data-quiet="sidebar"]')).toBeVisible()
})
