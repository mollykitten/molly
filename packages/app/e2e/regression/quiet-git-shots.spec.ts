import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { provider } from "../utils/app"
import { fakeGit } from "../utils/git"
import { Plan } from "@opencode/schema/molly-plan"
import { assistantMessage, textPart, toolPart, userMessage, userText } from "../utils/timeline"
import { openSession } from "../utils/workspace"

// Screenshots of git and pull requests in both themes, 1440x900, for the pull request. Skipped unless DD_SHOTS names the
// directory to write them to:
//   DD_SHOTS=~/dev/molly-smoke/dd-git PLAYWRIGHT_CHANNEL=chrome bunx playwright test quiet-git-shots

const dir = process.env.DD_SHOTS

test.skip(!dir, "set DD_SHOTS to take the screenshots")

test.use({ viewport: { width: 1440, height: 900 } })

const themes = ["light", "dark"] as const

const model = { id: "quiet-model", name: "Quiet Model" }

const sessionID = "ses_git_shots"

const LINK = "https://github.com/mollykitten/molly/pull/57"

const ask = userMessage([userText("Add the git chip to the header and the next-step box under the reply.", { id: "prt_shots_user" })], { id: "msg_shots_user" })

const reply = (wrap: boolean) =>
  assistantMessage(
    [
      textPart(
        "prt_shots_reply",
        "The header now shows the branch and the pull request with its CI, and the reply ends with a next-step box.\n\nThe unit and e2e tests pass.",
      ),
      ...(wrap
        ? [
            toolPart("tool_shots_wrap", "wrap_up", "completed", {
              recap: "The chip, its popover and the box are in, and the tests pass. Nothing is committed yet.",
              ask: "Commit the work and open a pull request?",
              actions: [{ action: "commit" }, { action: "create_pr" }],
            }),
          ]
        : []),
    ],
    { id: "msg_shots_reply", parentID: ask.id },
  )

const shot = async (page: Page, name: string, theme: string) => {
  mkdirSync(dir!, { recursive: true })
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(dir!, `${name}.${theme}.png`) })
}

async function open(page: Page, git: ReturnType<typeof fakeGit>, wrap: boolean) {
  return openSession(page, {
    name: "QuietGit",
    provider: provider(model),
    sessions: [
      { id: sessionID, title: "Git and pull requests", model: { id: model.id, providerID: "opencode" } },
      { id: "ses_git_other", title: "Fix the tunnel restart", model: { id: model.id, providerID: "opencode" } },
    ],
    pageMessages: (id) => ({ items: id === sessionID ? [ask, reply(wrap)] : [] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" }, ses_git_other: { type: "idle" } }),
    rpc: git.rpc,
  })
}

for (const theme of themes) {
  test(`next-step box and header chip, ${theme}`, async ({ page }) => {
    const git = fakeGit()
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    await open(page, git, true)

    // The box under the last message, no pull request yet: branch only in the header.
    await expect(page.locator('[data-quiet="wrapup"]')).toBeVisible()
    await shot(page, "box-commit-create-pr", theme)

    // The popover without a pull request: commit, create one, or link one.
    await page.locator('[data-quiet="gitTrigger"]').click()
    await expect(page.locator('[data-quiet="gitPopover"]')).toBeVisible()
    await shot(page, "popover-no-pr", theme)

    // Linked: a draft with CI running, and its mark in the sidebar.
    await page.locator('[data-quiet="gitTarget"]').fill(LINK)
    await page.locator('[data-quiet="gitLink"]').click()
    await expect(page.locator('[data-quiet="gitTrigger"]')).toContainText("#57")
    await shot(page, "popover-draft-running", theme)
    await page.keyboard.press("Escape")
    await shot(page, "header-chip-draft", theme)

    // CI fails on a new commit, with conflicts: the chip, the checks and Fix CI.
    git.ci("failing", "1111111111111111111111111111111111111111")
    git.conflicts()
    await page.locator('[data-quiet="gitTrigger"]').click()
    await page.locator('[data-quiet="gitRefresh"]').click()
    await expect(page.locator('[data-quiet="gitTrigger"]')).toContainText("2 failing")
    await expect(page.locator('[data-quiet="git-fix_ci"]')).toBeVisible()
    await shot(page, "popover-ci-failing", theme)
    await page.keyboard.press("Escape")
    await shot(page, "header-chip-failing", theme)
  })

  test(`merge confirmation, ${theme}`, async ({ page }) => {
    const git = fakeGit()
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    await open(page, git, false)

    await page.locator('[data-quiet="gitTrigger"]').click()
    await page.locator('[data-quiet="gitTarget"]').fill(LINK)
    await page.locator('[data-quiet="gitLink"]').click()
    await expect(page.locator('[data-quiet="gitTrigger"]')).toContainText("#57")

    git.ready()
    git.ci("passing")
    await page.locator('[data-quiet="gitRefresh"]').click()
    await expect(page.locator('[data-quiet="git-merge"]')).toBeVisible()
    await shot(page, "popover-ready-to-merge", theme)

    await page.locator('[data-quiet="git-merge"]').click()
    await expect(page.locator('[data-quiet="gitMergeConfirm"]')).toBeVisible()
    await shot(page, "merge-confirm", theme)
    await page.keyboard.press("Escape")
    await page.keyboard.press("Escape")
    await shot(page, "header-chip-ready", theme)
  })
}

for (const theme of themes) {
  test(`sidebar with the plan counter and the pull request, ${theme}`, async ({ page }) => {
    const git = fakeGit()
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    const started = Plan.apply([], { items: [{ content: "Read" }, { content: "Edit" }, { content: "Test" }, { content: "Ship" }, { content: "Docs" }, { content: "Tidy" }] })

    if (!started.ok) throw new Error(started.error)
    const advanced = Plan.apply(started.plan, { done: [1, 2] })

    if (!advanced.ok) throw new Error(advanced.error)

    await openSession(page, {
      name: "QuietGit",
      provider: provider(model),
      sessions: [
        { id: sessionID, title: "Git and pull requests", model: { id: model.id, providerID: "opencode" }, metadata: Plan.write({ id: sessionID }, advanced.plan) },
        { id: "ses_git_other", title: "Fix the tunnel restart", model: { id: model.id, providerID: "opencode" } },
      ],
      pageMessages: (id) => ({ items: id === sessionID ? [ask, reply(false)] : [] }),
      sessionStatus: () => ({ [sessionID]: { type: "idle" }, ses_git_other: { type: "idle" } }),
      rpc: git.rpc,
    })

    await page.locator('[data-quiet="gitTrigger"]').click()
    await page.locator('[data-quiet="gitTarget"]').fill(LINK)
    await page.locator('[data-quiet="gitLink"]').click()
    await expect(page.locator('[data-quiet="sessionPr"]')).toContainText("#57")
    git.ci("failing", "1111111111111111111111111111111111111111")
    await page.locator('[data-quiet="gitRefresh"]').click()
    await expect(page.locator('[data-quiet="gitTrigger"]')).toContainText("2 failing")
    await page.keyboard.press("Escape")
    await shot(page, "sidebar-plan-and-pr", theme)
  })
}
