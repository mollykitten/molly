import { expect, test, type Page } from "@playwright/test"
import type { OpenCodeEvent, SessionInboxInfo, SessionMessageInfo, ShellInfo } from "@opencode/client/promise"
import { PromptInput } from "@opencode/schema/prompt-input"
import { SessionInbox } from "@opencode/schema/session-inbox"
import { SessionMessage } from "@opencode/schema/session-message"
import { Schema } from "effect"
import { holdRoute, provider } from "../utils/app"
import type { MockServerConfig } from "../utils/mock-server"
import { openSession } from "../utils/workspace"

const sessionID = "ses_session_queue_regression"

// The session.prompt payload, as the server's endpoint validates it.
const PromptBody = Schema.Struct({
  id: SessionMessage.ID.pipe(Schema.optional),
  ...PromptInput.Prompt.fields,
  metadata: SessionInbox.UserPayload.fields.metadata,
  delivery: SessionInbox.Delivery.pipe(Schema.optional),
  resume: Schema.Boolean.pipe(Schema.optional),
})

const decodePromptBody = Schema.decodeUnknownSync(PromptBody)

type InboxRow = {
  id: string
  sessionID: string
  time: { created: number }
  type: "user"
  payload: {
    text: string
    metadata?: typeof PromptBody.Type.metadata
    files?: Extract<SessionInboxInfo, { type: "user" }>["payload"]["files"]
    agents?: Extract<SessionInboxInfo, { type: "user" }>["payload"]["agents"]
  }
  delivery: SessionInbox.Delivery
}

function storedFile(file: NonNullable<typeof PromptBody.Type.files>[number]) {
  const inline = file.uri.startsWith("data:")

  const stored: NonNullable<InboxRow["payload"]["files"]>[number] = {
    data: inline ? file.uri.slice(file.uri.indexOf(",") + 1) : "",
    mime: inline ? file.uri.slice("data:".length, file.uri.indexOf(";")) : "text/plain",
    source: inline ? { type: "inline" } : { type: "uri", uri: file.uri },
    name: file.name,
    description: file.description,
    mention: file.mention,
  }

  return stored
}

function createQueueMock(seed: string[], messages: SessionMessageInfo[] = []) {
  const rows: InboxRow[] = seed.map((text, index) => ({
    id: `inb_seed_${index + 1}`,
    sessionID,
    time: { created: 1700000000000 + index },
    type: "user",
    payload: { text },
    delivery: "queue",
  }))

  const events: OpenCodeEvent[] = []
  const prompts: (typeof PromptBody.Type)[] = []
  const compactions: SessionInboxInfo[] = []
  const changes: { inboxID: string; action: "cancel" | "steer" | "queue" }[] = []
  const log: string[] = []
  // Live background shell commands (`GET /api/shell`).
  const shells: ShellInfo[] = []
  let sequence = 0

  const emit = <Type extends OpenCodeEvent["type"]>(
    type: Type,
    data: Extract<OpenCodeEvent, { type: Type }>["data"],
  ) => {
    sequence += 1
    // SAFETY: `type` selects `data` from the same OpenCodeEvent member, so the pair is that member.
    events.push({
      id: `evt_queue_${sequence}`,
      type,
      created: Date.now(),
      durable: { aggregateID: sessionID, seq: sequence, version: type === "session.tool.success" ? 2 : 1 },
      data,
    } as OpenCodeEvent)
  }

  return {
    rows,
    compactions,
    prompts,
    changes,
    log,
    messages,
    shells,
    emit,
    events: () => events.splice(0),
    onPrompt: (input: Parameters<NonNullable<MockServerConfig["onPrompt"]>>[0]) => {
      const body = decodePromptBody(input.body)
      prompts.push(body)
      log.push(`prompt:${body.delivery ?? "steer"}`)

      const row: InboxRow = {
        id: body.id ?? `inb_mock_${sequence}`,
        sessionID: input.sessionID,
        time: { created: Date.now() },
        type: "user",
        payload: { text: body.text },
        delivery: body.delivery ?? "steer",
      }

      if (body.metadata !== undefined) row.payload.metadata = body.metadata

      // Store attachments the way the server materializes them, so re-admissions round-trip.
      if (body.files !== undefined) row.payload.files = body.files.map(storedFile)

      if (body.agents !== undefined)
        row.payload.agents = body.agents.map((agent) => ({ name: agent.name, mention: agent.mention }))
      rows.push(row)
      emit("session.inbox.enqueued", {
        sessionID: input.sessionID,
        inboxID: row.id,
        item: { type: "user", payload: row.payload, delivery: row.delivery },
      })
    },
    onCompact: (input: Parameters<NonNullable<MockServerConfig["onCompact"]>>[0]) => {
      log.push("compact")
      compactions.push({
        id: Schema.decodeUnknownSync(SessionMessage.ID)(input.body.id),
        sessionID: input.sessionID,
        time: { created: Date.now() },
        type: "compaction",
        payload: {},
        delivery: "steer",
      })
    },
    onBackground: () => {
      log.push("background")
    },
    onInboxChange: (input: { sessionID: string; inboxID: string; action: "cancel" | "steer" | "queue" }) => {
      changes.push({ inboxID: input.inboxID, action: input.action })
      log.push(`${input.action}:${input.inboxID}`)
      const index = rows.findIndex((row) => row.id === input.inboxID)
      const row = rows[index]

      if (!row) return

      if (input.action === "cancel") {
        rows.splice(index, 1)
        emit("session.inbox.cancelled", { sessionID: input.sessionID, inboxID: input.inboxID })

        return
      }

      row.delivery = input.action
      emit("session.inbox.delivery.changed", {
        sessionID: input.sessionID,
        inboxID: input.inboxID,
        delivery: input.action,
      })
    },
  }
}

async function openQueue(
  page: Page,
  mock: ReturnType<typeof createQueueMock>,
  followUpBehavior?: "queue" | "steer",
  revert?: string,
  status: "idle" | "running" = "running",
  model = { id: "queue-model", name: "Queue Model" },
  config: Pick<MockServerConfig, "beforeAgentsResponse"> = {},
) {
  const options: Parameters<typeof openSession>[1] = {
    name: "SessionQueueRegression",
    sessions: [
      {
        id: sessionID,
        title: "Session queue regression",
        model: { id: model.id, providerID: "opencode" },
        revert: revert ? { messageID: revert } : undefined,
      },
    ],
    provider: provider(model),
    pageMessages: () => ({ items: mock.messages }),
    sessionStatus: () => ({ [sessionID]: { type: status } }),
    inbox: () => [...mock.rows.map((row) => ({ ...row, payload: { ...row.payload } })), ...mock.compactions],
    onPrompt: mock.onPrompt,
    onCompact: mock.onCompact,
    onInboxChange: mock.onInboxChange,
    onBackground: mock.onBackground,
    shellCommands: () => mock.shells,
    events: mock.events,
    ...config,
  }

  if (followUpBehavior) options.seed = { settings: { general: { followUpBehavior } } }
  await openSession(page, options)
  const composer = page.locator('[data-component="composer"]')

  return {
    composer,
    input: composer.locator('[data-component="composer-editor"]'),
    rows: page.locator('[data-component="session-queue-row"]'),
  }
}

async function runSlash(page: Page, input: Awaited<ReturnType<typeof openQueue>>["input"], name: string) {
  await input.pressSequentially(`/${name}`)
  await expect(page.locator('[data-component="composer-suggestions"] [data-suggestion-id][data-active]')).toContainText(
    `/${name}`,
  )
  await input.press("Enter")
}

function userRow(page: Page, messageID: string) {
  return page.locator(
    `[data-timeline-virtual-content] [data-timeline-row="UserMessage"][data-message-id="${messageID}"]`,
  )
}

test("follow-up preference controls Enter while Mod+Enter uses the alternate delivery", async ({ page }) => {
  const mock = createQueueMock([])
  const view = await openQueue(page, mock, "queue")

  await view.input.fill("queue this follow-up")
  await expect(view.composer.locator('[data-action="composer-alternate-delivery"]')).toContainText("Steer")
  await view.input.press("Enter")
  await expect(view.rows.getByText("queue this follow-up", { exact: true })).toBeVisible()

  await view.input.fill("steer this correction")
  await view.input.press("ControlOrMeta+Enter")
  await expect.poll(() => mock.prompts.map((prompt) => prompt.delivery)).toEqual(["queue", "steer"])
  await expect(view.input).toHaveText("")
})

test("Alt+Enter queues a follow-up first without steering, regardless of the follow-up preference", async ({
  page,
}) => {
  const mock = createQueueMock(["Follow-up A", "Follow-up B"])

  const view = await openQueue(page, mock, "steer")

  await view.input.fill("Follow-up C")
  await view.input.press("Alt+Enter")
  await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText([
    "Follow-up C",
    "Follow-up A",
    "Follow-up B",
  ])
  await expect
    .poll(() => mock.rows.map((row) => [row.payload.text, row.delivery]))
    .toEqual([
      ["Follow-up C", "queue"],
      ["Follow-up A", "queue"],
      ["Follow-up B", "queue"],
    ])
  await expect(view.input).toHaveText("")
  expect(mock.changes.every((change) => change.action === "cancel")).toBe(true)
  await view.input.fill("Another follow-up")
  await view.composer.locator('[data-action="composer-alternate-delivery"]').hover()
  await expect(page.getByRole("tooltip")).toContainText("Queue first")
})

for (const behavior of ["queue", "steer"] as const) {
  test(`an empty Mod+Enter steers only the first queued prompt (${behavior} preference)`, async ({ page }) => {
    const mock = createQueueMock(["Follow-up A", "Follow-up B", "Follow-up C"])

    const view = await openQueue(page, mock, behavior)

    const steer = await holdRoute(page, new RegExp(`/api/session/${sessionID}/inbox/inb_seed_1(\\?|$)`), {
      method: "PATCH",
    })

    await view.input.press("Enter")
    await view.input.press("Alt+Enter")
    await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText([
      "Follow-up A",
      "Follow-up B",
      "Follow-up C",
    ])
    expect(mock.changes).toEqual([])

    await view.input.press("ControlOrMeta+Enter")
    await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText(["Follow-up B", "Follow-up C"])
    await steer.arrived
    // A second press while A is still being steered must not jump to B.
    await view.input.press("ControlOrMeta+Enter")
    steer.release()
    await expect.poll(() => mock.changes).toEqual([{ inboxID: "inb_seed_1", action: "steer" }])
    await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText(["Follow-up B", "Follow-up C"])
    expect(mock.prompts).toEqual([])
  })
}

for (const mode of ["parked", "shell"] as const) {
  test(`empty Mod+Enter leaves the queue alone when ${mode}`, async ({ page }) => {
    const mock = createQueueMock(["Keep queued"])

    const view = await openQueue(page, mock, "queue", undefined, mode === "parked" ? "idle" : "running")

    if (mode === "shell") {
      await view.input.pressSequentially("!")
      await expect(view.composer.locator('[data-action="composer-exit-shell"]')).toBeVisible()
    }

    await view.input.press("ControlOrMeta+Enter")
    await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText(["Keep queued"])
    expect(mock.changes).toEqual([])
  })
}

test("a blank Enter leaves the running session alone while Stop still interrupts it, as in the TUI", async ({
  page,
}) => {
  const mock = createQueueMock([])
  const view = await openQueue(page, mock)
  const interrupts: string[] = []
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith(`/${sessionID}/interrupt`)) interrupts.push(request.url())
  })
  const stop = view.composer.getByRole("button", { name: "Stop", exact: true })

  await expect(stop).toBeVisible()
  await view.input.click()
  await view.input.press("Enter")
  await view.input.press("ControlOrMeta+Enter")
  await view.input.pressSequentially("   ")
  await view.input.press("Enter")

  const interrupted = page.waitForRequest((request) =>
    new URL(request.url()).pathname.endsWith(`/${sessionID}/interrupt`),
  )

  await stop.click()
  await interrupted

  expect(interrupts).toHaveLength(1)
  expect(mock.prompts).toEqual([])
})

for (const count of [2, 6]) {
  test(`dragging reorders ${count} queued prompts without bouncing`, async ({ page }) => {
    const order = Array.from({ length: count }, (_, index) => `queued prompt ${index + 1}`)
    const mock = createQueueMock(order)
    mock.rows[0].payload.files = [
      { data: "aGk=", mime: "text/plain", source: { type: "uri", uri: "file:///repo/main.ts" }, name: "main.ts" },
    ]
    const view = await openQueue(page, mock)
    await expect(view.rows).toHaveCount(count)
    const texts = view.rows.locator('[data-action="session-queue-edit"]')
    const panel = page.locator('[data-component="session-queue-panel"]')
    const height = await panel.evaluate((el) => el.getBoundingClientRect().height)

    const geometry = await panel.evaluateHandle((el) => {
      const heights = [el.getBoundingClientRect().height]
      const observer = new ResizeObserver(() => heights.push(el.getBoundingClientRect().height))
      observer.observe(el)

      return { heights, stop: () => observer.disconnect() }
    })

    const admission = await holdRoute(page, new RegExp(`/api/session/${sessionID}/prompt(\\?|$)`), { method: "POST" })

    const cancellation = await holdRoute(page, new RegExp(`/api/session/${sessionID}/inbox/[^/?]+(\\?|$)`), {
      method: "DELETE",
    })

    const first = view.rows.filter({ hasText: order[0] })
    const targetIndex = Math.min(2, count - 1)
    const destination = view.rows.filter({ hasText: order[targetIndex] })
    await first.getByRole("button", { name: "Reorder queued prompt" }).hover()
    await page.mouse.down()
    const target = await destination.boundingBox()

    if (!target) throw new Error("The target queue row is not visible")
    await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 })
    await page.mouse.up()

    const reordered = [...order.slice(1, targetIndex + 1), order[0], ...order.slice(targetIndex + 1)]
    await admission.arrived
    await expect(texts).toHaveText(reordered)
    await expect(view.rows).toHaveCount(count)
    admission.release()

    // All replacements are admitted while the originals still exist. Neither copies nor extra height may leak out.
    await cancellation.arrived
    await expect(texts).toHaveText(reordered)
    await expect(view.rows).toHaveCount(count)

    const reconciliation = await holdRoute(page, new RegExp(`/api/session/${sessionID}/inbox(\\?|$)`), {
      method: "GET",
    })

    cancellation.release()
    await reconciliation.arrived
    await expect(texts).toHaveText(reordered)
    await expect(view.rows).toHaveCount(count)
    reconciliation.release()
    await expect(
      view.rows.filter({ hasText: order[1] }).getByRole("button", { name: "Remove", exact: true }),
    ).toBeEnabled()
    await expect(texts).toHaveText(reordered)
    expect(
      await geometry.evaluate((value) => {
        value.stop()

        return Math.max(...value.heights) - Math.min(...value.heights)
      }),
    ).toBeLessThanOrEqual(1)
    expect(await panel.evaluate((el) => el.getBoundingClientRect().height)).toBeCloseTo(height, 0)
    await geometry.dispose()
    expect(mock.prompts.map((prompt) => prompt.text)).toEqual(reordered)
    // A re-admitted file keeps the URI it came from instead of becoming an inline snapshot.
    expect(mock.prompts[targetIndex].files).toMatchObject([{ uri: "file:///repo/main.ts", name: "main.ts" }])
    expect(mock.changes).toEqual(order.map((_, index) => ({ inboxID: `inb_seed_${index + 1}`, action: "cancel" })))
    // The handoff must leave actions targeting the new inbox IDs, not the optimistic row keys.
    await view.rows.getByText(order[0], { exact: true }).click()
    await expect(view.input).toHaveText(order[0])
  })
}

test("a partially cancelled reorder reconciles the server's queue instead of restoring stale rows", async ({
  page,
}) => {
  const mock = createQueueMock(["first queued prompt", "second queued prompt"])
  const change = mock.onInboxChange
  mock.onInboxChange = (input) => {
    if (input.inboxID === "inb_seed_2") throw new Error("Cancellation failed")
    change(input)
  }

  const view = await openQueue(page, mock)
  await expect(view.rows).toHaveCount(2)
  const admission = await holdRoute(page, new RegExp(`/api/session/${sessionID}/prompt(\\?|$)`), { method: "POST" })
  const first = view.rows.filter({ hasText: "first queued prompt" })
  const second = view.rows.filter({ hasText: "second queued prompt" })
  await first.getByRole("button", { name: "Reorder queued prompt" }).hover()
  await page.mouse.down()
  const target = await second.boundingBox()

  if (!target) throw new Error("The target queue row is not visible")
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 })
  await page.mouse.up()
  await admission.arrived
  await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText([
    "second queued prompt",
    "first queued prompt",
  ])
  admission.release()

  // One original survived alongside the replacements: do not pretend the failed rewrite was rolled back.
  await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText([
    "second queued prompt",
    "second queued prompt",
    "first queued prompt",
  ])
  await expect(first.getByRole("button", { name: "Remove", exact: true })).toBeEnabled()
  await first.getByRole("button", { name: "Remove", exact: true }).click()
  await expect.poll(() => mock.changes.at(-1)).toEqual({ inboxID: mock.prompts[1].id, action: "cancel" })
})

for (const change of ["reorder", "edit"] as const) {
  test(`a ${change} that cannot re-admit a prompt leaves the queue unchanged`, async ({ page }) => {
    const order = ["first queued prompt", "second queued prompt", "third queued prompt"]
    const mock = createQueueMock(order)
    const admit = mock.onPrompt
    // The last prompt's re-admission fails after the server admitted it, so its response is lost.
    mock.onPrompt = (input) => {
      admit(input)

      if (input.body.text === order[2]) throw new Error("Connection lost after admission")
    }

    const view = await openQueue(page, mock)
    await expect(view.rows).toHaveCount(3)

    if (change === "reorder") {
      const first = view.rows.filter({ hasText: order[0] })
      const second = view.rows.filter({ hasText: order[1] })
      await first.getByRole("button", { name: "Reorder queued prompt" }).hover()
      await page.mouse.down()
      const target = await second.boundingBox()

      if (!target) throw new Error("The target queue row is not visible")
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 })
      await page.mouse.up()
    }

    if (change === "edit") {
      await view.rows.getByText(order[1], { exact: true }).click()
      await expect(view.input).toHaveText(order[1])
      await expect(view.input).toBeFocused()
      await view.input.press("End")
      await view.input.pressSequentially(", edited")
      await view.input.press("Enter")
    }

    // The replacements admitted before the failure are withdrawn; the originals stay in place.
    await expect.poll(() => mock.log.includes(`cancel:${mock.prompts.at(-1)?.id}`)).toBe(true)
    await expect.poll(() => mock.changes.length).toBe(mock.prompts.length)
    expect(mock.changes.every((entry) => entry.action === "cancel" && !entry.inboxID.startsWith("inb_seed_"))).toBe(
      true,
    )
    await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText(order)
    expect(mock.rows.map((row) => row.payload.text)).toEqual(order)
    await expect(
      view.rows.filter({ hasText: order[0] }).getByRole("button", { name: "Remove", exact: true }),
    ).toBeEnabled()

    // A failed edit keeps its draft in the composer so nothing typed is lost.
    if (change === "edit") await expect(view.input).toHaveText("second queued prompt, edited")
  })
}

test("editing restores the existing draft and replaces only the original queue position", async ({ page }) => {
  const mock = createQueueMock(["first queued prompt", "tighten the error copy", "third queued prompt"])
  const view = await openQueue(page, mock)
  const original = view.rows.getByText("tighten the error copy", { exact: true })
  await expect(original).toBeVisible()

  await view.input.fill("my in-progress draft")
  await original.click()
  await expect(view.input).toHaveText("tighten the error copy")
  await expect(view.input).toBeFocused()
  await view.input.press("Escape")
  await expect(view.input).toHaveText("my in-progress draft")

  await original.click()
  await expect(view.input).toHaveText("tighten the error copy")
  await expect(view.input).toBeFocused()
  // fill() on a composer that holds text can append, so extend the loaded text instead.
  await view.input.press("End")
  await view.input.pressSequentially(" and add a retry hint")
  await expect(view.input).toHaveText("tighten the error copy and add a retry hint")
  await view.input.press("Enter")

  await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText([
    "first queued prompt",
    "tighten the error copy and add a retry hint",
    "third queued prompt",
  ])
  await expect(view.input).toHaveText("my in-progress draft")
  // The strip shows the edit before the server confirms it; wait for the rewrite to finish.
  await expect.poll(() => mock.changes.length).toBe(2)
  // One rewrite from the edited position: the replacement, then the prompts after it.
  expect(mock.prompts.map((prompt) => prompt.text)).toEqual([
    "tighten the error copy and add a retry hint",
    "third queued prompt",
  ])
  expect(mock.prompts.every((prompt) => prompt.delivery === "queue" && prompt.resume === false)).toBe(true)
  expect(mock.changes).toEqual([
    { inboxID: "inb_seed_3", action: "cancel" },
    { inboxID: "inb_seed_2", action: "cancel" },
  ])
  expect(mock.log[0]).toBe("prompt:queue")
})

test("a queued prompt the server delivers mid-edit returns the draft typed before the edit", async ({ page }) => {
  const mock = createQueueMock(["first queued prompt", "tighten the error copy"])
  const view = await openQueue(page, mock)
  await expect(view.rows).toHaveCount(2)

  await view.input.fill("my in-progress draft")
  await view.rows.getByText("tighten the error copy", { exact: true }).click()
  await expect(view.input).toHaveText("tighten the error copy")
  await expect(view.input).toBeFocused()

  // The running turn ends and the server delivers the prompt being edited.
  const [delivered] = mock.rows.splice(1, 1)
  mock.emit("session.inbox.delivered", { sessionID, inboxID: delivered.id })

  await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText(["first queued prompt"])
  await expect(view.input).toHaveText("my in-progress draft")
  await expect(view.input).toBeFocused()
})

for (const delivery of ["queue", "steer"] as const) {
  test(`editing a prompt the server delivered meanwhile keeps the edit draft (${delivery})`, async ({ page }) => {
    const mock = createQueueMock(["first queued prompt", "second queued prompt"])
    const view = await openQueue(page, mock, "queue")
    await view.rows.getByText("second queued prompt", { exact: true }).click()
    await expect(view.input).toHaveText("second queued prompt")
    await expect(view.input).toBeFocused()
    await view.input.press("End")
    await view.input.pressSequentially(", edited")
    // The server delivers the original before the edit lands; this client has not heard yet.
    mock.rows.splice(1, 1)
    await view.input.press(delivery === "queue" ? "Enter" : "ControlOrMeta+Enter")

    await expect(page.getByText("Request failed")).toBeVisible()
    await expect(view.input).toHaveText("second queued prompt, edited")
    expect(mock.prompts).toEqual([])
    expect(mock.changes).toEqual([])
  })
}

for (const change of ["reorder", "edit"] as const) {
  test(`a staged revert refuses a queue ${change}, whose admission would commit it`, async ({ page }) => {
    const order = ["first queued prompt", "second queued prompt"]

    const mock = createQueueMock(order, [
      { id: "msg_queue_delivered", type: "user", text: "First prompt", time: { created: 1 } },
    ])

    const view = await openQueue(page, mock, undefined, "msg_queue_delivered")
    await expect(view.rows).toHaveCount(2)

    if (change === "reorder") {
      await view.rows.filter({ hasText: order[0] }).getByRole("button", { name: "Reorder queued prompt" }).hover()
      await page.mouse.down()
      const target = await view.rows.filter({ hasText: order[1] }).boundingBox()

      if (!target) throw new Error("The target queue row is not visible")
      await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 })
      await page.mouse.up()
    }

    if (change === "edit") await view.rows.getByText(order[1], { exact: true }).click()

    await expect(page.getByText("Redo the revert before you reorder or edit queued prompts")).toBeVisible()
    await expect(view.rows.locator('[data-action="session-queue-edit"]')).toHaveText(order)
    await expect(view.input).toHaveText("")
    expect(mock.prompts).toEqual([])
    expect(mock.changes).toEqual([])
  })
}

for (const delivery of ["steer", "queue"] as const) {
  test(`an edit sent as a ${delivery} stays interactive while the server is slow to confirm it`, async ({ page }) => {
    const mock = createQueueMock(["first queued prompt", "second queued prompt"])
    mock.rows[1].payload.files = [
      {
        data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==",
        mime: "image/png",
        source: { type: "inline" },
        name: "shot.png",
      },
    ]
    const view = await openQueue(page, mock)
    // A loaded server answers admissions and cancellations late; hold both until the strip is checked.
    const admission = await holdRoute(page, new RegExp(`/api/session/${sessionID}/prompt(\\?|$)`), { method: "POST" })

    const cancellation = await holdRoute(page, new RegExp(`/api/session/${sessionID}/inbox/[^/?]+(\\?|$)`), {
      method: "DELETE",
    })

    const texts = view.rows.locator('[data-action="session-queue-edit"]')

    await view.rows.getByText("second queued prompt", { exact: true }).click()
    await expect(view.input).toHaveText("second queued prompt")
    await expect(view.composer.getByRole("img", { name: "shot.png" })).toBeVisible()
    await expect(view.input).toBeFocused()
    await view.input.press("End")
    await view.input.pressSequentially(", edited")
    await view.input.press(delivery === "queue" ? "Enter" : "ControlOrMeta+Enter")
    await admission.arrived

    // The composer is free at once and the strip shows the edit, pending, in the original's place.
    const edited = view.rows.filter({ hasText: "second queued prompt, edited" })
    await expect(view.input).toHaveText("")
    await expect(texts).toHaveText(["first queued prompt", "second queued prompt, edited"])
    await expect(edited).toHaveAttribute("aria-busy", "true")

    // Clicking the pending row is ignored; another row still opens, and its edit waits its turn.
    await edited.locator('[data-action="session-queue-edit"]').click({ force: true })
    await expect(view.input).toHaveText("")
    await view.rows.getByText("first queued prompt", { exact: true }).click()
    await expect(view.input).toHaveText("first queued prompt")
    await expect(view.input).toBeFocused()
    await view.input.press("End")
    await view.input.pressSequentially(", edited too")
    await view.input.press("Enter")
    await expect(view.input).toHaveText("")
    // Until the server answers, a steered edit also waits in the strip.
    await expect(texts).toHaveText(["first queued prompt, edited too", "second queued prompt, edited"])

    const final =
      delivery === "queue"
        ? ["first queued prompt, edited too", "second queued prompt, edited"]
        : ["first queued prompt, edited too"]

    admission.release()
    await cancellation.arrived
    cancellation.release()

    await expect(texts).toHaveText(final)
    await expect(view.rows.and(page.locator('[aria-busy="true"]'))).toHaveCount(0)
    // The steered or queued edit was admitted once, with its attachment, and no original is left.
    expect(mock.prompts[0]).toMatchObject({ text: "second queued prompt, edited", delivery })
    expect(mock.prompts[0].files?.map((file) => file.uri.startsWith("data:image/png;"))).toEqual([true])
    await expect
      .poll(() => mock.rows.filter((row) => row.delivery === "queue").map((row) => row.payload.text))
      .toEqual(final)
    expect(mock.rows.filter((row) => row.delivery === "steer").map((row) => row.payload.text)).toEqual(
      delivery === "steer" ? ["second queued prompt, edited"] : [],
    )
    await expect(view.input).toHaveText("")
  })
}

test("editing drops a file whose mention was deleted and keeps unmentioned context", async ({ page }) => {
  const mock = createQueueMock(["inspect @main.ts here"])
  mock.rows[0].payload.files = [
    {
      data: "aGk=",
      mime: "text/plain",
      source: { type: "uri", uri: "file:///repo/main.ts" },
      name: "main.ts",
      mention: { start: 8, end: 16, text: "@main.ts" },
    },
    { data: "bm90ZXM=", mime: "text/plain", source: { type: "uri", uri: "file:///repo/notes.md" }, name: "notes.md" },
  ]
  const view = await openQueue(page, mock)
  await view.rows.getByText("inspect @main.ts here", { exact: true }).click()
  await expect(view.input).toHaveText("inspect @main.ts here")
  // The edit focuses the composer a frame after loading it; keys sent earlier miss it.
  await expect(view.input).toBeFocused()
  await view.input.press("ControlOrMeta+a")
  await view.input.pressSequentially("inspect here")
  await view.input.press("Enter")

  await expect.poll(() => mock.prompts.length).toBe(1)
  expect(mock.prompts[0].files?.map((file) => file.uri)).toEqual(["file:///repo/notes.md"])
})

test("editing a comment-only prompt keeps its notes once", async ({ page }) => {
  const note = "The user made the following comment regarding line 2 of /repo/app.ts: check the guard"
  const mock = createQueueMock([note])
  mock.rows[0].payload.files = [
    {
      data: "aGk=",
      mime: "text/plain",
      source: { type: "uri", uri: "file:///repo/app.ts?start=2&end=2" },
      name: "app.ts",
    },
  ]
  mock.rows[0].payload.metadata = {
    displayText: "",
    comments: [
      {
        path: "/repo/app.ts",
        comment: "check the guard",
        selection: { startLine: 2, startChar: 0, endLine: 2, endChar: 0 },
        origin: "review",
      },
    ],
  }
  const view = await openQueue(page, mock)
  // The queue counts the context file; the existing editor still loads its model-visible note as text.
  await view.rows.getByRole("button", { name: "1 attachment", exact: true }).click()
  await expect(view.input).toHaveText(note)
  await view.input.press("End")
  await view.input.pressSequentially(", please")
  await expect(view.input).toHaveText(`${note}, please`)
  await view.input.press("Enter")

  await expect.poll(() => mock.prompts.length).toBe(1)
  expect(mock.prompts[0].text).toBe(`${note}, please`)
  expect(mock.prompts[0].metadata).toMatchObject({ displayText: `${note}, please`, comments: [] })
})

test("Undo appends to an existing draft and restores inline attachments", async ({ page }) => {
  const mock = createQueueMock(["queued with image"])
  mock.rows[0].payload.files = [
    {
      data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==",
      mime: "image/png",
      source: { type: "inline" },
      name: "shot.png",
    },
  ]
  const view = await openQueue(page, mock)
  await view.input.fill("my draft")
  await view.rows.getByRole("button", { name: "Undo" }).click()
  await expect(view.rows).toHaveCount(0)
  await expect(view.input).toHaveText("my draft\n\nqueued with image")
  await expect(view.input).toBeFocused()
  await expect(view.composer.getByRole("img", { name: "shot.png" })).toBeVisible()
  expect(mock.changes).toEqual([{ inboxID: "inb_seed_1", action: "cancel" }])
})

test("Undo of a comment-only prompt keeps the draft text and restores the comment once", async ({ page }) => {
  const comment = "check the guard"
  const mock = createQueueMock([`The user made the following comment regarding line 2 of /repo/app.ts: ${comment}`])
  mock.rows[0].payload.metadata = {
    displayText: "",
    comments: [
      {
        path: "/repo/app.ts",
        comment,
        selection: { startLine: 2, startChar: 0, endLine: 2, endChar: 0 },
        origin: "review",
      },
    ],
  }
  mock.rows[0].payload.files = [
    {
      data: "aGk=",
      mime: "text/plain",
      source: { type: "uri", uri: "file:///repo/app.ts?start=2&end=2" },
      name: "app.ts",
    },
  ]
  const view = await openQueue(page, mock)
  await view.input.fill("my draft")
  await view.rows.getByRole("button", { name: "Undo" }).click()

  await expect(view.rows).toHaveCount(0)
  await expect(view.input).toHaveText("my draft")
  const cards = view.composer.locator('[data-component="composer-attachments"] [data-component="attachment-card"]')
  await expect(cards).toHaveCount(1)
  await expect(cards).toContainText(comment)

  // The resubmission carries the draft text with no stray break and the comment's file exactly once.
  await view.input.press("Enter")
  await expect.poll(() => mock.prompts.length).toBe(1)
  expect(mock.prompts[0].text).toBe(
    `my draft\nThe user made the following comment regarding line 2 of /repo/app.ts: ${comment}`,
  )
  expect(mock.prompts[0].files?.map((file) => file.uri)).toEqual(["file:///repo/app.ts?start=2&end=2"])
})

test("Undo preserves mentioned file and agent references on resubmission", async ({ page }) => {
  const mock = createQueueMock(["inspect @main.ts with @build"])
  mock.rows[0].payload.files = [
    {
      data: "aGk=",
      mime: "text/plain",
      source: { type: "uri", uri: "file:///repo/main.ts" },
      name: "main.ts",
      mention: { start: 8, end: 16, text: "@main.ts" },
    },
  ]
  mock.rows[0].payload.agents = [{ name: "build", mention: { start: 22, end: 28, text: "@build" } }]
  const view = await openQueue(page, mock)
  await view.rows.getByRole("button", { name: "Undo" }).click()
  await expect(view.input).toHaveText("inspect @main.ts with @build")
  await view.input.press("Enter")
  await expect.poll(() => mock.prompts.length).toBe(1)
  // Like the TUI, a restored mention points at the file it named rather than a snapshot of it.
  expect(mock.prompts[0].files).toMatchObject([
    { uri: "file:///repo/main.ts", mention: { text: "@main.ts", start: 8, end: 16 } },
  ])
  expect(mock.prompts[0].agents).toMatchObject([{ name: "build", mention: { text: "@build" } }])
})

for (const delivery of ["queue", "steer"] as const) {
  test(`${delivery === "queue" ? "Undo" : "/undo of a pending steer"} keeps unmentioned file context`, async ({
    page,
  }) => {
    // Another client (for example ACP) can attach a file without mentioning it.
    const mock = createQueueMock(["inspect this file"])
    const inboxID = mock.rows[0].id
    mock.rows[0].delivery = delivery
    mock.rows[0].payload.files = [
      {
        data: "aGk=",
        mime: "text/plain",
        source: { type: "uri", uri: "file:///repo/main.ts" },
        name: "main.ts",
        description: "the failing version",
      },
    ]
    const view = await openQueue(page, mock)

    if (delivery === "queue") await view.rows.getByRole("button", { name: "Undo" }).click()

    if (delivery === "steer") {
      await expect(userRow(page, inboxID)).toContainText("inspect this file")
      await runSlash(page, view.input, "undo")
    }

    // Like the TUI, the file returns attached without a mention, as a chip rather than prompt text.
    const chip = view.composer.locator('[data-slot="composer-context-file"]')

    await expect(view.input).toHaveText("inspect this file")
    await expect(chip).toHaveCount(1)
    await expect(chip).toContainText("main.ts")
    expect(mock.changes).toEqual([{ inboxID, action: "cancel" }])

    // Like the TUI's blank Enter, a chip alone sends nothing: without text the draft reads as blank.
    await expect(view.input).toBeFocused()
    await view.input.press("ControlOrMeta+a")
    await view.input.press("Backspace")
    await expect(view.input).toHaveText("")
    await expect(view.composer.locator('[data-action="composer-submit"]')).toHaveAttribute("aria-label", "Stop")
    await expect(chip).toHaveCount(1)

    await view.input.pressSequentially("inspect this file")
    await view.input.press("Enter")
    await expect.poll(() => mock.prompts.length).toBe(1)
    expect(mock.prompts[0].files).toMatchObject([
      { uri: "file:///repo/main.ts", name: "main.ts", description: "the failing version" },
    ])
    expect(mock.prompts[0].files?.[0]?.mention).toBeUndefined()
    await expect(chip).toHaveCount(0)
  })
}

test("a shell command cannot wait in the queue, as in the TUI", async ({ page }) => {
  const mock = createQueueMock([])
  const view = await openQueue(page, mock, "queue")
  const shells: string[] = []
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith(`/${sessionID}/shell`)) shells.push(request.url())
  })

  await view.input.pressSequentially("!")
  await view.input.pressSequentially("git status")
  await view.input.press("Enter")

  await expect(page.getByText("This prompt cannot be queued")).toBeVisible()
  await expect(view.input).toHaveText("git status")
  expect(shells).toEqual([])
  expect(mock.prompts).toEqual([])
})
