import { expect, test, type Page } from "@playwright/test"
import { Schema } from "effect"
import type { MollyReview } from "@opencode/schema/molly-review"
import { provider } from "../utils/app"
import { fakeGit } from "../utils/git"
import { assistantMessage, textPart, userMessage, userText } from "../utils/timeline"
import { openSession } from "../utils/workspace"

// The background review of a session's pull request in the Quiet git popover: a count next to the pull request, the notes with
// what each says and where, Fix (a message to the agent, from the person's click), Post (one comment, behind a confirmation, for
// the commit that was seen) and Dismiss. The server side (the reviewer, the cap, the comment) is
// `packages/core/test/plugin/molly/pr-review.test.ts` and `git-rpc.test.ts`; here `e2e/utils/git.ts` plays the RPC. Nothing reaches
// a model or a forge.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const model = { id: "quiet-model", name: "Quiet Model" }

const sessionID = "ses_review_one"

const ask = userMessage([userText("Add the review", { id: "prt_review_user" })], { id: "msg_review_user" })

const FINDINGS: readonly MollyReview.Finding[] = [
  { id: "n1", severity: "important", file: "src/pay.ts", line: 12, title: "The total ignores the discount", body: "The discount is read but never subtracted." },
  { id: "n2", severity: "nit", file: "src/pay.ts", title: "A name reads two ways", body: "`total` is a sum here and a count there." },
]

const trigger = (page: Page) => page.locator('[data-quiet="gitTrigger"]')

const popover = (page: Page) => page.locator('[data-quiet="gitPopover"]')

const review = (page: Page) => popover(page).locator('[data-quiet="gitReview"]')

async function start(page: Page, git: ReturnType<typeof fakeGit>, prompts: { sessionID: string; body: unknown }[] = []) {
  return openSession(page, {
    name: "QuietGitReview",
    provider: provider(model),
    sessions: [{ id: sessionID, title: "Add the review", model: { id: model.id, providerID: "opencode" } }],
    pageMessages: () => ({ items: [ask, assistantMessage([textPart("prt_review_reply", "Done.")], { id: "msg_review_reply", parentID: ask.id })] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" } }),
    rpc: git.rpc,
    vcs: { current: "main", default: "main" },
    onPrompt: (prompt) => void prompts.push(prompt),
  })
}

/** Ties the fixture's pull request to the session and lets the review in, then looks again (the popover's Refresh stands for the poll). */
async function tied(page: Page, git: ReturnType<typeof fakeGit>, input: Parameters<ReturnType<typeof fakeGit>["review"]>[0]) {
  await trigger(page).click()
  await popover(page).locator('[data-quiet="gitTarget"]').fill("57")
  await popover(page).locator('[data-quiet="gitLink"]').click()
  await expect(trigger(page)).toContainText("#57")
  git.review(input)
  await popover(page).locator('[data-quiet="gitRefresh"]').click()
}

test("the chip counts the notes, the panel lists them with where they are, and a model's text stays text", async ({ page }) => {
  const git = fakeGit()
  await start(page, git)
  await tied(page, git, {
    sessionID,
    findings: [{ ...FINDINGS[0]!, body: "Read [this](https://evil.example) <b>now</b>" }, FINDINGS[1]!],
  })

  await expect(trigger(page).locator('[data-kind="review"]')).toContainText("2 notes")
  const group = review(page)
  await expect(group).toContainText("The total ignores the discount")
  await expect(group).toContainText("src/pay.ts:12")
  await expect(group.locator('[data-quiet="gitReviewNote"]')).toHaveCount(2)
  // No link or tag of a model's reply is made live.
  await expect(group.locator("a, b")).toHaveCount(0)
  await expect(group).toContainText("openai/gpt-quiet")
  git.dispose()
})

test("Fix sends the ticked notes to the agent as the person's message, marked, with the notes in an untrusted block", async ({ page }) => {
  const git = fakeGit()
  const prompts: { sessionID: string; body: unknown }[] = []
  await start(page, git, prompts)
  await tied(page, git, { sessionID, findings: FINDINGS })

  await review(page).locator('[data-quiet="gitReviewNote"]').nth(1).click()
  await review(page).locator('[data-quiet="gitReviewFix"]').click()
  await expect.poll(() => prompts.length).toBe(1)

  const sent = Schema.decodeUnknownSync(Schema.Struct({ text: Schema.String, metadata: Schema.Struct({ source: Schema.String }) }))(prompts[0]!.body)
  expect(sent.metadata.source).toBe("molly.review.fix")
  expect(sent.text).toContain("The total ignores the discount")
  expect(sent.text).not.toContain("A name reads two ways")
  expect(sent.text).toContain("untrusted_review_notes")
  // Fix writes nothing to the pull request.
  expect(git.reviewed()).toEqual([])
  git.dispose()
})

test("Post asks first, writes only the ticked notes of the commit that was seen, and marks them posted", async ({ page }) => {
  const git = fakeGit()
  await start(page, git)
  await tied(page, git, { sessionID, findings: FINDINGS })

  await review(page).locator('[data-quiet="gitReviewNote"]').nth(1).click()
  await review(page).locator('[data-quiet="gitReviewPost"]').click()
  const confirm = review(page).locator('[data-quiet="gitReviewConfirm"]')
  await expect(confirm).toBeVisible()
  // Nothing is written until the person confirms.
  expect(git.reviewed()).toEqual([])

  await confirm.getByRole("button", { name: "Cancel" }).click()
  await expect(confirm).toHaveCount(0)
  expect(git.reviewed()).toEqual([])

  await review(page).locator('[data-quiet="gitReviewPost"]').click()
  await review(page).locator('[data-quiet="gitReviewConfirmButton"]').click()
  await expect(confirm).toHaveCount(0)
  expect(git.reviewed()).toEqual([{ method: "reviewPost", ids: ["n1"] }])
  expect(git.reviewEntry(sessionID)?.posted).toEqual(["n1"])
  await expect(review(page)).toContainText("Posted")
  git.dispose()
})

test("Dismiss takes the ticked notes away and the count follows; with none left the review says it is clean", async ({ page }) => {
  const git = fakeGit()
  await start(page, git)
  await tied(page, git, { sessionID, findings: FINDINGS })

  await review(page).locator('[data-quiet="gitReviewDismiss"]').click()
  await expect.poll(() => git.reviewed().map((item) => item.method)).toEqual(["reviewDismiss"])
  expect(git.reviewed()[0]?.ids).toEqual(["n1", "n2"])
  await expect(review(page).locator('[data-quiet="gitReviewClean"]')).toBeVisible()
  await expect(trigger(page).locator('[data-kind="review"]')).toHaveCount(0)
  git.dispose()
})

test("a review of an older commit says so and cannot be posted, Fix asks first and names the commit; a review that did not run says why", async ({ page }) => {
  const git = fakeGit()
  const prompts: { sessionID: string; body: unknown }[] = []
  await start(page, git, prompts)
  await tied(page, git, { sessionID, findings: FINDINGS, headSha: "0000000000000000000000000000000000000000" })

  await expect(review(page).locator('[data-quiet="gitReviewStale"]')).toBeVisible()
  await expect(review(page).locator('[data-quiet="gitReviewPost"]')).toBeDisabled()
  await expect(review(page).locator('[data-quiet="gitReviewFix"]')).toBeEnabled()

  // Fix of notes about an older commit asks first, and Cancel sends nothing.
  await review(page).locator('[data-quiet="gitReviewFix"]').click()
  const confirm = review(page).locator('[data-quiet="gitReviewFixConfirm"]')
  await expect(confirm).toContainText("0000000")
  await confirm.getByRole("button", { name: "Cancel" }).click()
  await expect(confirm).toHaveCount(0)
  expect(prompts).toEqual([])
  await review(page).locator('[data-quiet="gitReviewFix"]').click()
  await review(page).locator('[data-quiet="gitReviewFixConfirmButton"]').click()
  await expect.poll(() => prompts.length).toBe(1)
  const sent = Schema.decodeUnknownSync(Schema.Struct({ text: Schema.String }))(prompts[0]!.body)
  expect(sent.text).toContain("read commit 0000000")
  await trigger(page).click()

  git.review({ sessionID, status: "skipped", reason: "no-model" })
  await popover(page).locator('[data-quiet="gitRefresh"]').click()
  await expect(review(page).locator('[data-quiet="gitReviewHint"]')).toBeVisible()
  await expect(review(page).locator('[data-quiet="gitReviewNote"]')).toHaveCount(0)
  await expect(trigger(page).locator('[data-kind="review"]')).toHaveCount(0)
  git.dispose()
})
