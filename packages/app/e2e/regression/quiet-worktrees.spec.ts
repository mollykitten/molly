import { expect, test } from "@playwright/test"
import { expectSessionTitle } from "../utils/waits"
import { sessionHref } from "../utils/app"
import { mockWorkspace, newSessionPlace, newSessionWorktree, openDraft, openWorktreeDraft } from "../utils/workspace"

// Where a session runs, in molly's Quiet shell: the place chip on the start screen (current folder, new worktree,
// existing worktree), the worktree shown in the top bar and the sidebar, and the offer to remove it when the session is
// archived. The harness answers the API; the worktree itself, on a temporary git repository, is created by the core
// tests (`packages/core/test/worktree.test.ts`) and by the real-app run (`quiet-fidelity/real-worktree.mjs`).

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const root = "C:/OpenCode/Worktrees"

const submit = (page: import("@playwright/test").Page) => page.locator('[data-action="composer-submit"]')

test("the place chip starts in the current folder, and no worktree is made", async ({ page }) => {
  const creates: unknown[] = []
  const worktrees: string[] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === "/api/worktree") worktrees.push(request.url())
  })

  const draft = await openDraft(page, {
    name: "Worktrees",
    directory: root,
    onSessionCreate: (body) => void creates.push(body),
  })

  await expect(newSessionWorktree(page)).toContainText("Current folder")
  await draft.editor.fill("Look at the build")
  await submit(page).click()

  await expect.poll(() => creates.length).toBe(1)
  expect(creates[0]).toMatchObject({ location: { directory: root } })
  expect(worktrees).toEqual([])
})

test("a new worktree is named from the task and starts from the current branch", async ({ page }) => {
  const draft = await openWorktreeDraft(page, { name: "Worktrees", directory: root, branches: () => ["main", "dev"] })

  await expect(newSessionWorktree(page)).toContainText("New worktree")

  await draft.editor.fill("Please fix the VPN timeout on reconnect")
  await submit(page).click()

  await expect.poll(() => draft.worktreeRequests.length).toBe(1)
  expect(draft.worktreeRequests[0]?.body).toMatchObject({
    newBranch: "fix-vpn-timeout-on-reconnect",
    name: "fix-vpn-timeout-on-reconnect",
  })
  // The base is the checkout's current branch, named explicitly.
  expect(draft.worktreeRequests[0]?.body).toMatchObject({ branch: "main" })

  draft.worktree.resolve({ status: 200, json: { directory: `${root}/wt/fix-vpn-timeout-on-reconnect` } })
  await expect.poll(() => draft.creates.length).toBe(1)
  expect(draft.creates[0]).toMatchObject({ location: { directory: `${root}/wt/fix-vpn-timeout-on-reconnect` } })
})

test("a typed branch name wins, a bad one is refused before anything is sent", async ({ page }) => {
  const draft = await openWorktreeDraft(page, { name: "Worktrees", directory: root, branches: () => ["main"] })

  await newSessionWorktree(page).click()
  const field = newSessionPlace(page).getByRole("textbox", { name: "Branch" })

  await field.fill("two words")
  await expect(newSessionPlace(page).getByRole("alert")).toHaveText("A branch name can't contain spaces.")

  await field.fill("feat/vpn-timeout")
  await expect(newSessionPlace(page).getByRole("alert")).toHaveCount(0)
  await page.keyboard.press("Escape")

  await draft.editor.fill("Anything at all")
  await submit(page).click()

  await expect.poll(() => draft.worktreeRequests.length).toBe(1)
  expect(draft.worktreeRequests[0]?.body).toMatchObject({ newBranch: "feat/vpn-timeout", name: "feat-vpn-timeout" })
})

test("the base can be chosen from the project's branches", async ({ page }) => {
  const draft = await openWorktreeDraft(page, { name: "Worktrees", directory: root, branches: () => ["main", "release-2"] })

  await newSessionWorktree(page).click()
  await newSessionPlace(page).locator('[data-quiet="place-base"]').click()
  await newSessionPlace(page).getByRole("option", { name: "release-2" }).click()
  await expect(newSessionPlace(page).locator('[data-quiet="place-base"]')).toContainText("release-2")
  await page.keyboard.press("Escape")

  await draft.editor.fill("Backport the fix")
  await submit(page).click()

  await expect.poll(() => draft.worktreeRequests.length).toBe(1)
  expect(draft.worktreeRequests[0]?.body).toMatchObject({ branch: "release-2", newBranch: "backport-fix" })
})

test("an existing worktree is listed by its folder and chosen from the popover", async ({ page }) => {
  const workspace = `${root}/wt/fix-vpn`

  await openDraft(page, {
    name: "Worktrees",
    directory: root,
    project: { sandboxes: [workspace] },
    worktrees: [{ directory: root }, { directory: workspace, strategy: "git" }],
  })

  await newSessionWorktree(page).click()
  await newSessionPlace(page).getByRole("radio", { name: "Existing worktree" }).click()
  await newSessionPlace(page).getByRole("radio", { name: "fix-vpn" }).click()

  await expect(newSessionPlace(page)).toHaveCount(0)
  await expect(newSessionWorktree(page)).toContainText("fix-vpn")
})

const wt = `${root}/wt/fix-vpn`

const inWorktree = {
  name: "Worktrees",
  directory: root,
  project: { sandboxes: [wt] },
  worktrees: [{ directory: root }, { directory: wt, strategy: "git" }],
  vcs: (directory: string) => ({ current: directory === wt ? "fix/vpn" : "main", default: "main" }),
  sessions: [
    { id: "ses_wt", title: "Fix the tunnel", directory: wt },
    { id: "ses_main", title: "Main checkout work", directory: root },
  ],
}

test("a session in a worktree shows it in the top bar and the sidebar, one in the checkout does not", async ({ page }) => {
  await mockWorkspace(page, inWorktree)
  await page.goto(sessionHref("ses_wt"))
  await expectSessionTitle(page, "Fix the tunnel")

  await expect(page.locator('[data-quiet="headerPlace"]')).toHaveText(/fix\/vpn/)
  await expect(page.locator('[data-quiet="sessionPlace"]')).toHaveCount(1)
  await expect(page.locator('[data-quiet="sessionPlace"]')).toHaveText("fix-vpn")
})

test("archiving a session offers to remove its worktree, and keeping it removes nothing", async ({ page }) => {
  const removed: unknown[] = []
  await mockWorkspace(page, { ...inWorktree, onWorktreeRemove: (input) => void removed.push(input) })
  await page.goto(sessionHref("ses_wt"))
  await expectSessionTitle(page, "Fix the tunnel")

  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+Shift+s")

  await expect(page.getByText("Remove this session's worktree?")).toBeVisible()
  await page.locator('[data-quiet="worktree-keep"]').click()
  await expect(page.getByText("Remove this session's worktree?")).toHaveCount(0)
  expect(removed).toEqual([])
})

test("removing the worktree asks the server without force", async ({ page }) => {
  const removed: unknown[] = []
  await mockWorkspace(page, { ...inWorktree, onWorktreeRemove: (input) => void removed.push(input) })
  await page.goto(sessionHref("ses_wt"))
  await expectSessionTitle(page, "Fix the tunnel")

  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+Shift+s")
  await page.locator('[data-quiet="worktree-remove"]').click()

  await expect.poll(() => removed.length).toBe(1)
  expect(removed[0]).toMatchObject({ directory: wt, force: false })
})

test("a session in the main checkout is archived without an offer", async ({ page }) => {
  await mockWorkspace(page, inWorktree)
  await page.goto(sessionHref("ses_main"))
  await expectSessionTitle(page, "Main checkout work")

  const archived = page.waitForRequest((request) => request.method() === "PATCH")
  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+Shift+s")
  await archived

  await expect(page.locator('[data-quiet="worktree-remove"]')).toHaveCount(0)
})
