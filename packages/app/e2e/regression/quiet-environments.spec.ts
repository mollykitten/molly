import { expect, test, type Page } from "@playwright/test"
import { expectSessionTitle } from "../utils/waits"
import { sessionHref } from "../utils/app"
import { mockWorkspace, newSessionPlace, newSessionWorktree, openDraft } from "../utils/workspace"

// Environments in molly's Quiet shell: the saved ones at the foot of the place popover, each with its repository, starting a
// session in one (a worktree in every folder that asks for one, the extra folders recorded for the sandbox), saving the
// current setup as one, the extra folders in the top bar, and the offer to remove every worktree on archive. The harness
// answers the API and the `molly.environments` RPC; the real git worktrees and the sandbox are covered by
// `packages/core/test/worktree.test.ts`, `packages/plugins/molly-sandbox/test` and `quiet-fidelity/real-environments.mjs`.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const root = "C:/OpenCode/Envs"

const core = "C:/OpenCode/Core"

const environment = {
  id: "env-1",
  name: "acme-kit connect",
  createdAt: 1,
  lastUsedAt: 2,
  target: {
    kind: "local",
    cwd: root,
    additionalFolders: [core],
    folderSettings: { [core]: { worktree: true, branch: "main" } },
  },
  settings: { worktree: true, branch: "dev" },
}

type Calls = { bind: unknown[]; save: unknown[]; touch: unknown[] }

function environments(overrides: { folders?: string[] } = {}) {
  const calls: Calls = { bind: [], save: [], touch: [] }

  const rpc = ({ rpcID, method, input }: { rpcID: string; method: string; input: unknown }) => {
    if (rpcID !== "molly.environments") return undefined

    if (method === "list")
      return {
        environments: [environment],
        local: { id: "local", name: "Local", settings: { worktree: false } },
        branchPrefix: "molly",
      }

    if (method === "bind") {
      calls.bind.push(input)

      // SAFETY: the app calls bind with `{ environmentID, folders }`, folders a list of paths (BindInput of molly.environments).
      return { folders: (input as { folders: string[] }).folders }
    }

    if (method === "save") {
      calls.save.push(input)

      // SAFETY: the app calls save with `{ environment }`, the environment as an object without its id and times (SaveInput).
      return { ...(input as { environment: object }).environment, id: "env-2", createdAt: 3, lastUsedAt: 3 }
    }

    if (method === "touch") {
      calls.touch.push(input)

      return {}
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

test("the picker lists the saved environments with their repository, and the chip names the one chosen", async ({ page }) => {
  const fake = environments()
  await openDraft(page, { name: "Envs", directory: root, rpc: fake.rpc })

  await expect(newSessionWorktree(page)).toContainText("Envs")
  await newSessionWorktree(page).click()

  const rows = newSessionPlace(page).locator('[data-quiet="env-row"]')
  await expect(rows).toHaveCount(1)
  await expect(rows.nth(0)).toContainText("acme-kit connect")
  await expect(rows.nth(0)).toContainText("Envs · Worktree · +1 folder")
  await expect(rows.nth(0)).toHaveAttribute("aria-checked", "false")

  await rows.nth(0).click()
  await expect(newSessionPlace(page)).toHaveCount(0)
  await expect(newSessionWorktree(page)).toContainText("acme-kit connect")

  // Choosing a folder again leaves the environment and brings back the worktree choices.
  await newSessionWorktree(page).click()
  await expect(newSessionPlace(page).getByRole("radio", { name: "New worktree" })).toHaveCount(0)
  await newSessionPlace(page).locator('[data-quiet="place-recent"]').first().click()
  await expect(newSessionWorktree(page)).not.toContainText("acme-kit connect")
  await newSessionWorktree(page).click()
  await expect(newSessionPlace(page).getByRole("radio", { name: "New worktree" })).toBeVisible()
})

test("starting in an environment makes a worktree in each folder that asks for one, with one branch, and binds the extra folder", async ({ page }) => {
  const fake = environments()
  const worktrees: WorktreeRequest[] = []
  const creates: { location?: { directory?: string } }[] = []

  const draft = await openDraft(page, {
    name: "Envs",
    directory: root,
    rpc: fake.rpc,
    branches: () => [],
    onWorktreeCreate: (input) => {
      // SAFETY: the app posts the worktree request as a JSON object whose branch, newBranch and name are strings when present.
      const body = input as WorktreeRequest
      worktrees.push(body)

      return answer(body)
    },
    // SAFETY: the session create body carries its location as an object with the directory string.
    onSessionCreate: (body) => void creates.push(body as (typeof creates)[number]),
  })

  await newSessionWorktree(page).click()
  await newSessionPlace(page).locator('[data-env="env-1"]').click()
  await draft.editor.fill("Fix the VPN timeout")
  await submit(page).click()

  await expect.poll(() => worktrees.length).toBe(2)
  expect(worktrees.map((item) => item.branch).toSorted()).toEqual(["dev", "main"])
  expect(new Set(worktrees.map((item) => item.newBranch))).toEqual(new Set(["molly/fix-vpn-timeout"]))
  expect(new Set(worktrees.map((item) => item.name))).toEqual(new Set(["molly-fix-vpn-timeout"]))

  await expect.poll(() => fake.calls.bind.length).toBe(1)
  expect(fake.calls.bind[0]).toMatchObject({ environmentID: "env-1", folders: ["C:/wt/core"] })

  await expect.poll(() => creates.length).toBe(1)
  expect(creates[0]).toMatchObject({ location: { directory: "C:/wt/acme-kit" } })
  await expect.poll(() => fake.calls.touch.length).toBe(1)
})

test("the chosen environment shows one line for its worktree, and skipping it starts in the folders themselves", async ({ page }) => {
  const fake = environments()
  const worktrees: unknown[] = []
  const creates: { location?: { directory?: string } }[] = []

  const draft = await openDraft(page, {
    name: "Envs",
    directory: root,
    rpc: fake.rpc,
    branches: () => [],
    onWorktreeCreate: (input) => {
      worktrees.push(input)

      // SAFETY: the app posts the worktree request as a JSON object whose branch, newBranch and name are strings when present.
      return answer(input as WorktreeRequest)
    },
    // SAFETY: the session create body carries its location as an object with the directory string.
    onSessionCreate: (body) => void creates.push(body as (typeof creates)[number]),
  })

  await newSessionWorktree(page).click()
  await newSessionPlace(page).locator('[data-env="env-1"]').click()
  await newSessionWorktree(page).click()

  // One line, not a second section: no worktree choices while an environment is chosen.
  await expect(page.locator('[data-quiet="env-worktree"]')).toContainText("Worktree from dev")
  await expect(newSessionPlace(page).getByRole("radio", { name: "New worktree" })).toHaveCount(0)

  await page.locator('[data-quiet="env-worktree-toggle"]').click()
  await expect(page.locator('[data-quiet="env-worktree"]')).toContainText("No worktree this time")
  await expect(newSessionPlace(page).getByRole("textbox", { name: "Branch" })).toHaveCount(0)
  await page.keyboard.press("Escape")

  await draft.editor.fill("Fix the VPN timeout")
  await submit(page).click()

  await expect.poll(() => creates.length).toBe(1)
  expect(worktrees).toEqual([])
  expect(creates[0]).toMatchObject({ location: { directory: root } })
  // The extra folder is still bound: skipping a worktree does not drop the folder.
  await expect.poll(() => fake.calls.bind.length).toBe(1)
  expect(fake.calls.bind[0]).toMatchObject({ environmentID: "env-1", folders: ["C:/OpenCode/Core"] })
})

test("a typed branch name is used for every worktree of the environment", async ({ page }) => {
  const fake = environments()
  const worktrees: WorktreeRequest[] = []

  const draft = await openDraft(page, {
    name: "Envs",
    directory: root,
    rpc: fake.rpc,
    branches: () => [],
    onWorktreeCreate: (input) => {
      // SAFETY: the app posts the worktree request as a JSON object whose branch, newBranch and name are strings when present.
      const body = input as WorktreeRequest
      worktrees.push(body)

      return answer(body)
    },
  })

  await newSessionWorktree(page).click()
  await newSessionPlace(page).locator('[data-env="env-1"]').click()
  await newSessionWorktree(page).click()
  await newSessionPlace(page).getByRole("textbox", { name: "Branch" }).fill("tunnel")
  await page.keyboard.press("Escape")
  await draft.editor.fill("Anything")
  await submit(page).click()

  await expect.poll(() => worktrees.length).toBe(2)
  expect(new Set(worktrees.map((item) => item.newBranch))).toEqual(new Set(["molly/tunnel"]))
})

test("Save current as environment sends this folder and chooses the new environment", async ({ page }) => {
  const fake = environments()
  await openDraft(page, { name: "Envs", directory: root, rpc: fake.rpc })

  await newSessionWorktree(page).click()
  await newSessionPlace(page).locator('[data-quiet="env-save"]').click()
  const name = newSessionPlace(page).locator('[data-quiet="env-name"]')
  await expect(name).toHaveValue("Envs")
  await name.fill("my setup")
  await newSessionPlace(page).locator('[data-quiet="env-save-confirm"]').click()

  await expect.poll(() => fake.calls.save.length).toBe(1)
  expect(fake.calls.save[0]).toMatchObject({
    environment: { name: "my setup", target: { kind: "local", additionalFolders: [] }, settings: { worktree: false } },
  })
})

test("a session with extra folders shows +N in the top bar", async ({ page }) => {
  const fake = environments({ folders: [core, "C:/OpenCode/Box"] })
  await mockWorkspace(page, { name: "Envs", directory: root, rpc: fake.rpc, sessions: [{ id: "ses_env", title: "Two extra folders" }] })
  await page.goto(sessionHref("ses_env"))
  await expectSessionTitle(page, "Two extra folders")

  await expect(page.locator('[data-quiet="headerFolders"]')).toHaveText(/\+2/)
  await expect(page.locator('[data-quiet="headerFolders"]')).toHaveAttribute("title", "Core, Box")
})

// What `molly.worktrees.inspect` says about a clean worktree on the branch the start made.
const clean = { branch: "molly/fix", ignored: [], ignoredCount: 0, changed: [], changedCount: 0, unmerged: 0 }

test("archiving offers every worktree the start recorded, not just the first", async ({ page }) => {
  const removed: { directory?: string; force?: boolean }[] = []
  const fake = environments({ folders: ["C:/wt/core"] })
  await mockWorkspace(page, {
    name: "Envs",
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
