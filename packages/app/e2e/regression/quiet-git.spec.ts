import { expect, test, type Page } from "@playwright/test"
import { Schema } from "effect"
import { Plan } from "@opencode/schema/molly-plan"
import { provider } from "../utils/app"
import { fakeGit } from "../utils/git"
import { assistantMessage, shell, textPart, toolPart, userMessage, userText } from "../utils/timeline"
import { openSession } from "../utils/workspace"

// Git and pull requests in molly's Quiet shell: tie a pull request to a session (by link, or the one the agent opened), the
// chip and what it says about CI and conflicts, a failing CI that is announced once and offers Fix CI, Auto-fix, Merge behind
// a confirmation, and the next-step box the agent fills with `wrap_up`.
//
// `gh` here is a fake binary on a PATH of the test's own (`packages/schema/test/fixtures/git/bin`): it prints fixtures, and the
// spec plays the server's `molly.git` RPC with it through the server's own parsers and state machine (`e2e/utils/git.ts`).
// The real plugin and runner are `packages/core/test/plugin/molly/git-rpc.test.ts`. Nothing reaches GitHub.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const model = { id: "quiet-model", name: "Quiet Model" }

const sessionID = "ses_git_one"

const LINK = "https://github.com/mollykitten/molly/pull/57"

const NEW_HEAD = "1111111111111111111111111111111111111111"

const ask = userMessage([userText("Add the git chip", { id: "prt_git_user" })], { id: "msg_git_user" })

// The window is not focused and nobody looks at this session, so a notification is shown; this one records them.
async function stubNotifications(page: Page) {
  await page.addInitScript(() => {
    const seen: { title: string; body: string }[] = []

    class FakeNotification {
      static permission = "granted"
      static requestPermission = async () => "granted"
      onclick: (() => void) | null = null
      constructor(title: string, options?: { body?: string }) {
        seen.push({ title, body: options?.body ?? "" })
        sessionStorage.setItem("molly-notified", JSON.stringify(seen))
      }
      close() {}
    }

    Object.defineProperty(window, "Notification", { value: FakeNotification, configurable: true })
    document.hasFocus = () => false
  })
}

const Notified = Schema.Array(Schema.Struct({ title: Schema.String, body: Schema.String }))

const notified = async (page: Page) => Schema.decodeUnknownSync(Notified)(JSON.parse(await page.evaluate(() => sessionStorage.getItem("molly-notified") ?? "[]")))

/** The text of a prompt the page posted. */
const promptText = (prompt: { body: unknown }) => Schema.decodeUnknownSync(Schema.Struct({ text: Schema.String }))(prompt.body).text

const trigger = (page: Page) => page.locator('[data-quiet="gitTrigger"]')

const popover = (page: Page) => page.locator('[data-quiet="gitPopover"]')

async function start(
  page: Page,
  git: ReturnType<typeof fakeGit>,
  input: { messages?: ReturnType<typeof assistantMessage>[]; prompts?: { sessionID: string; body: unknown }[]; branch?: string; plan?: Plan.Plan } = {},
) {
  await stubNotifications(page)

  return openSession(page, {
    name: "QuietGit",
    provider: provider(model),
    sessions: [
      {
        id: sessionID,
        title: "Add the git chip",
        model: { id: model.id, providerID: "opencode" },
        metadata: input.plan ? Plan.write({ id: sessionID }, input.plan) : undefined,
      },
    ],
    pageMessages: () => ({ items: [ask, ...(input.messages ?? [assistantMessage([textPart("prt_git_reply", "Done.")], { id: "msg_git_reply", parentID: ask.id })])] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" } }),
    rpc: git.rpc,
    vcs: { current: input.branch ?? "main", default: "main" },
    onPrompt: (prompt) => void input.prompts?.push(prompt),
  })
}

test("a link ties the session to a pull request; the chip says state, CI and conflicts; a failing CI is announced once and offers Fix CI", async ({ page }) => {
  const git = fakeGit()
  const prompts: { sessionID: string; body: unknown }[] = []
  await start(page, git, { prompts })

  // No pull request yet: the header shows the branch, and the popover offers to commit, open one or link one.
  await expect(trigger(page)).toContainText("main")
  await trigger(page).click()
  await expect(popover(page).locator('[data-quiet="gitCommit"]')).toBeVisible()
  await expect(popover(page).locator('[data-quiet="gitCreatePr"]')).toBeVisible()

  // Link it by its address.
  await popover(page).locator('[data-quiet="gitTarget"]').fill(LINK)
  await popover(page).locator('[data-quiet="gitLink"]').click()
  await expect(trigger(page)).toContainText("#57")
  await expect(trigger(page)).toContainText("Draft")
  await expect(trigger(page)).toContainText("CI running")
  await expect(popover(page).locator('[data-quiet="gitChecks"] li')).toHaveCount(2)
  // The sidebar shows it for a session that is not a sub-session too.
  await expect(page.locator('[data-quiet="sessionPr"]')).toContainText("#57")

  // The checks link out; what reviewers wrote is plain text.
  await expect(popover(page).locator('[data-quiet="gitRemarks"]')).toContainText("Could you add a test for the empty case?")
  await expect(popover(page).locator('[data-quiet="gitRemarks"]')).toContainText("requested changes")
  await page.keyboard.press("Escape")
  await expect(popover(page)).toHaveCount(0)

  // CI starts failing: a look (the popover's Refresh stands for the poll) shows how many, and the session is told once.
  git.ci("failing", NEW_HEAD)
  await trigger(page).click()
  await popover(page).locator('[data-quiet="gitRefresh"]').click()
  await expect(trigger(page)).toContainText("2 failing")
  await expect.poll(async () => (await notified(page)).map((item) => item.title)).toEqual(["CI failed on the pull request"])
  // Only the status and the session's name: nothing a check printed.
  expect((await notified(page))[0]?.body).toBe("Add the git chip")

  await popover(page).locator('[data-quiet="gitRefresh"]').click()
  await expect(trigger(page)).toContainText("2 failing")
  expect(await notified(page)).toHaveLength(1)

  // Fix CI asks the agent, with a fixed message that names the pull request and carries nothing from it.
  await expect(popover(page).locator('[data-quiet="git-fix_ci"]')).toBeVisible()
  await popover(page).locator('[data-quiet="git-fix_ci"]').click()
  await expect.poll(() => prompts.length).toBe(1)
  const text = promptText(prompts[0]!)
  expect(text).toContain("CI is failing on the pull request 57 in mollykitten/molly")
  expect(text).toContain("--repo github.com/mollykitten/molly")
  expect(text).not.toContain("e2e")
  // Nothing was merged.
  expect(git.calls().some((call) => call[1] === "merge")).toBe(false)
  git.dispose()
})

test("Auto-fix is off until the person turns it on, and then a failing CI on a new commit starts the fix on its own", async ({ page }) => {
  const git = fakeGit()
  const prompts: { sessionID: string; body: unknown }[] = []
  await start(page, git, { prompts })
  await trigger(page).click()
  await popover(page).locator('[data-quiet="gitTarget"]').fill("57")
  await popover(page).locator('[data-quiet="gitLink"]').click()
  await expect(trigger(page)).toContainText("#57")

  const switchEl = popover(page).locator('[data-quiet="gitAutoFixSwitch"]')
  await expect(switchEl).toHaveAttribute("aria-checked", "false")

  // Off: a failure is announced and nothing is sent.
  git.ci("failing", NEW_HEAD)
  await popover(page).locator('[data-quiet="gitRefresh"]').click()
  await expect(trigger(page)).toContainText("2 failing")
  await expect.poll(async () => (await notified(page)).length).toBe(1)
  expect(prompts).toHaveLength(0)

  // On: the next commit that fails starts a turn, once.
  await switchEl.click()
  await expect(switchEl).toHaveAttribute("aria-checked", "true")
  git.ci("failing", "2222222222222222222222222222222222222222")
  await popover(page).locator('[data-quiet="gitRefresh"]').click()
  await expect.poll(() => prompts.length).toBe(1)
  expect(promptText(prompts[0]!)).toContain("CI is failing")
  await popover(page).locator('[data-quiet="gitRefresh"]').click()
  await page.waitForTimeout(300)
  expect(prompts).toHaveLength(1)
  git.dispose()
})

test("Merge asks first, never merges on its own, and merges the commit that was seen", async ({ page }) => {
  const git = fakeGit()
  await start(page, git)
  await trigger(page).click()
  await popover(page).locator('[data-quiet="gitTarget"]').fill(LINK)
  await popover(page).locator('[data-quiet="gitLink"]').click()
  await expect(trigger(page)).toContainText("#57")

  // A draft with CI still running offers no Merge.
  await expect(popover(page).locator('[data-quiet="git-merge"]')).toHaveCount(0)

  git.ready()
  git.ci("passing")
  await popover(page).locator('[data-quiet="gitRefresh"]').click()
  await expect(trigger(page)).toContainText("Open")
  await expect(trigger(page)).toContainText("CI passing")
  await popover(page).locator('[data-quiet="git-merge"]').click()

  const confirm = popover(page).locator('[data-quiet="gitMergeConfirm"]')
  await expect(confirm).toContainText("Merge #57 into molly-base?")
  expect(git.calls().some((call) => call[1] === "merge")).toBe(false)
  await confirm.getByRole("button", { name: "Cancel" }).click()
  await expect(confirm).toHaveCount(0)
  expect(git.calls().some((call) => call[1] === "merge")).toBe(false)

  await popover(page).locator('[data-quiet="git-merge"]').click()
  await confirm.getByRole("radio", { name: "Rebase and merge" }).click()
  await confirm.locator('[data-quiet="gitMergeConfirmButton"]').click()
  await expect(trigger(page)).toContainText("Merged")
  const merged = git.calls().find((call) => call[1] === "merge")!
  expect(merged).toEqual(["pr", "merge", "57", "--repo", "github.com/mollykitten/molly", "--rebase", "--match-head-commit", "9f2c1a7e5b0d4c33a1f8e6d2b7a90c4e1d5f6a38"])
  expect(merged.some((argument) => argument.includes("auto") || argument.includes("admin"))).toBe(false)
  git.dispose()
})

test("a pull request the agent opened with gh pr create becomes the session's own", async ({ page }) => {
  const git = fakeGit()

  const opened = assistantMessage(
    [
      textPart("prt_git_opened", "Opened the pull request."),
      shell("tool_git_create", "completed", `${LINK}\n`, "gh pr create --draft --repo mollykitten/molly --title 'Add the git chip'"),
    ],
    { id: "msg_git_opened", parentID: ask.id },
  )

  // The fixture's pull request is from `dd-git`: the session is on that branch.
  await start(page, git, { messages: [opened], branch: "dd-git" })

  await expect(trigger(page)).toContainText("#57")
  await expect(page.locator('[data-quiet="sessionPr"]')).toContainText("#57")
  git.dispose()
})

test("Unlink holds: the agent's own command does not tie the pull request again, not even after a reload", async ({ page }) => {
  const git = fakeGit()

  const opened = assistantMessage(
    [textPart("prt_git_opened2", "Opened the pull request."), shell("tool_git_create2", "completed", `${LINK}\n`, "gh pr create --draft --repo mollykitten/molly")],
    { id: "msg_git_opened2", parentID: ask.id },
  )

  await start(page, git, { messages: [opened], branch: "dd-git" })
  await expect(trigger(page)).toContainText("#57")

  await trigger(page).click()
  await popover(page).locator('[data-quiet="gitUnlink"]').click()
  await expect(trigger(page)).not.toContainText("#57")
  await expect(page.locator('[data-quiet="sessionPr"]')).toHaveCount(0)

  await page.reload()
  await expect(trigger(page)).toContainText("dd-git")
  await page.waitForTimeout(800)
  await expect(trigger(page)).not.toContainText("#57")

  // Linking it by hand is the person's call, and it holds.
  await trigger(page).click()
  await popover(page).locator('[data-quiet="gitTarget"]').fill(LINK)
  await popover(page).locator('[data-quiet="gitLink"]').click()
  await expect(trigger(page)).toContainText("#57")
  git.dispose()
})

test("a reply button is sent as the person's message, marked as a button press", async ({ page }) => {
  const git = fakeGit()
  const prompts: { sessionID: string; body: unknown }[] = []

  const done = assistantMessage(
    [
      textPart("prt_git_reply1", "Two ways to go."),
      toolPart("tool_wrap3", "wrap_up", "completed", { recap: "The tests are slow.", ask: "Run the slow ones too?", actions: [{ label: "Skip them" }, { label: "Run them" }] }),
    ],
    { id: "msg_git_reply1", parentID: ask.id },
  )

  await start(page, git, { messages: [done], prompts })

  await page.locator('[data-quiet="wrapup"]').getByRole("button", { name: "Skip them" }).click()
  await expect.poll(() => prompts.length).toBe(1)
  const sent = Schema.decodeUnknownSync(Schema.Struct({ text: Schema.String, metadata: Schema.Struct({ source: Schema.String }) }))(prompts[0]!.body)
  expect(sent).toMatchObject({ text: "Skip them", metadata: { source: "molly.git.reply" } })
  git.dispose()
})

test("a link in anything but a command that creates one is not the session's pull request", async ({ page }) => {
  const git = fakeGit()

  const read = assistantMessage(
    [textPart("prt_git_read", "Read it."), shell("tool_git_cat", "completed", `see ${LINK}\n`, "cat NOTES.md")],
    { id: "msg_git_read", parentID: ask.id },
  )

  await start(page, git, { messages: [read] })

  await expect(trigger(page)).toContainText("main")
  await expect(trigger(page)).not.toContainText("#57")
  await expect(page.locator('[data-quiet="sessionPr"]')).toHaveCount(0)
  git.dispose()
})

test("the next-step box shows the agent's recap, one question and Commit / Create PR; a button sends the fixed message", async ({ page }) => {
  const git = fakeGit()
  const prompts: { sessionID: string; body: unknown }[] = []

  const done = assistantMessage(
    [
      textPart("prt_git_done", "The chip is in."),
      toolPart("tool_wrap", "wrap_up", "completed", {
        recap: "The git chip and its popover are in, and the tests pass. Nothing is committed yet.",
        ask: "Commit the work and open a pull request?",
        actions: [{ action: "commit" }, { action: "create_pr" }],
      }),
    ],
    { id: "msg_git_done", parentID: ask.id },
  )

  // A turn is often several assistant messages: the tool call in one, the model's last words in the next.
  const last = assistantMessage([textPart("prt_git_tail", "That is everything.")], { id: "msg_git_tail", parentID: ask.id })
  await start(page, git, { messages: [done, last], prompts })

  const box = page.locator('[data-quiet="wrapup"]')
  await expect(box).toBeVisible()
  await expect(box.locator('[data-quiet="wrapupRecap"]')).toContainText("The git chip and its popover are in")
  await expect(box.locator('[data-quiet="wrapupAsk"]')).toHaveText("Commit the work and open a pull request?")
  await expect(box.getByRole("button")).toHaveText(["Commit", "Create PR"])
  // The tool call is the box, not a row of the actions group.
  await expect(page.getByText("wrap_up")).toHaveCount(0)

  await box.locator('[data-quiet="wrapup-create_pr"]').click()
  await expect.poll(() => prompts.length).toBe(1)
  const text = promptText(prompts[0]!)
  expect(text).toContain("draft pull request")
  expect(text).toContain("Do not merge")
  git.dispose()
})

test("a button of the box that makes no sense now is not offered, and Merge only opens the confirmation", async ({ page }) => {
  const git = fakeGit()
  git.ready()
  git.ci("passing")

  const done = assistantMessage(
    [
      textPart("prt_git_done2", "Everything is green."),
      toolPart("tool_wrap2", "wrap_up", "completed", {
        recap: "Checks passed and it merges cleanly.",
        ask: "Merge it?",
        actions: [{ action: "merge" }, { label: "Not now" }],
      }),
    ],
    { id: "msg_git_done2", parentID: ask.id },
  )

  await start(page, git, { messages: [done] })

  // Without a pull request there is nothing to merge, so the question has no Merge button.
  await expect(page.locator('[data-quiet="wrapup"] [data-quiet="wrapup-merge"]')).toHaveCount(0)
  await expect(page.locator('[data-quiet="wrapup"]').getByRole("button", { name: "Not now" })).toBeVisible()

  await trigger(page).click()
  await popover(page).locator('[data-quiet="gitTarget"]').fill(LINK)
  await popover(page).locator('[data-quiet="gitLink"]').click()
  await expect(trigger(page)).toContainText("#57")
  await page.keyboard.press("Escape")

  const merge = page.locator('[data-quiet="wrapup"] [data-quiet="wrapup-merge"]')
  await expect(merge).toBeVisible()
  await merge.click()
  await expect(popover(page).locator('[data-quiet="gitMergeConfirm"]')).toBeVisible()
  expect(git.calls().some((call) => call[1] === "merge")).toBe(false)
  git.dispose()
})

test("under the last message the plan comes first and the next-step box after it, and the box replaces the waiting line", async ({ page }) => {
  const git = fakeGit()
  const started = Plan.apply([], { items: [{ content: "Read" }, { content: "Edit" }, { content: "Test" }] })

  if (!started.ok) throw new Error(started.error)

  const done = assistantMessage(
    [
      textPart("prt_git_order", "Edited."),
      toolPart("tool_wrap_order", "wrap_up", "completed", { recap: "Edited; the tests are not run.", ask: "Run them?", actions: [{ label: "Run them" }] }),
    ],
    { id: "msg_git_order", parentID: ask.id },
  )

  await start(page, git, { messages: [done], plan: started.plan })

  const plan = page.locator('[data-quiet="plan"]')
  const box = page.locator('[data-quiet="wrapup"]')

  await expect(plan).toBeVisible()
  await expect(box).toBeVisible()
  expect((await plan.boundingBox())!.y).toBeLessThan((await box.boundingBox())!.y)
  await expect(page.getByText("Waiting for your reply")).toHaveCount(0)
  git.dispose()
})
