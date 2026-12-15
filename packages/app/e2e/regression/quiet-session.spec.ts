import { expect, test, type Page } from "@playwright/test"
import { SERVER, provider, sessionHref } from "../utils/app"
import { assistantMessage, shell, textPart, userMessage, userText } from "../utils/timeline"
import { expectSessionTitle } from "../utils/waits"
import { mockWorkspace, openSession, type WorkspaceInput } from "../utils/workspace"

// The conversation of a session in molly's Quiet shell: the markdown reply, the collapsed tool summary, the inline
// approval card and the composer below.

const sessionID = "ses_quiet_session"

const title = "Quiet conversation"

const model = { id: "quiet-model", name: "Quiet Model" }

const ask = userMessage([userText("Show me the repository status", { id: "prt_quiet_user" })], { id: "msg_quiet_user" })

const REPLY = [
  "## Repository status",
  "",
  "The tree is **clean**, see [the guide](https://docs.example.com/guide) and run `git status`.",
  "",
  "- first item",
  "- second item",
  "",
  "![diagram](https://images.example.com/diagram.png)",
].join("\n")

type Open = Pick<WorkspaceInput, "permissions" | "sessionPermissions" | "onPermissionReply" | "onPrompt">

async function open(page: Page, input: { reply?: string; tools?: boolean; status?: "idle" | "running" } & Open = {}) {
  const parts = [
    textPart("prt_quiet_reply", input.reply ?? REPLY),
    ...(input.tools ? [shell("tool_quiet_shell", "completed", "On branch main\nnothing to commit", "git status")] : []),
  ]

  const reply = assistantMessage(parts, { id: "msg_quiet_reply", parentID: ask.id })

  // A pending request replaces the composer, so it is not what the page waits for then.
  const start = input.permissions ? mockWorkspace : openSession

  await start(page, {
    name: "QuietSession",
    sessions: [{ id: sessionID, title, model: { id: model.id, providerID: "opencode" } }],
    provider: provider(model),
    pageMessages: () => ({ items: [ask, reply] }),
    sessionStatus: () => ({ [sessionID]: { type: input.status ?? "idle" } }),
    permissions: input.permissions,
    sessionPermissions: input.sessionPermissions,
    onPermissionReply: input.onPermissionReply,
    onPrompt: input.onPrompt,
  })

  if (input.permissions) {
    await page.goto(sessionHref(sessionID))
    await expectSessionTitle(page, title)
  }
}

test("shows the title and project in the top bar and the question in a bubble", async ({ page }) => {
  await open(page)
  await expectSessionTitle(page, title)
  await expect(page.locator('[data-quiet="headerTitle"]')).toContainText("QuietSession")
  await expect(page.locator('[data-quiet="userBubble"]')).toHaveText("Show me the repository status")
  await expect(page.locator('[data-quiet="activeSession"]')).toHaveText(title)
})

test("renders the markdown reply as structure and never asks another host for anything", async ({ page }) => {
  const outside: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())

    if (url.protocol.startsWith("http") && url.hostname !== "127.0.0.1" && url.hostname !== "localhost")
      outside.push(request.url())
  })
  await open(page)

  const reply = page.locator('[data-quiet="assistant"] [data-quiet="markdown"]')
  await expect(reply.getByRole("heading", { name: "Repository status", exact: true })).toBeVisible()
  await expect(reply.locator("strong")).toHaveText("clean")
  await expect(reply.locator("code")).toHaveText("git status")
  await expect(reply.getByRole("listitem")).toHaveText(["first item", "second item"])
  await expect(reply.getByRole("link", { name: "the guide", exact: true })).toHaveAttribute(
    "href",
    "https://docs.example.com/guide",
  )

  // Images arrive as links: the window fetches nothing from a host the reply names, not even a favicon.
  await expect(reply.locator("img")).toHaveCount(0)
  await expect(reply.getByRole("link", { name: /diagram/ })).toHaveAttribute(
    "href",
    "https://images.example.com/diagram.png",
  )
  expect(outside).toEqual([])
})

test("folds the tool calls of a reply into a summary by kind; a step opens to its output", async ({ page }) => {
  await open(page, { tools: true })

  const group = page.locator('[data-quiet="toolGroup"]')
  const summary = group.locator('[data-quiet="toolSummary"]')
  const rows = group.locator('[data-quiet="toolRow"]')
  await expect(summary).toContainText("1 command")
  await expect(summary).toHaveAttribute("aria-expanded", "false")
  await expect(rows).toHaveCount(0)
  await expect(page.locator('[data-quiet="shellCard"]')).toHaveCount(0)

  await summary.click()
  await expect(summary).toHaveAttribute("aria-expanded", "true")
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText("Running")
  await expect(rows).toContainText("git status")

  // The command's output waits under its row.
  const step = rows.getByRole("button", { expanded: false })
  await step.click()
  const card = page.locator('[data-quiet="shellCard"]')
  await expect(card).toContainText("git status")
  await expect(card).toContainText("nothing to commit")
  await rows.getByRole("button", { expanded: true }).click()
  await expect(card).toHaveCount(0)

  await summary.click()
  await expect(summary).toHaveAttribute("aria-expanded", "false")
  await expect(rows).toHaveCount(0)
})

test("nothing of the turn sits over the composer: its numbers are under the reply, a screen reader hears how it ended", async ({ page }) => {
  await open(page)

  await expect(page.locator('[data-quiet="turnPhase"]')).toHaveText("Done")
  await expect(page.locator('[data-quiet="composerWrap"] > :not([data-quiet="composerFrame"], [data-quiet="turnPhase"])')).toHaveCount(0)
  const stats = page.locator('[data-quiet="assistant"]').last().locator('[data-quiet="replyStats"]')
  await expect(stats).toHaveText(/^\d+ s\s*·\s*↓ \d+(\.\d)?k/)
  await expect(stats).not.toContainText("Done")
})

test.describe("approval card", () => {
  const request = {
    id: "perm_quiet",
    sessionID,
    action: "shell",
    resources: ["git status"],
    metadata: { input: { command: "git status" } },
    save: ["git status *"],
  }

  async function ask(page: Page) {
    const replies: { permissionID: string; body: unknown }[] = []
    await open(page, {
      status: "running",
      permissions: [request],
      sessionPermissions: { [sessionID]: [request] },
      onPermissionReply: (reply) => replies.push({ permissionID: reply.permissionID, body: reply.body }),
    })

    const card = page.locator('[data-quiet="approval"]')
    await expect(card).toBeVisible()
    await expect(card).toContainText("git status")

    return { card, replies }
  }

  for (const row of [
    { button: "Allow once", decision: "once" },
    { button: "Always for git status *", decision: "always" },
    { button: "Deny", decision: "reject" },
  ]) {
    test(`${row.button} answers the request with ${row.decision}`, async ({ page }) => {
      const { card, replies } = await ask(page)
      await card.getByRole("button", { name: row.button, exact: true }).click()
      await expect.poll(() => replies).toEqual([{ permissionID: request.id, body: { decision: row.decision } }])
    })
  }
})

test("a sandbox escape is its own card and runs the command outside only on the button", async ({ page }) => {
  const request = {
    id: "perm_escape",
    sessionID,
    action: "sandbox.escape",
    resources: ["npm install left-pad"],
    metadata: { reason: "The install needs the network." },
    save: [],
  }

  const replies: unknown[] = []
  await open(page, {
    status: "running",
    permissions: [request],
    sessionPermissions: { [sessionID]: [request] },
    onPermissionReply: (reply) => replies.push(reply.body),
  })

  const card = page.locator('[data-quiet="approval"]')
  await expect(card).toContainText("npm install left-pad")
  await expect(card).toContainText("The install needs the network.")
  expect(replies).toEqual([])
  await card.getByRole("button", { name: "Run once outside", exact: true }).click()
  await expect.poll(() => replies).toEqual([{ decision: "once" }])
})

test("sends what is typed in the composer as a prompt of this session", async ({ page }) => {
  const prompts: { sessionID: string; text: unknown }[] = []
  await open(page, { onPrompt: (prompt) => prompts.push({ sessionID: prompt.sessionID, text: prompt.body.text }) })

  const editor = page.locator('[data-component="composer-editor"]')
  await editor.fill("Now explain the diff")
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts).toEqual([{ sessionID, text: "Now explain the diff" }])
  await expect(editor).toHaveText("")
})

test("keeps the session reachable from the sidebar by its link", async ({ page }) => {
  await open(page)
  await page.goto("/")
  await page.locator('[data-quiet="sessionList"]').getByRole("link", { name: title, exact: true }).click()
  await expect(page).toHaveURL(sessionHref(sessionID, SERVER))
  await expectSessionTitle(page, title)
})

// Rewinding the conversation to one of the person's messages: what the question says comes back, what the composer and the
// transcript show afterwards, and the way back until the next message makes it final. The mock publishes the events a real
// server does, so the client hides the rewound messages and shows the Rewound line; the files themselves are put back by
// the server (`packages/core/test/session-revert.test.ts` covers that, with a sub-session in the same folder).
test.describe("rewind to a message", () => {
  const first = userMessage([userText("The parser drops the last token. Fix it.", { id: "prt_rw_first" })], { id: "msg_rw_a1" })
  const second = userMessage([userText("Now rename the helper to readToken everywhere.", { id: "prt_rw_second" })], { id: "msg_rw_b1" })

  const firstReply = assistantMessage([textPart("prt_rw_first_reply", "The tokenizer lost the final token. Fixed.")], {
    id: "msg_rw_a2",
    parentID: first.id,
  })

  // A turn that changed files records the snapshot it started from and the files it changed.
  const secondReply = (files: string[]) => {
    const reply = assistantMessage([textPart("prt_rw_second_reply", "Renamed. Three call sites changed.")], { id: "msg_rw_b2", parentID: second.id })

    return files.length ? { ...reply, snapshot: { start: "snap_rw_b", files } } : reply
  }

  type Requests = { stage: unknown[]; clear: number; commit: number; prompts: unknown[] }

  async function rewindSession(
    page: Page,
    input: {
      files?: string[]
      result?: { files?: unknown[]; kept?: string[]; edited?: string[] }
      blocked?: { sessionID: string; title?: string; background?: boolean }
      jobs?: () => unknown[]
      onJobCancel?: (id: string) => void
      clearKept?: string[]
      parent?: boolean
    } = {},
  ) {
    const requests: Requests = { stage: [], clear: 0, commit: 0, prompts: [] }
    const files = input.files ?? ["src/parser.ts", "src/tokens.ts"]

    // A sub-session has no composer, so the helper that waits for one cannot open it.
    const open = input.parent ? mockWorkspace : openSession

    await open(page, {
      name: "QuietRewind",
      sessions: [
        {
          id: sessionID,
          title,
          model: { id: model.id, providerID: "opencode" },
          parentID: input.parent ? "ses_quiet_parent" : undefined,
        },
      ],
      provider: provider(model),
      pageMessages: () => ({ items: [first, firstReply, second, secondReply(files)] }),
      sessionStatus: () => ({ [sessionID]: { type: "idle" } }),
      onRevertStage: (request) => requests.stage.push({ messageID: request.messageID, files: request.files }),
      revertPreview: () => ({
        files,
        kept: input.result?.kept ?? [],
        edited: input.result?.edited ?? [],
        blocked: input.blocked,
      }),
      // SAFETY: the case lists only the fields the rewound line reads; the mock forwards them as the server's file diffs.
      revertResult: () => ({
        files: (input.result?.files ?? []) as never,
        kept: input.result?.kept,
        edited: input.result?.edited,
      }),
      jobs: input.jobs,
      onJobCancel: input.onJobCancel,
      onRevertClear: () => (requests.clear += 1),
      revertClearKept: () => input.clearKept ?? [],
      onRevertCommit: () => (requests.commit += 1),
      onPrompt: (prompt) => requests.prompts.push(prompt.body.text),
    })

    if (input.parent) {
      await page.goto(sessionHref(sessionID))
      await expectSessionTitle(page, title)
    }

    return requests
  }

  const action = (page: Page, text: string) =>
    page.locator(".qk-bubble-row").filter({ hasText: text }).getByRole("button", { name: "Rewind to here" })

  const dialog = (page: Page) => page.getByRole("dialog", { name: "Rewind to this message?" })

  const editor = (page: Page) => page.locator('[data-component="composer-editor"]')

  test("asks what comes back: the conversation, and the files the later turns changed", async ({ page }) => {
    const requests = await rewindSession(page)

    await action(page, "Now rename").click()
    await expect(dialog(page)).toContainText("The conversation after this message is removed, and the message returns to the message field.")
    await expect(dialog(page)).toContainText("2 files go back to how they were before this message.")
    await expect(dialog(page)).toContainText("Only files in this session's folder go back.")
    await expect(page.locator('[data-quiet="rewindFiles"]')).toHaveText("src/parser.tssrc/tokens.ts")
    expect(requests.stage).toEqual([])
  })

  test("splits the files that go back from the ones a sub-session changed too", async ({ page }) => {
    await rewindSession(page, { files: ["src/parser.ts"], result: { kept: ["src/shared.ts", "src/theirs.ts"] } })

    await action(page, "Now rename").click()
    await expect(dialog(page)).toContainText("1 file goes back to how it was before this message.")
    await expect(dialog(page)).toContainText("2 files stay as they are: a sub-session changed them too.")
    const lists = page.locator('[data-quiet="rewindFiles"]')
    await expect(lists).toHaveCount(2)
    await expect(lists.nth(0)).toHaveText("Go backsrc/parser.ts")
    await expect(lists.nth(1)).toHaveText("Stay as they are: a sub-session changed themsrc/shared.tssrc/theirs.ts")
  })

  test("lists the files the person changed after the agent's turn apart, and the line repeats them", async ({ page }) => {
    const requests = await rewindSession(page, {
      files: ["src/parser.ts"],
      result: {
        files: [{ file: "src/parser.ts", status: "modified", additions: 1, deletions: 1, patch: "" }],
        edited: ["src/notes.md"],
      },
    })

    await action(page, "Now rename").click()
    await expect(dialog(page)).toContainText("1 file stays as it is: it changed after the agent's turn.")
    const lists = page.locator('[data-quiet="rewindFiles"]')
    await expect(lists).toHaveCount(2)
    await expect(lists.nth(0)).toHaveText("Go backsrc/parser.ts")
    await expect(lists.nth(1)).toHaveText("Stay as they are: changed after the agent's turnsrc/notes.md")

    await dialog(page).getByRole("button", { name: "Rewind" }).click()
    await expect.poll(() => requests.stage).toEqual([{ messageID: second.id, files: true }])
    await expect(page.locator('[data-quiet="rewound"]')).toContainText("1 file stays as it is: it changed after the agent's turn.")
  })

  test("says why it cannot rewind while a sub-session is still working, and asks nothing", async ({ page }) => {
    const requests = await rewindSession(page, { blocked: { sessionID: "ses_quiet_child", title: "Check the build" } })

    await action(page, "Now rename").click()
    await expect(page.getByText("Can't rewind yet")).toBeVisible()
    await expect(
      page.getByText("The sub-session “Check the build” is still working in this folder. Wait for it to finish or stop it, then rewind."),
    ).toBeVisible()
    await expect(dialog(page)).toHaveCount(0)
    expect(requests.stage).toEqual([])
  })

  test("lists the background task that blocks a rewind, stops it on request and asks the question again", async ({ page }) => {
    let running = true
    const cancelled: string[] = []

    const requests = await rewindSession(page, {
      blocked: { sessionID: "ses_quiet_child", title: "Check the build", background: true },
      jobs: () =>
        running
          ? [
              {
                kind: "shell",
                id: "job_dev",
                sessionID: "ses_quiet_child",
                status: "running",
                time: { started: 1 },
                shellID: "shell_dev",
                command: "bun run dev",
              },
            ]
          : [],
      onJobCancel: (id) => {
        cancelled.push(id)
        running = false
      },
    })

    await action(page, "Now rename").click()
    const stop = page.getByRole("dialog", { name: "Can't rewind yet" })
    await expect(stop).toContainText("The sub-session “Check the build” is done, but a task it started in the background still runs in this folder.")
    await expect(page.locator('[data-quiet="rewindFiles"]')).toHaveText("Running in the backgroundbun run dev")
    expect(cancelled).toEqual([])

    await stop.getByRole("button", { name: "Stop the tasks" }).click()
    await expect.poll(() => cancelled).toEqual(["job_dev"])
    expect(requests.stage).toEqual([])
  })

  test("says that only the conversation goes back when no file changed after the message", async ({ page }) => {
    await rewindSession(page, { files: [] })

    await action(page, "Now rename").click()
    await expect(dialog(page)).toContainText("Files stay as they are: no file changes are recorded after this message.")
    await expect(page.locator('[data-quiet="rewindFiles"]')).toHaveCount(0)
  })

  test("Cancel leaves the conversation and the files alone", async ({ page }) => {
    const requests = await rewindSession(page)

    await action(page, "Now rename").click()
    await dialog(page).getByRole("button", { name: "Cancel" }).click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('[data-quiet="userBubble"]')).toHaveCount(2)
    expect(requests.stage).toEqual([])
    await expect(page.locator('[data-quiet="rewound"]')).toHaveCount(0)
  })

  test("rewinds: the rewound messages go away, the text returns to the composer, the line counts the files", async ({ page }) => {
    const requests = await rewindSession(page, {
      result: { files: [{ file: "src/parser.ts", status: "modified", additions: 1, deletions: 1, patch: "" }], kept: ["src/shared.ts"] },
    })

    await action(page, "Now rename").click()
    await dialog(page).getByRole("button", { name: "Rewind" }).click()
    await expect.poll(() => requests.stage).toEqual([{ messageID: second.id, files: true }])

    // The turn before the message stays; the message and its answer are gone, and its text is in the composer.
    await expect(page.locator('[data-quiet="userBubble"]')).toHaveText("The parser drops the last token. Fix it.")
    await expect(page.getByText("Renamed. Three call sites changed.")).toHaveCount(0)
    await expect(editor(page)).toHaveText("Now rename the helper to readToken everywhere.")

    const line = page.locator('[data-quiet="rewound"]')
    await expect(line).toContainText("Rewound to your message")
    await expect(line).toContainText("1 file put back.")
    await expect(line).toContainText("1 file stays as it is: a sub-session changed it too.")
    await expect(line).toContainText("Your next message makes this final.")
    // The waiting line of an answered conversation does not stand under a rewind.
    await expect(page.locator('[data-quiet="replyWait"]')).toHaveCount(0)
  })

  test("Undo brings the messages back and the draft from before the rewind", async ({ page }) => {
    const requests = await rewindSession(page)

    await editor(page).fill("half a thought")
    await action(page, "Now rename").click()
    await dialog(page).getByRole("button", { name: "Rewind" }).click()
    await expect(editor(page)).toHaveText("Now rename the helper to readToken everywhere.")

    await page.locator('[data-quiet="rewound"]').getByRole("button", { name: "Undo" }).click()
    // Nothing was staged before this rewind, so the way back clears the revert instead of staging an earlier one.
    await expect.poll(() => requests.clear).toBe(1)
    expect(requests.stage).toHaveLength(1)
    await expect(page.locator('[data-quiet="userBubble"]')).toHaveCount(2)
    await expect(page.getByText("Renamed. Three call sites changed.")).toBeVisible()
    await expect(page.locator('[data-quiet="rewound"]')).toHaveCount(0)
    // Nothing of the rewound message is left to send twice: the composer has what it had before.
    await expect(editor(page)).toHaveText("half a thought")
  })

  test("Undo says which files it left alone because the person changed them after the rewind", async ({ page }) => {
    const requests = await rewindSession(page, { clearKept: ["src/parser.ts"] })

    await action(page, "Now rename").click()
    await dialog(page).getByRole("button", { name: "Rewind" }).click()
    await page.locator('[data-quiet="rewound"]').getByRole("button", { name: "Undo" }).click()
    await expect.poll(() => requests.clear).toBe(1)
    await expect(page.getByText("Rewind undone")).toBeVisible()
    await expect(page.getByText("1 file stays as it is: you changed it after the rewind. src/parser.ts")).toBeVisible()
  })

  test("rewinding to the first message leaves the Rewound line and the text in the composer", async ({ page }) => {
    await rewindSession(page)

    await action(page, "The parser drops").click()
    await dialog(page).getByRole("button", { name: "Rewind" }).click()
    await expect(page.locator('[data-quiet="userBubble"]')).toHaveCount(0)
    await expect(page.locator('[data-quiet="rewound"]')).toBeVisible()
    await expect(editor(page)).toHaveText("The parser drops the last token. Fix it.")
  })

  test("Undo keeps what the person typed after the rewind", async ({ page }) => {
    const requests = await rewindSession(page)

    await editor(page).fill("half a thought")
    await action(page, "Now rename").click()
    await dialog(page).getByRole("button", { name: "Rewind" }).click()
    await expect(editor(page)).toHaveText("Now rename the helper to readToken everywhere.")
    await editor(page).fill("Rename it to scanToken instead.")

    await page.locator('[data-quiet="rewound"]').getByRole("button", { name: "Undo" }).click()
    await expect.poll(() => requests.clear).toBe(1)
    await expect(page.locator('[data-quiet="userBubble"]')).toHaveCount(2)
    await expect(editor(page)).toHaveText("Rename it to scanToken instead.")
  })

  test("the next message commits the rewind and the line goes", async ({ page }) => {
    const requests = await rewindSession(page)

    await action(page, "Now rename").click()
    await dialog(page).getByRole("button", { name: "Rewind" }).click()
    await expect(page.locator('[data-quiet="rewound"]')).toBeVisible()

    await editor(page).fill("Rename it to scanToken instead")
    await page.keyboard.press("Enter")
    await expect.poll(() => requests.prompts).toEqual(["Rename it to scanToken instead"])
    expect(requests.commit).toBe(1)
    await expect(page.locator('[data-quiet="rewound"]')).toHaveCount(0)
  })

  test("a sub-session offers no rewind: its parent owns the conversation", async ({ page }) => {
    await rewindSession(page, { parent: true })

    await expect(page.locator('[data-quiet="userBubble"]')).toHaveCount(2)
    await expect(page.getByRole("button", { name: "Rewind to here" })).toHaveCount(0)
  })
})
