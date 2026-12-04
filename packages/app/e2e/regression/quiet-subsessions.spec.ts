import { expect, test, type Page } from "@playwright/test"
import { SERVER, provider, session, sessionHref } from "../utils/app"
import { assistantMessage, shell, textPart, userMessage, userText } from "../utils/timeline"
import { mockWorkspace, openSession } from "../utils/workspace"

// Sub-sessions in molly's Quiet shell: they nest under the session that started them with a status and a pull request, and
// the whole chain the brain drives shows in the window: the model calls session_start, the new session appears under the
// parent, it answers, and the parent gets its report as a note and goes on.
//
// The server here is a mock that plays both the model and the plugin; the real chain (a scripted model, the plugin, the
// worktree) is `packages/core/test/plugin/subsessions.test.ts`. What this spec holds is what the window does with it.

const NAME = "QuietSubsessions"
const model = { id: "quiet-model", name: "Quiet Model" }
const KEY = "molly.subsession"
const DIRECTORY = `C:/OpenCode/${NAME}`

const parentID = "ses_parent_release"
// A real session id is `ses_` and 26 characters: the note's link into a session accepts nothing shorter.
const notesID = `ses_notes${"0".repeat(21)}`

// The model of the parent: a session without one cannot send a prompt.
const parentModel = { id: model.id, providerID: "opencode" }

const marker = (sessionID: string, name: string, extra: Record<string, unknown> = {}) => ({
  [KEY]: {
    sessionID,
    parentID,
    name,
    initiation: "user_asked",
    context: "fresh",
    worktree: true,
    directory: `${DIRECTORY}/.worktrees/${name}`,
    branch: `molly/${name}-1a2b`,
    created: 1700000100000,
    ...extra,
  },
})

const child = (id: string, name: string, title: string, extra: Record<string, unknown> = {}, created = 1700000100000) => ({
  id,
  title,
  time: { created, updated: created },
  metadata: marker(id, name, { created, ...extra }),
})

async function reload(page: Page) {
  await page.reload()
  await expect(page.locator('[data-quiet="sidebar"]')).toBeVisible()
}

test("sub-sessions nest under their parent with a status dot and a pull request, and fold away", async ({ page }) => {
  await mockWorkspace(page, {
    name: NAME,
    provider: provider(model),
    sessions: [
      { id: parentID, title: "Release 2.4", time: { created: 1700000000000, updated: 1700000000000 } },
      child("ses_child_a", "changelog", "Changelog and version", {}, 1700000100000),
      child("ses_child_b", "tray", "Fix tray icon", { pr: { url: "https://github.com/mollykitten/molly/pull/42", number: 42 } }, 1700000200000),
      child("ses_child_c", "installer", "Windows installer", {}, 1700000300000),
      // Its parent is not in the list: it stays a row of its own instead of vanishing.
      { ...child("ses_orphan", "stray", "Stray session"), metadata: marker("ses_orphan", "stray", { parentID: "ses_gone" }) },
    ],
    pageMessages: () => ({ items: [] }),
    sessionStatus: () => ({ ses_child_a: { type: "running" }, ses_child_b: { type: "idle" }, ses_child_c: { type: "idle" } }),
    seed: { tabs: [parentID] },
  })
  await page.goto(sessionHref(parentID))
  await expect(page.locator('[data-quiet="sidebar"]')).toBeVisible()

  const list = page.getByRole("group", { name: "Sub-sessions of Release 2.4" })
  await expect(list).toBeVisible()
  await expect(list.getByRole("link")).toHaveText(["Changelog and version", "Fix tray icon", "Windows installer"])
  await expect(list.getByRole("img", { name: "Working" })).toHaveCount(1)
  await expect(list.getByRole("img", { name: "Idle" })).toHaveCount(2)

  // The parent says it has sub-sessions; the stray one is a plain row beside it.
  await expect(page.getByRole("img", { name: "Started sub-sessions" })).toBeVisible()
  await expect(page.locator('[data-quiet="sidebar"]').getByRole("link", { name: "Stray session", exact: true })).toBeVisible()

  // The pull request is a button of its own; it does not open the session.
  await expect(list.getByRole("button", { name: "Pull request #42" })).toBeVisible()

  // Folding hides them and counts them.
  await page.getByRole("button", { name: "Hide sub-sessions" }).click()
  await expect(list).toBeHidden()
  await expect(page.getByRole("button", { name: "Show sub-sessions" })).toBeVisible()
  await page.getByRole("button", { name: "Show sub-sessions" }).click()
  await expect(list).toBeVisible()

  // A sub-session opens like any session.
  await list.getByRole("link", { name: "Fix tray icon" }).click()
  await expect(page).toHaveURL(sessionHref("ses_child_b", SERVER))
})

test("a sub-session in a worktree shows the worktree beside its title, as a session of its own does; one in the checkout shows none", async ({ page }) => {
  const worktree = `${DIRECTORY}/wt/changelog`
  await mockWorkspace(page, {
    name: NAME,
    provider: provider(model),
    directory: DIRECTORY,
    project: { sandboxes: [worktree] },
    worktrees: [{ directory: DIRECTORY }, { directory: worktree, strategy: "git" }],
    sessions: [
      { id: parentID, title: "Release 2.4", directory: DIRECTORY, time: { created: 1700000000000, updated: 1700000000000 } },
      { ...child("ses_child_a", "changelog", "Changelog and version"), directory: worktree },
      { ...child("ses_child_b", "tray", "Fix tray icon"), directory: DIRECTORY },
    ],
    pageMessages: () => ({ items: [] }),
    sessionStatus: () => ({ ses_child_a: { type: "idle" }, ses_child_b: { type: "idle" } }),
    seed: { tabs: [parentID] },
  })
  await page.goto(sessionHref(parentID))

  const list = page.getByRole("group", { name: "Sub-sessions of Release 2.4" })
  await expect(list).toBeVisible()
  await expect(list.locator('[data-quiet="sessionPlace"]')).toHaveCount(1)
  await expect(list.getByRole("link", { name: /Changelog and version/ }).locator('[data-quiet="sessionPlace"]')).toHaveText("changelog")
  await expect(list.getByRole("link", { name: /Fix tray icon/ }).locator('[data-quiet="sessionPlace"]')).toHaveCount(0)
})

test("a long list of sub-sessions shows its first rows, keeps a waiting one in view, and opens on Show more", async ({ page }) => {
  const kids = Array.from({ length: 11 }, (_, index) =>
    child(`ses_many_${index}`, `job-${index}`, `Job ${index}`, {}, 1700000100000 + index * 1000),
  )
  await mockWorkspace(page, {
    name: NAME,
    provider: provider(model),
    sessions: [{ id: parentID, title: "Release 2.4", time: { created: 1700000000000, updated: 1700000000000 } }, ...kids],
    pageMessages: () => ({ items: [] }),
    sessionStatus: () => Object.fromEntries(kids.map((kid) => [kid.id, { type: "idle" }])),
    seed: { tabs: [parentID] },
  })
  await page.goto(sessionHref(parentID))
  const list = page.getByRole("group", { name: "Sub-sessions of Release 2.4" })
  await expect(list.getByRole("link")).toHaveCount(8)
  await expect(list.getByRole("link").first()).toHaveText("Job 0")
  await list.getByRole("button", { name: "Show 3 more" }).click()
  await expect(list.getByRole("link")).toHaveCount(11)
  await list.getByRole("button", { name: "Show fewer" }).click()
  await expect(list.getByRole("link")).toHaveCount(8)
})

test("the model starts a session, it appears under the parent, answers, and the parent gets its report and goes on", async ({ page }) => {
  const created = 1700000000000
  const ask = userMessage([userText("Start a worker to write the notes.", { id: "prt_ask" })], { id: "msg_ask", created })
  const started = assistantMessage(
    [shell("tool_start", "completed", `Started the sub-session "notes" (sessionID: ${notesID}).`, "session_start")],
    { id: "msg_started", parentID: ask.id, created: created + 1000 },
  )
  const report = {
    id: "msg_report",
    type: "synthetic" as const,
    time: { created: created + 5000 },
    text: `<session-report name="notes" sessionID="${notesID}" outcome="succeeded">\ndone: notes are in NOTES.md\n</session-report>`,
    description: "notes: finished a turn",
    metadata: { source: "molly.session", kind: "report", childID: notesID },
  }
  const continued = assistantMessage([textPart("prt_continued", "The worker finished: the notes are in NOTES.md.")], {
    id: "msg_continued",
    parentID: "msg_report",
    created: created + 6000,
  })

  const stage = { value: "asked" as "asked" | "started" | "reported" }
  const status = { child: undefined as "running" | "idle" | undefined }

  const workspace = await openSession(page, {
    name: NAME,
    provider: provider(model),
    sessions: [{ id: parentID, title: "Release 2.4", model: parentModel, time: { created, updated: created } }],
    pageMessages: (sessionID) => {
      if (sessionID !== parentID) return { items: [] }
      if (stage.value === "asked") return { items: [] }
      if (stage.value === "started") return { items: [ask, started] }
      return { items: [ask, started, report, continued] }
    },
    sessionStatus: () => (status.child ? { [notesID]: { type: status.child } } : {}),
    // The mock is the model: a message to the parent makes it call session_start.
    onPrompt: (prompt) => {
      if (prompt.sessionID !== parentID || stage.value !== "asked") return
      stage.value = "started"
      status.child = "running"
      workspace.sessions.push(
        session({ directory: workspace.directory, projectID: workspace.projectID, ...child(notesID, "notes", "Write the notes", {}, created + 2000) }),
      )
    },
  })

  const editor = page.locator('[data-component="composer-editor"]')
  await editor.fill("Start a worker to write the notes.")
  await page.keyboard.press("Enter")
  await expect.poll(() => stage.value).toBe("started")

  // The new session shows under the parent, working.
  await reload(page)
  const list = page.getByRole("group", { name: "Sub-sessions of Release 2.4" })
  await expect(list.getByRole("link")).toHaveText(["Write the notes"])
  await expect(list.getByRole("img", { name: "Working" })).toBeVisible()

  // It answers: its turn ends, the parent is told and goes on.
  status.child = "idle"
  stage.value = "reported"
  await reload(page)
  await expect(list.getByRole("img", { name: "Idle" })).toBeVisible()
  await expect(page.getByText("The worker finished: the notes are in NOTES.md.")).toBeVisible()

  // The report is a quiet note from another session, with a way into it.
  const note = page.getByText("From another session")
  await expect(note).toBeVisible()
  await page.getByRole("button", { name: "Open", exact: true }).click()
  await expect(page).toHaveURL(sessionHref(notesID, SERVER))
})

test("an offer is a card with New session and Do it here, and no always", async ({ page }) => {
  const request = {
    id: "perm_offer",
    sessionID: parentID,
    action: "molly.subsession.offer",
    resources: ["emulator"],
    metadata: { subsession: { type: "offer", title: "Run the emulator checks", name: "emulator", prompt: "Run them.", worktree: true, context: "fresh", model: null } },
    save: [],
  }
  await mockWorkspace(page, {
    name: NAME,
    provider: provider(model),
    sessions: [{ id: parentID, title: "Release 2.4", model: parentModel }],
    permissions: [request],
    sessionPermissions: { [parentID]: [request] },
    sessionStatus: () => ({ [parentID]: { type: "running" } }),
    pageMessages: () => ({ items: [] }),
  })

  // A pending request replaces the composer, so the session is opened by its link.
  await page.goto(sessionHref(parentID))
  const card = page.locator('[data-quiet="approval"]')
  await expect(card).toContainText("Start a session of its own?")
  await expect(card).toContainText("Run the emulator checks")
  await expect(card.getByRole("button", { name: "New session" })).toBeVisible()
  await expect(card.getByRole("button", { name: "Do it here" })).toBeVisible()
  await expect(card.getByRole("button", { name: /always/i })).toHaveCount(0)
})

test("a proposal waits under the reply until the user starts it or drops it", async ({ page }) => {
  const calls: string[] = []
  const proposals = [
    {
      id: "prp_one",
      parentID,
      title: "Run the emulator checks",
      name: "emulator",
      prompt: "Build the debug app and run the network switch scenario on the emulator.",
      worktree: true,
      context: "fork",
      model: null,
      created: 1700000000000,
      expires: 1800000000000,
    },
  ]

  await openSession(page, {
    name: NAME,
    provider: provider(model),
    sessions: [{ id: parentID, title: "Release 2.4" }],
    pageMessages: () => ({ items: [] }),
    onRpc: ({ rpcID, method, input }) => {
      if (rpcID !== "molly.subsessions") return undefined
      if (method === "proposals") return proposals.map((item) => ({ ...item }))
      calls.push(`${method}:${String((input as { proposalID?: unknown } | undefined)?.proposalID)}`)
      if (method === "start") {
        proposals.length = 0
        return { sessionID: "ses_child_emulator", name: "emulator" }
      }
      if (method === "dismiss") proposals.length = 0
      return {}
    },
  })

  const card = page.getByText("Proposed session")
  await expect(card).toBeVisible()
  await expect(page.getByText("Run the emulator checks")).toBeVisible()
  await expect(page.getByText("Own worktree and branch")).toBeVisible()
  await expect(page.getByText("Copy of this conversation")).toBeVisible()

  await page.getByRole("button", { name: "Start it" }).click()
  await expect.poll(() => calls).toEqual(["start:prp_one"])
  await expect(card).toBeHidden()
})
