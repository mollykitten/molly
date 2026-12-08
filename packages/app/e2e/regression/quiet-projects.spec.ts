import { expect, test, type Page } from "@playwright/test"
import { expectSessionTitle } from "../utils/waits"
import { provider, sessionHref } from "../utils/app"
import { mockWorkspace, newSessionPlace, newSessionWorktree, openDraft } from "../utils/workspace"

// Project settings in molly's Quiet shell: the projects in the place popover with the marks of their settings, starting a
// session in a project with an extra folder (a worktree in every folder that asks for one, the extra folders recorded for
// the sandbox), leaving a folder out or the worktree off for one session, saving that as the project's settings, the
// project's model on a new draft, the extra folders in the top bar, and the offer to remove every worktree on archive. The
// harness answers the API and the `molly.projects` RPC; the real git worktrees and the sandbox are covered by
// `packages/core/test/worktree.test.ts`, `packages/plugins/molly-sandbox/test` and `quiet-fidelity/real-environments.mjs`.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const root = "C:/OpenCode/Kit"

const core = "C:/OpenCode/Core"

// The id `mockWorkspace` gives the project named "Kit".
const projectID = "proj_kit"

const settings = {
  additionalFolders: [core],
  folderSettings: { [core]: { worktree: true, branch: "main" } },
  worktree: true,
  branch: "dev",
}

type Calls = { bind: unknown[]; save: unknown[] }

function projects(overrides: { folders?: string[]; settings?: object } = {}) {
  const calls: Calls = { bind: [], save: [] }

  const rpc = ({ rpcID, method, input }: { rpcID: string; method: string; input: unknown }) => {
    if (rpcID !== "molly.projects") return undefined

    if (method === "list")
      return {
        projects: [{ projectID, directory: root, settings: { ...settings, ...overrides.settings } }],
        defaults: { worktree: false },
        branchPrefix: "molly",
      }

    if (method === "bind") {
      calls.bind.push(input)

      // SAFETY: the app calls bind with `{ sessionID, folders }`, folders a list of paths (the bind input of molly.projects).
      return { folders: (input as { folders: string[] }).folders }
    }

    if (method === "save") {
      calls.save.push(input)

      // SAFETY: the app calls save with `{ projectID, settings }` (the save input of molly.projects).
      return { projectID, directory: root, settings: (input as { settings: object }).settings }
    }

    if (method === "folders") return { folders: overrides.folders ?? [] }

    return undefined
  }

  return { calls, rpc }
}

const submit = (page: Page) => page.locator('[data-action="composer-submit"]')

// The worktree request the app posts: the base branch, the new branch and the worktree's name.
type WorktreeRequest = { branch?: string; newBranch?: string; name?: string }

// Two repositories, two worktrees: the base the request starts from tells them apart.
const answer = (body: WorktreeRequest) => {
  return { status: 200, body: { directory: body.branch === "dev" ? "C:/wt/acme-kit" : "C:/wt/core" } }
}

/** A draft in the project, with the worktrees, binds and session creates it asks for recorded. */
async function start(page: Page, fake = projects(), extra: Partial<Parameters<typeof openDraft>[1]> = {}) {
  const worktrees: WorktreeRequest[] = []
  const creates: { location?: { directory?: string }; model?: { id?: string; providerID?: string } }[] = []

  const draft = await openDraft(page, {
    name: "Kit",
    directory: root,
    rpc: fake.rpc,
    branches: () => [],
    onWorktreeCreate: (input) => {
      // SAFETY: the app posts the worktree request as a JSON object whose branch, newBranch and name are strings when present.
      const body = input as WorktreeRequest
      worktrees.push(body)

      return answer(body)
    },
    // SAFETY: the session create body carries its location and model as objects of strings.
    onSessionCreate: (body) => void creates.push(body as (typeof creates)[number]),
    ...extra,
  })

  return { draft, worktrees, creates, calls: fake.calls }
}

test("the popover lists the project with the marks of its settings, starts in a worktree, and shows its extra folder", async ({ page }) => {
  await start(page)

  await expect(newSessionWorktree(page)).toContainText("+1 folder")
  await newSessionWorktree(page).click()

  const row = newSessionPlace(page).locator('[data-quiet="place-recent"]').filter({ hasText: "Kit" })
  await expect(row).toContainText("+1 folder · worktree")
  await expect(row).toHaveAttribute("aria-selected", "true")
  await expect(newSessionPlace(page).getByRole("radio", { name: "New worktree" })).toBeChecked()

  const folders = newSessionPlace(page).locator('[data-quiet="place-extra-folder"]')
  await expect(folders).toHaveCount(1)
  await expect(folders.first()).toContainText("Core")
})

test("starting makes a worktree in each folder that asks for one, with one branch, and binds the extra folder", async ({ page }) => {
  const { draft, worktrees, creates, calls } = await start(page)

  await draft.editor.fill("Fix the VPN timeout")
  await submit(page).click()

  await expect.poll(() => worktrees.length).toBe(2)
  expect(worktrees.map((item) => item.branch).toSorted()).toEqual(["dev", "main"])
  expect(new Set(worktrees.map((item) => item.newBranch))).toEqual(new Set(["molly/fix-vpn-timeout"]))
  expect(new Set(worktrees.map((item) => item.name))).toEqual(new Set(["molly-fix-vpn-timeout"]))

  await expect.poll(() => calls.bind.length).toBe(1)
  expect(calls.bind[0]).toMatchObject({ folders: ["C:/wt/core"] })

  await expect.poll(() => creates.length).toBe(1)
  expect(creates[0]).toMatchObject({ location: { directory: "C:/wt/acme-kit" } })
})

test("no worktree for this session starts in the folder itself, and the extra folder keeps its own", async ({ page }) => {
  const { draft, worktrees, creates, calls } = await start(page)

  await newSessionWorktree(page).click()
  await newSessionPlace(page).getByRole("radio", { name: "No worktree" }).click()
  await page.keyboard.press("Escape")
  await draft.editor.fill("Fix the VPN timeout")
  await submit(page).click()

  await expect.poll(() => creates.length).toBe(1)
  expect(creates[0]).toMatchObject({ location: { directory: root } })
  expect(worktrees.map((item) => item.branch)).toEqual(["main"])
  expect(calls.bind[0]).toMatchObject({ folders: ["C:/wt/core"] })
})

test("a folder left out for this session is neither made nor bound", async ({ page }) => {
  const { draft, worktrees, creates, calls } = await start(page)

  await newSessionWorktree(page).click()
  await newSessionPlace(page).getByRole("radio", { name: "No worktree" }).click()
  await newSessionPlace(page).locator('[data-quiet="place-extra-toggle"]').click()
  await expect(newSessionPlace(page).locator('[data-quiet="place-extra-folder"]')).not.toHaveAttribute("data-kept", "")
  await page.keyboard.press("Escape")
  await expect(newSessionWorktree(page)).not.toContainText("+1 folder")

  await draft.editor.fill("Anything")
  await submit(page).click()

  await expect.poll(() => creates.length).toBe(1)
  expect(creates[0]).toMatchObject({ location: { directory: root } })
  expect(worktrees).toEqual([])
  expect(calls.bind).toEqual([])
})

test("a typed branch name is used for every worktree of the project", async ({ page }) => {
  const { draft, worktrees } = await start(page)

  await newSessionWorktree(page).click()
  await newSessionPlace(page).getByRole("textbox", { name: "Branch" }).fill("tunnel")
  await page.keyboard.press("Escape")
  await draft.editor.fill("Anything")
  await submit(page).click()

  await expect.poll(() => worktrees.length).toBe(2)
  expect(new Set(worktrees.map((item) => item.newBranch))).toEqual(new Set(["molly/tunnel"]))
})

test("Save as project settings sends the folders this session keeps and its worktree choice", async ({ page }) => {
  const { calls } = await start(page)

  await newSessionWorktree(page).click()
  await newSessionPlace(page).getByRole("radio", { name: "No worktree" }).click()
  await newSessionPlace(page).locator('[data-quiet="place-extra-toggle"]').click()
  await newSessionPlace(page).locator('[data-quiet="place-project-save"]').click()

  await expect.poll(() => calls.save.length).toBe(1)
  expect(calls.save[0]).toEqual({ projectID, settings: { additionalFolders: [], folderSettings: {}, worktree: false } })
})

test("a new draft takes the project's model", async ({ page }) => {
  const fake = projects({ settings: { model: { providerID: "opencode", id: "deep" } } })
  const { draft, creates } = await start(page, fake, { provider: provider({ id: "test", name: "Test" }, { id: "deep", name: "Deep" }) })

  await draft.editor.fill("Anything")
  await submit(page).click()

  await expect.poll(() => creates.length).toBe(1)
  expect(creates[0]).toMatchObject({ model: { providerID: "opencode", id: "deep" } })
})

test("a session with extra folders shows +N in the top bar", async ({ page }) => {
  const fake = projects({ folders: [core, "C:/OpenCode/Box"] })
  await mockWorkspace(page, { name: "Kit", directory: root, rpc: fake.rpc, sessions: [{ id: "ses_kit", title: "Two extra folders" }] })
  await page.goto(sessionHref("ses_kit"))
  await expectSessionTitle(page, "Two extra folders")

  await expect(page.locator('[data-quiet="headerFolders"]')).toHaveText(/\+2/)
  await expect(page.locator('[data-quiet="headerFolders"]')).toHaveAttribute("title", "Core, Box")
})

// What `molly.worktrees.inspect` says about a clean worktree on the branch the start made.
const clean = { branch: "molly/fix", ignored: [], ignoredCount: 0, changed: [], changedCount: 0, unmerged: 0 }

test("archiving offers every worktree the start recorded, not just the first", async ({ page }) => {
  const removed: { directory?: string; force?: boolean }[] = []
  const fake = projects({ folders: ["C:/wt/core"] })
  await mockWorkspace(page, {
    name: "Kit",
    directory: root,
    rpc: (call: { rpcID: string; method: string; input: unknown }) =>
      call.rpcID === "molly.worktrees" ? clean : fake.rpc(call),
    project: { sandboxes: ["C:/wt/acme-kit", "C:/wt/core"] },
    worktrees: [{ directory: root }, { directory: "C:/wt/acme-kit", strategy: "git" }, { directory: "C:/wt/core", strategy: "git" }],
    sessions: [
      {
        id: "ses_trees",
        title: "In two worktrees",
        directory: "C:/wt/acme-kit",
        metadata: {
          "molly.worktrees": [
            { directory: "C:/wt/acme-kit", branch: "molly/fix" },
            { directory: "C:/wt/core", branch: "molly/fix" },
          ],
        },
      },
    ],
    onWorktreeRemove: (input) => void removed.push(input),
  })
  await page.goto(sessionHref("ses_trees"))
  await expectSessionTitle(page, "In two worktrees")

  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+Shift+s")

  await expect(page.getByText("Remove this session's worktrees?")).toBeVisible()
  await expect(page.getByText(/acme-kit, core/)).toBeVisible()
  await page.locator('[data-quiet="worktree-remove"]').click()

  await expect.poll(() => removed.length).toBe(2)
  expect(removed.map((item) => item.directory).toSorted()).toEqual(["C:/wt/acme-kit", "C:/wt/core"])
  expect(removed.every((item) => item.force === false)).toBe(true)
})

test("Settings → Projects lists the project, saves what its editor holds, and opens the Claude import", async ({ page }) => {
  const fake = projects()
  await mockWorkspace(page, { name: "Kit", directory: root, rpc: fake.rpc, sessions: [] })
  await page.goto("/settings?tab=projects")

  const row = page.locator('[data-quiet="projectRow"][data-project="proj_kit"]')
  await expect(row).toContainText("+1 folder · Worktree")
  await row.locator('[data-action="edit"]').click()

  await expect(page.locator('[data-quiet="mainFolder"]')).toHaveText(root)
  await page.locator('[data-quiet="mainWorktree"]').click()
  await page.locator('[data-quiet="removeFolder"]').click()
  await page.locator('[data-quiet="save"]').click()

  await expect.poll(() => fake.calls.save.length).toBe(1)
  expect(fake.calls.save[0]).toEqual({ projectID, settings: { additionalFolders: [], folderSettings: {}, worktree: false } })

  await expect(page.locator('[data-quiet="projectsList"]')).toBeVisible()
  await page.locator('[data-quiet="importFromClaude"]').click()
  await expect(page.getByRole("heading", { name: "Import from Claude Code", level: 1 })).toBeVisible()
})

test("a project group's menu in the sidebar opens Settings → Projects on that project", async ({ page }) => {
  const fake = projects()
  await mockWorkspace(page, { name: "Kit", directory: root, rpc: fake.rpc, sessions: [{ id: "ses_kit", title: "In the kit" }] })
  await page.goto(sessionHref("ses_kit"))
  await expectSessionTitle(page, "In the kit")

  // The group's actions show while its heading is pointed at or holds the focus.
  const group = page.locator('[data-quiet="group"]', { hasText: "Kit" })
  await group.hover()
  await group.getByRole("button", { name: "Section actions" }).click()
  await page.getByRole("menuitem", { name: "Project settings…" }).click()

  await expect(page.locator('[data-quiet="mainFolder"]')).toHaveText(root)
  await expect(page.locator('[data-quiet="editor"]')).toContainText("Settings of Kit")
})
