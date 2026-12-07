import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { provider } from "../utils/app"
import { fakeGitlab } from "../utils/gitlab"
import { assistantMessage, textPart, userMessage, userText } from "../utils/timeline"
import { openSession } from "../utils/workspace"

// A merge request on a self-hosted GitLab in molly's Quiet shell: the chip says "!212" and "Merge request", the popover reads
// "Pipeline" with jobs by stage, shows open discussions and approvals, says why it does not merge, and the merge confirmation
// offers only the ways the project allows. The server's RPC is played by `e2e/utils/gitlab.ts` from the schema's GitLab
// fixtures; nothing reaches a network. With DD_SHOTS set the spec also writes screenshots (1440x900, both themes) to that folder.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const model = { id: "quiet-model", name: "Quiet Model" }

const sessionID = "ses_gitlab_one"

const LINK = "https://git.corp.example/group/sub/repo/-/merge_requests/212"

const ask = userMessage([userText("Fix the tunnel restart", { id: "prt_gl_user" })], { id: "msg_gl_user" })

const reply = assistantMessage([textPart("prt_gl_reply", "The restart now waits for the route change before it reconnects.")], { id: "msg_gl_reply", parentID: ask.id })

const shots = process.env.DD_SHOTS

const shot = async (page: Page, name: string, theme: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.waitForTimeout(350)
  await page.screenshot({ path: join(shots, `gitlab-${name}.${theme}.png`) })
}

async function open(page: Page, git: ReturnType<typeof fakeGitlab>) {
  return openSession(page, {
    name: "QuietGitlab",
    provider: provider(model),
    sessions: [
      { id: sessionID, title: "Fix the tunnel restart", model: { id: model.id, providerID: "opencode" } },
      { id: "ses_gitlab_other", title: "Another session", model: { id: model.id, providerID: "opencode" } },
    ],
    pageMessages: (id) => ({ items: id === sessionID ? [ask, reply] : [] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" }, ses_gitlab_other: { type: "idle" } }),
    rpc: git.rpc,
  })
}

const trigger = (page: Page) => page.locator('[data-quiet="gitTrigger"]')

for (const theme of ["light", "dark"] as const) {
  test(`a GitLab merge request: chip, pipeline, discussions, merge confirmation, ${theme}`, async ({ page }) => {
    const git = fakeGitlab()
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    await open(page, git)

    // Linking by the merge request's own URL.
    await trigger(page).click()
    await expect(page.locator('[data-quiet="gitPopover"]')).toBeVisible()
    await page.locator('[data-quiet="gitTarget"]').fill(LINK)
    await page.locator('[data-quiet="gitLink"]').click()

    // GitLab's words and mark: "!212", never "#212" or "pull request".
    await expect(trigger(page)).toContainText("!212")
    await expect(trigger(page)).not.toContainText("#212")
    await expect(trigger(page)).toHaveAttribute("aria-label", /Merge request !212/)
    await expect(page.locator('[data-quiet="gitPopover"]')).toContainText("Pipeline")
    await expect(page.locator('[data-quiet="gitPopover"]')).toContainText("test / unit")
    await expect(page.locator('[data-quiet="gitPopover"]')).toContainText("Open on GitLab")
    await expect(page.locator('[data-quiet="gitPopover"]')).not.toContainText("pull request")
    await expect(page.locator('[data-quiet="git-fix_ci"]')).toBeVisible()
    await shot(page, "mr-failing-pipeline", theme)
    await page.keyboard.press("Escape")
    await shot(page, "mr-chip-failing", theme)

    // Everything is in: the merge confirmation offers only the project's merge method(s).
    git.ready()
    await trigger(page).click()
    await page.locator('[data-quiet="gitRefresh"]').click()
    await expect(page.locator('[data-quiet="git-merge"]')).toBeVisible()
    await shot(page, "mr-ready", theme)
    await page.locator('[data-quiet="git-merge"]').click()
    const confirm = page.locator('[data-quiet="gitMergeConfirm"]')
    await expect(confirm).toBeVisible()
    await expect(confirm).toContainText("!212")
    await expect(confirm).not.toContainText("Rebase and merge")
    await shot(page, "mr-merge-confirm", theme)
  })
}
