import { expect, test, type Page } from "@playwright/test"
import type { Schema } from "effect"
import { SERVER, project, sessionHref } from "../utils/app"
import { mockWorkspace, newSessionPlace, newSessionWorktree, openDraft } from "../utils/workspace"
import { expectSessionTitle } from "../utils/waits"

// The one place picker on molly's Quiet start screen: the chip names the folder the session runs in, and its popover
// lists the recent projects, the worktree choices of the chosen one and what it takes of the project's settings.
// Choosing another project moves the draft there, so the server files the session under that project. The last place is
// kept for the next new session. The sidebar grouping itself is upstream's and is not mocked here.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const alpha = "C:/OpenCode/Alpha"

const beta = "C:/OpenCode/Beta"

const betaTree = "C:/OpenCode/Beta/wt/fix-login"

const projects = [
  project({ id: "proj_alpha", directory: alpha, name: "Alpha" }),
  { ...project({ id: "proj_beta", directory: beta, name: "Beta" }), sandboxes: [betaTree] },
]

const submit = (page: Page) => page.locator('[data-action="composer-submit"]')

const recent = (page: Page, text: string) =>
  newSessionPlace(page).locator('[data-quiet="place-recent"]').filter({ hasText: text })

test("another project moves the draft there, and the session starts in that project", async ({
  page,
}) => {
  const creates: Schema.JsonObject[] = []

  const draft = await openDraft(page, {
    name: "Alpha",
    directory: alpha,
    projects,
    onSessionCreate: (body) => void creates.push(body),
  })

  await expect(newSessionWorktree(page)).toContainText("Alpha")
  await newSessionWorktree(page).click()
  await expect(recent(page, "Alpha")).toHaveAttribute("aria-selected", "true")
  await recent(page, "Beta").first().click()
  await expect(newSessionPlace(page)).toHaveCount(0)
  await expect(newSessionWorktree(page)).toContainText("Beta")

  await draft.editor.fill("Look at the login form")
  await submit(page).click()

  await expect.poll(() => creates.length).toBe(1)
  expect(creates[0]).toMatchObject({ location: { directory: beta } })
})

test("a project's worktree is not a row of its own: it is chosen under the project, and the session starts in it", async ({ page }) => {
  const creates: Schema.JsonObject[] = []

  const draft = await openDraft(page, {
    name: "Alpha",
    directory: alpha,
    projects,
    onSessionCreate: (body) => void creates.push(body),
  })

  await newSessionWorktree(page).click()
  await expect(recent(page, "fix-login")).toHaveCount(0)
  await recent(page, "Beta").click()
  await newSessionWorktree(page).click()
  await newSessionPlace(page).getByRole("radio", { name: "Existing worktree" }).click()
  await newSessionPlace(page).locator('[data-quiet="existing-worktree"]').filter({ hasText: "fix-login" }).click()
  await expect(newSessionWorktree(page)).toContainText("fix-login")

  await draft.editor.fill("Finish the login fix")
  await submit(page).click()

  await expect.poll(() => creates.length).toBe(1)
  expect(creates[0]).toMatchObject({ location: { directory: betaTree } })
})

test("the place chosen last opens the next new session", async ({ page }) => {
  await openDraft(page, { name: "Alpha", directory: alpha, projects })

  await newSessionWorktree(page).click()
  await recent(page, "Beta").first().click()
  await expect(newSessionWorktree(page)).toContainText("Beta")

  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem("molly.place.last") ?? "{}")))
    .toMatchObject({ server: SERVER, directory: beta })
})

test("New session opens a draft in the place kept from before", async ({ page }) => {
  await page.addInitScript(
    ([server, directory]) => localStorage.setItem("molly.place.last", JSON.stringify({ server, directory })),
    [SERVER, beta],
  )
  const workspace = await mockWorkspace(page, { name: "Alpha", directory: alpha, projects })
  await page.goto(sessionHref(workspace.sessions[0]!.id))
  await expectSessionTitle(page, "Alpha")

  await page.locator('[data-quiet="newSession"]').first().click()
  await expect(newSessionWorktree(page)).toContainText("Beta")
})
