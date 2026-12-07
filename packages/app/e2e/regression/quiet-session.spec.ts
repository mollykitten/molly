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

test("folds the tool calls of a reply into one summary and keeps the shell output in its card", async ({ page }) => {
  await open(page, { tools: true })

  const group = page.locator('[data-quiet="toolGroup"]')
  const summary = group.locator('[data-quiet="toolSummary"]')
  const rows = group.locator('[data-quiet="toolRow"]')
  await expect(summary).toContainText("1 action")
  await expect(summary).toHaveAttribute("aria-expanded", "false")
  await expect(rows).toHaveCount(0)

  // The command and its output stay in their own card either way.
  const card = page.locator('[data-quiet="shellCard"]')
  await expect(card).toContainText("git status")
  await expect(card).toContainText("nothing to commit")

  await summary.click()
  await expect(summary).toHaveAttribute("aria-expanded", "true")
  await expect(rows).toHaveCount(1)
  await expect(rows).toContainText("git status")

  await summary.click()
  await expect(summary).toHaveAttribute("aria-expanded", "false")
  await expect(rows).toHaveCount(0)
})

test.describe("approval card", () => {
  const request = {
    id: "perm_quiet",
    sessionID,
    action: "shell",
    resources: ["git status"],
    metadata: { input: { command: "git status" } },
    save: [],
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
    { button: "Always for git status", decision: "always" },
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
  await page.locator('[data-quiet="recent"]').getByRole("link", { name: title, exact: true }).click()
  await expect(page).toHaveURL(sessionHref(sessionID, SERVER))
  await expectSessionTitle(page, title)
})
