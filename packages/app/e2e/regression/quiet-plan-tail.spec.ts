import { mkdirSync } from "node:fs"
import { expect, test, type Page } from "@playwright/test"
import { Plan } from "@opencode/schema/molly-plan"
import { provider, sessionHref } from "../utils/app"
import { assistantMessage, textPart, toolPart, userMessage, userText } from "../utils/timeline"
import { expectSessionTitle } from "../utils/waits"
import { mockWorkspace } from "../utils/workspace"

// What stands under the last message when the plan card of an approval, the session's task list and the next-step box meet:
// the plan waiting for approval first (it is what the agent asks now), then the list (what it will do), then the box (what it asks
// when it is done). Pictures of it in both schemes when `PM_SHOTS` names a directory.

const NAME = "QuietPlanTail"

const model = { id: "quiet-model", name: "Quiet Model" }

const sessionID = "ses_plan_tail"

const ask = userMessage([userText("Refactor the parser and test it.", { id: "prt_tail_ask" })], { id: "msg_tail_ask", created: 1700000000000 })

const steps: Plan.Plan = [
  { content: "Read the code", status: "completed" },
  { content: "Split the lexer out", status: "in_progress" },
  { content: "Run the tests", status: "pending" },
]

const planRequest = {
  id: "perm_plan_tail",
  sessionID,
  action: "plan.approve",
  resources: ["plan"],
  metadata: { plan: "# Refactor the parser\n\nSplit the **lexer** out first:\n\n- move the tokens\n- add tests" },
  save: [],
}

const working = assistantMessage([textPart("prt_tail_text", "I read the parser and have a plan.")], { id: "msg_tail_a", parentID: ask.id })

const done = assistantMessage(
  [
    textPart("prt_tail_done", "The lexer is split out."),
    toolPart("tool_tail_wrap", "wrap_up", "completed", {
      recap: "The lexer is out and the tests pass. Nothing is committed yet.",
      ask: "Commit the work and open a pull request?",
      actions: [{ action: "commit" }, { action: "create_pr" }],
    }),
  ],
  { id: "msg_tail_done", parentID: ask.id },
)

async function open(page: Page, input: { scheme: "light" | "dark"; waiting: boolean }) {
  await page.addInitScript((scheme) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", scheme)
  }, input.scheme)

  await mockWorkspace(page, {
    name: NAME,
    provider: provider(model),
    sessions: [{ id: sessionID, title: "Refactor the parser", model: { id: model.id, providerID: "opencode" }, metadata: Plan.write({ id: sessionID }, steps) }],
    pageMessages: () => ({ items: [ask, input.waiting ? working : done] }),
    sessionStatus: () => ({ [sessionID]: { type: input.waiting ? "running" : "idle" } }),
    ...(input.waiting ? { permissions: [{ ...planRequest }], sessionPermissions: { [sessionID]: [{ ...planRequest }] } } : {}),
    onRpc: ({ rpcID, method }) => (rpcID === "molly.sandbox" && method === "status" ? { mode: "on", network: false, permissionMode: "plan" } : undefined),
  })

  await page.goto(sessionHref(sessionID))
  await expectSessionTitle(page, "Refactor the parser")
}

const top = async (page: Page, selector: string) => {
  const box = await page.locator(selector).boundingBox()

  if (!box) throw new Error(`${selector} has no box`)

  return box.y
}

const shots = process.env.PM_SHOTS

for (const scheme of ["light", "dark"] as const) {
  test(`a plan waiting for approval stands above the task list (${scheme})`, async ({ page }) => {
    await open(page, { scheme, waiting: true })

    await expect(page.locator('[data-quiet="planCard"]')).toBeVisible()
    await expect(page.locator('[data-quiet="plan"]')).toBeVisible()

    expect(await top(page, '[data-quiet="planCard"]')).toBeLessThan(await top(page, '[data-quiet="plan"]'))

    if (shots) {
      mkdirSync(shots, { recursive: true })
      await page.screenshot({ path: `${shots}/tail-card-list-${scheme}.png` })
    }
  })

  test(`the task list stands above the next-step box (${scheme})`, async ({ page }) => {
    await open(page, { scheme, waiting: false })

    await expect(page.locator('[data-quiet="wrapup"]')).toBeVisible()
    await expect(page.locator('[data-quiet="plan"]')).toBeVisible()
    await expect(page.locator('[data-quiet="planCard"]')).toHaveCount(0)

    expect(await top(page, '[data-quiet="plan"]')).toBeLessThan(await top(page, '[data-quiet="wrapup"]'))

    if (shots) {
      mkdirSync(shots, { recursive: true })
      await page.screenshot({ path: `${shots}/tail-list-box-${scheme}.png` })
    }
  })
}
