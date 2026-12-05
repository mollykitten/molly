import { expect, test, type Page } from "@playwright/test"
import type { JsonValue } from "@opencode/client/promise"
import { provider } from "../utils/app"
import { assistantMessage, textPart, toolPart, userMessage, userText } from "../utils/timeline"
import { openSession } from "../utils/workspace"

// The plan in molly's Quiet shell: the agent's `update_plan` calls become one checklist pinned under the last message.
// It reads "3 of 6" while closed, lists its steps when opened, changes in place as the agent advances, never appears as
// rows of the transcript, and shows as progress on the session's row in the sidebar.
//
// The server here is a mock that plays the model: each message to the session adds the next `update_plan` call to the
// transcript, with the plan the real tool would report. The tool itself is `packages/core/test/tool-plan.test.ts`.

const NAME = "QuietPlan"

const model = { id: "quiet-model", name: "Quiet Model" }

const parentID = "ses_plan_parent"

// A real session id is `ses_` and 26 characters: a step names a session only by that.
const childID = `ses_child${"0".repeat(21)}`

type Status = "pending" | "in_progress" | "completed" | "skipped"

type Step = { content: string; status: Status; session?: string }

const STEPS = ["Read the code", "Edit the module", "Run the tests"]

const plan = (...statuses: Status[]): Step[] => statuses.map((status, index) => ({ content: STEPS[index], status }))

// A completed call, the way the tool reports it: the whole plan as it stands, in the metadata.
const call = (id: string, input: Record<string, JsonValue | undefined>, steps: Step[]) =>
  toolPart(id, "update_plan", "completed", input, { metadata: { plan: steps.map((item) => ({ ...item })) }, output: "Plan updated" })

const sidebar = (page: Page) => page.locator('[data-quiet="sidebar"]')

const card = (page: Page) => page.locator('[data-quiet="plan"]')

const count = (page: Page) => page.locator('[data-quiet="planCount"]')

async function reload(page: Page) {
  await page.reload()
  await expect(sidebar(page)).toBeVisible()
}

async function send(page: Page, text: string) {
  const editor = page.locator('[data-component="composer-editor"]')

  await editor.fill(text)
  await page.keyboard.press("Enter")
}

test("update_plan, advance and done pin one list under the last message and move it in place", async ({ page }) => {
  const created = 1700000000000
  const stage = { value: 0 }

  const ask = userMessage([userText("Fix the parser and test it.", { id: "prt_ask" })], { id: "msg_ask", created })

  const reply = (id: string, text: string, tools: ReturnType<typeof call>[], at: number) =>
    assistantMessage([textPart(`prt_${id}`, text), ...tools], { id: `msg_${id}`, parentID: ask.id, created: at })

  // What the model said at each stage; every stage keeps the messages before it, as a transcript does.
  const first = reply("first", "I'll start with the parser.", [
    call("tool_plan_1", { items: STEPS.map((content) => ({ content })) }, plan("in_progress", "pending", "pending")),
  ], created + 1000)

  const second = reply("second", "The parser is read; editing now.", [
    call("tool_plan_2", { advance: true }, plan("completed", "in_progress", "pending")),
  ], created + 2000)

  const third = reply("third", "All done.", [
    call("tool_plan_3", { done: [2, 3] }, plan("completed", "completed", "completed")),
  ], created + 3000)

  const history = () => [ask, first, second, third].slice(0, stage.value + 1)

  const { sessions } = await openSession(page, {
    name: NAME,
    provider: provider(model),
    sessions: [{ id: parentID, title: "Parser fix", model: { id: model.id, providerID: "opencode" }, time: { created, updated: created } }],
    pageMessages: () => ({ items: history() }),
    onPrompt: (prompt) => {
      if (prompt.sessionID !== parentID) return
      // Each message moves the model one step on; a message that arrives twice moves it once.
      const sent = ["Fix the parser", "Go on", "Finish up"].findIndex((text) => JSON.stringify(prompt.body).includes(text)) + 1

      if (sent <= stage.value) return
      stage.value = sent
      const steps = [plan("in_progress", "pending", "pending"), plan("completed", "in_progress", "pending"), plan("completed", "completed", "completed")][stage.value - 1]
      const target = sessions.find((item) => item.id === parentID)

      // The server keeps the plan in the session's metadata too; the sidebar reads it there.
      if (target) Object.assign(target, { metadata: { "molly.plan": { sessionID: parentID, steps } } })
    },
  })

  // No plan yet: nothing is pinned.
  await expect(card(page)).toHaveCount(0)

  // The first call sets the plan. Closed, the card is one line: the step in progress and how far along.
  await send(page, "Fix the parser and test it.")
  await expect.poll(() => stage.value).toBe(1)
  await reload(page)
  await expect(card(page)).toHaveCount(1)
  await expect(card(page).getByRole("button")).toContainText("Read the code")
  await expect(count(page)).toHaveText("0 of 3")
  await expect(card(page).getByRole("list")).toHaveCount(0)

  // The plan is not rows of the conversation: the call is not an action of the turn.
  await expect(page.locator('[data-quiet="toolGroup"]')).toHaveCount(0)
  await expect(page.getByText("update_plan")).toHaveCount(0)

  // The session's row carries the progress.
  await expect(sidebar(page).locator('[data-quiet="planProgress"]')).toHaveText("0/3")

  // Advance: the same single card, one step further.
  await send(page, "Go on.")
  await expect.poll(() => stage.value).toBe(2)
  await reload(page)
  await expect(card(page)).toHaveCount(1)
  await expect(card(page).getByRole("button")).toContainText("Edit the module")
  await expect(count(page)).toHaveText("1 of 3")
  await expect(sidebar(page).locator('[data-quiet="planProgress"]')).toHaveText("1/3")

  // A click opens it: every step, with its status.
  await card(page).getByRole("button").click()
  const steps = card(page).getByRole("listitem")
  await expect(steps).toHaveText(STEPS)
  await expect(steps.nth(0).getByRole("img", { name: "Done" })).toBeVisible()
  await expect(steps.nth(1).getByRole("img", { name: "In progress" })).toBeVisible()
  await expect(steps.nth(2).getByRole("img", { name: "To do" })).toBeVisible()
  await expect(card(page).getByRole("button")).toHaveAttribute("aria-expanded", "true")

  // The card is the last thing of the conversation, under the last reply.
  const lastReply = page.locator('[data-quiet="assistant"]').last()
  await expect(lastReply.locator('[data-quiet="plan"]')).toHaveCount(1)

  // Done: all three finish; there is nothing left to show in the sidebar.
  await send(page, "Finish up.")
  await expect.poll(() => stage.value).toBe(3)
  await reload(page)
  await expect(card(page)).toHaveCount(1)
  await expect(count(page)).toHaveText("3 of 3")
  await expect(sidebar(page).locator('[data-quiet="planProgress"]')).toHaveCount(0)
})

test("a step that a sub-session does shows that session's live state", async ({ page }) => {
  const created = 1700000000000

  const steps: Step[] = [
    { content: "Write the notes", status: "in_progress", session: childID },
    { content: "Review them", status: "pending" },
  ]

  const ask = userMessage([userText("Get the notes written.", { id: "prt_ask" })], { id: "msg_ask", created })

  const reply = assistantMessage(
    [textPart("prt_reply", "A worker writes them."), call("tool_plan", { items: steps }, steps)],
    { id: "msg_reply", parentID: ask.id, created: created + 1000 },
  )

  await openSession(page, {
    name: NAME,
    provider: provider(model),
    sessions: [
      { id: parentID, title: "Release notes", model: { id: model.id, providerID: "opencode" }, time: { created, updated: created } },
      { id: childID, title: "Write the notes", time: { created: created + 500, updated: created + 500 } },
    ],
    pageMessages: (sessionID) => ({ items: sessionID === parentID ? [ask, reply] : [] }),
    sessionStatus: () => ({ [childID]: { type: "running" } }),
  })

  await expect(card(page)).toHaveCount(1)
  await card(page).getByRole("button").click()
  await expect(card(page).getByRole("listitem").nth(0).getByRole("img", { name: "Working" })).toBeVisible()
  // The step with no session has no state of its own.
  await expect(card(page).getByRole("listitem").nth(1).getByRole("img", { name: /Working|Idle|Waiting|Failed/ })).toHaveCount(0)
})

test("a rejected call leaves the plan as it was", async ({ page }) => {
  const created = 1700000000000
  const ask = userMessage([userText("Go.", { id: "prt_ask" })], { id: "msg_ask", created })

  const rejected = assistantMessage(
    [
      textPart("prt_reply", "Trying to advance twice."),
      call("tool_plan_ok", { items: STEPS.map((content) => ({ content })) }, plan("in_progress", "pending", "pending")),
      toolPart("tool_plan_bad", "update_plan", "error", { done: [9] }, { error: "Step 9 does not exist; the plan has 3." }),
    ],
    { id: "msg_reply", parentID: ask.id, created: created + 1000 },
  )

  await openSession(page, {
    name: NAME,
    provider: provider(model),
    sessions: [{ id: parentID, title: "Parser fix", model: { id: model.id, providerID: "opencode" }, time: { created, updated: created } }],
    pageMessages: () => ({ items: [ask, rejected] }),
  })
  await expect(count(page)).toHaveText("0 of 3")
})

test("the plan stored with a session shows when no loaded message holds a call", async ({ page }) => {
  const created = 1700000000000

  const stored: Step[] = [
    { content: "Read the code", status: "completed" },
    { content: "Edit the module", status: "in_progress" },
    { content: "Write the notes", status: "skipped" },
  ]

  const ask = userMessage([userText("Carry on.", { id: "prt_ask" })], { id: "msg_ask", created })
  const reply = assistantMessage([textPart("prt_reply", "Working on it.")], { id: "msg_reply", parentID: ask.id, created: created + 1000 })

  await openSession(page, {
    name: NAME,
    provider: provider(model),
    sessions: [
      {
        id: parentID,
        title: "Parser fix",
        model: { id: model.id, providerID: "opencode" },
        time: { created, updated: created },
        metadata: { "molly.plan": { sessionID: parentID, steps: stored } },
      },
    ],
    pageMessages: () => ({ items: [ask, reply] }),
  })

  await expect(card(page)).toHaveCount(1)
  await expect(card(page).getByRole("button")).toContainText("Edit the module")
  await expect(count(page)).toHaveText("1 of 3")

  // The session is idle, so the plan it left open shows muted in the sidebar.
  const progress = sidebar(page).locator('[data-quiet="planProgress"]')
  await expect(progress).toHaveText("1/3")
  await expect(progress).toHaveAttribute("data-live", "false")

  // A dropped step is shown as such and does not count as done.
  await card(page).getByRole("button").click()
  await expect(card(page).getByRole("listitem").nth(2).getByRole("img", { name: "Skipped" })).toBeVisible()
})
