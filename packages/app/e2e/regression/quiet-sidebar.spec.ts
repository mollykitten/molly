import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { project, provider, sessionHref } from "../utils/app"
import { fakeSidebar } from "../utils/sidebar"
import { expectSessionTitle } from "../utils/waits"
import { mockWorkspace } from "../utils/workspace"

// The sidebar of a person with many sessions in molly's Quiet shell: 62 sessions in four projects, pins and two sections above
// the projects, "Show more" under each long list, folds that stay folded, a search that finds words in a transcript and opens the
// session at the message, and select mode with its bar. The server's `molly.sidebar` RPC is played by `e2e/utils/sidebar.ts`; the
// real store and the real index are covered by the core tests. With SB_SHOTS set the spec also writes screenshots (1440x900, both
// themes) to that folder.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const NAME = "QuietSidebar"

const model = { id: "quiet-model", name: "Quiet Model" }

const ROOT = `C:/OpenCode/${NAME}`

const PROJECTS = ["molly", "sota-client", "kittencore", "lumea-app"]

const id = (index: number) => `ses_sb_${String(index).padStart(3, "0")}`

const title = (index: number) => `Session ${String(index).padStart(2, "0")} of ${PROJECTS[index % PROJECTS.length]}`

// Newest first: the first session has the highest `updated`.
const COUNT = 62

const make = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: id(index),
    title: title(index),
    directory: `${ROOT}/${PROJECTS[index % PROJECTS.length]}`,
    projectID: `proj_${PROJECTS[index % PROJECTS.length]}`,
    time: {
      created: 1_700_000_000_000 + (count - index) * 60_000,
      updated: 1_700_000_000_000 + (count - index) * 60_000,
    },
  }))

const sessions = make(COUNT)

const TARGET = id(5)

const MESSAGE = "msg_sb_target"

const shots = process.env.SB_SHOTS

const shot = async (page: Page, name: string, theme: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.${theme}.png`) })
}

type Extra = {
  sessions?: NonNullable<Parameters<typeof mockWorkspace>[1]>["sessions"]
  workspace?: Partial<Parameters<typeof mockWorkspace>[1]>
  /** Routes that must win over the mock server's own: set after it, before the page loads. */
  routes?: (page: Page) => Promise<void>
}

async function open(page: Page, sidebar: ReturnType<typeof fakeSidebar>, extra: Extra = {}) {
  const held = extra.sessions ?? sessions

  await mockWorkspace(page, {
    name: NAME,
    // The first project is the workspace's own; the other three are projects the server lists.
    directory: `${ROOT}/${PROJECTS[0]}`,
    project: { id: `proj_${PROJECTS[0]}`, name: PROJECTS[0] },
    projects: PROJECTS.slice(1).map((name) => project({ id: `proj_${name}`, directory: `${ROOT}/${name}`, name })),
    provider: provider(model),
    sessions: held,
    pageMessages: () => ({ items: [] }),
    sessionStatus: () => Object.fromEntries(held.map((item) => [item.id, { type: "idle" }])),
    rpc: sidebar.rpc,
    seed: { tabs: [held[0]!.id] },
    ...extra.workspace,
  })
  await extra.routes?.(page)
  await page.goto(sessionHref(sessions[0]!.id))
  await expectSessionTitle(page, sessions[0]!.title)
  await expect(page.locator('[data-quiet="sidebar"]')).toBeVisible()
  await expect(page.locator('[data-quiet="sessionList"]')).toBeVisible()
}

const fixture = () =>
  fakeSidebar({
    state: {
      sections: [
        { id: "review", name: "Needs review", collapsed: false },
        { id: "later", name: "Later", collapsed: true },
      ],
      placement: {
        [id(1)]: "review",
        [id(6)]: "review",
        [id(3)]: "later",
        [id(7)]: "later",
      },
      pinned: [id(2), id(9)],
      unread: [id(4)],
    },
    titles: { [TARGET]: title(5), [id(8)]: title(8) },
    directories: { [TARGET]: sessions[5]!.directory, [id(8)]: sessions[8]!.directory },
    transcripts: {
      [TARGET]: [
        { messageID: "msg_sb_other", text: "Nothing about it here." },
        {
          messageID: MESSAGE,
          text: "The walrus module reads the config before the tunnel starts.",
        },
      ],
      [id(8)]: [
        {
          messageID: "msg_sb_second",
          text: "Pin the walrus section to the top.",
        },
      ],
    },
  })

const list = (page: Page) => page.locator('[data-quiet="sessionList"]')

for (const theme of ["light", "dark"] as const) {
  test(`62 sessions: pins and sections above the projects, folds, "Show more", ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    await open(page, fixture())

    // Pinned first, then the sections in their order, then a group per project.
    await expect(list(page).locator('[data-quiet="pinned"]')).toContainText("Pinned")
    await expect(list(page).locator('[data-quiet="pinned"] [data-quiet="sessionRow"]')).toHaveCount(2)
    await shot(page, "many", theme)
    await expect(list(page).locator('[data-quiet="section"]')).toHaveCount(2)
    await expect(list(page).locator('[data-quiet="section"]').first()).toContainText("Needs review")
    await expect(list(page).locator('[data-quiet="section"]').first().locator('[data-quiet="sessionRow"]')).toHaveCount(
      2,
    )

    // A folded section shows its count, not its rows.
    const later = list(page).locator('[data-quiet="section"]').nth(1)

    await expect(later).toContainText("Later")
    await expect(later.locator('[data-quiet="sessionRow"]')).toHaveCount(0)
    await expect(later.getByRole("button", { name: /Later/ })).toHaveAttribute("aria-expanded", "false")

    // A pinned or sectioned session is not repeated under its project.
    await expect(list(page).getByRole("link", { name: title(2) })).toHaveCount(1)

    // A long project shows eight rows and offers the rest.
    const group = list(page).locator('[data-quiet="group"]').first()

    await expect(group.locator('[data-quiet="sessionRow"], [data-quiet="activeSession"]')).toHaveCount(8)
    await group.getByRole("button", { name: /Show \d+ more/ }).click()
    await expect(group.getByRole("button", { name: "Show fewer" })).toBeVisible()
    await group.getByRole("button", { name: "Show fewer" }).click()
    await expect(group.locator('[data-quiet="sessionRow"], [data-quiet="activeSession"]')).toHaveCount(8)
  })

  test(`search finds words in a transcript, marks them and opens the session at the message, ${theme}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    await open(page, fixture())

    await page.locator('[data-quiet="sidebarSearch"] input').fill("walrus")

    const results = page.locator('[data-quiet="searchResult"]')

    await expect(results).toHaveCount(2)
    await expect(results.first()).toContainText("The walrus module reads the config")
    await expect(results.first().locator("mark")).toHaveText("walrus")
    await shot(page, "search", theme)

    await results.first().click()
    await expect(page).toHaveURL(new RegExp(`${TARGET}.*#message-${MESSAGE}`))
    // The search stays, so the next result is one click away.
    await expect(page.locator('[data-quiet="sidebarSearch"] input')).toHaveValue("walrus")
    await expect(results).toHaveCount(2)
  })
}

test("an empty search says so, and Escape clears it", async ({ page }) => {
  await open(page, fixture())

  const field = page.locator('[data-quiet="sidebarSearch"] input')

  await field.fill("zzyzx")
  await expect(page.locator('[data-quiet="sidebar"]')).toContainText("No sessions match “zzyzx”.")
  await field.press("Escape")
  await expect(field).toHaveValue("")
  await expect(list(page)).toBeVisible()
})

test("pinning from a row's menu moves the session under Pinned and tells the server", async ({ page }) => {
  const sidebar = fixture()

  await page.emulateMedia({ reducedMotion: "reduce" })
  await open(page, sidebar)

  // The row and its actions share a wrapper, which is what a hover reveals them on.
  const row = list(page).locator(".qk-session", { hasText: title(0) })

  await row.hover()
  await row.getByRole("button", { name: "Session actions" }).click()
  await page.getByRole("menuitem", { name: "Pin" }).click()

  await expect(
    list(page).locator(
      '[data-quiet="pinned"] [data-quiet="sessionRow"], [data-quiet="pinned"] [data-quiet="activeSession"]',
    ),
  ).toHaveCount(3)
  await expect.poll(() => sidebar.calls.some((call) => call.method === "session.pin")).toBe(true)
  expect(sidebar.state.pinned).toContain(sessions[0]!.id)
})

for (const theme of ["light", "dark"] as const) {
  test(`select mode archives the chosen sessions in one step, ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    await open(page, fixture())

    await page.getByRole("button", { name: "List options" }).click()
    await page.getByRole("menuitem", { name: "Select sessions" }).click()

    const bar = page.locator('[data-quiet="selectionBar"]')

    await expect(bar).toBeVisible()
    await expect(bar).toContainText("0 sessions selected")

    // Group rows are the ones with project names in their titles; choose three.
    for (const index of [10, 11, 12])
      await list(page)
        .getByRole("checkbox", { name: title(index) })
        .click()
    await expect(bar).toContainText("3 sessions selected")
    await shot(page, "selecting", theme)

    const archived = page.waitForRequest((request) => request.method() === "PATCH")

    await bar.getByRole("button", { name: "Archive" }).click()
    await archived

    await expect(page.getByText("3 sessions archived")).toBeVisible()
    await expect(bar).toHaveCount(0)
  })
}

const WT = `${ROOT}/wt/fix-vpn`

// What `molly.worktrees.inspect` says about a clean worktree on its own branch.
const CLEAN = { branch: "fix/vpn", ignored: [], ignoredCount: 0, changed: [], changedCount: 0, unmerged: 0 }

const RECORDED = { "molly.worktrees": [{ directory: WT, branch: "fix/vpn" }] }

test("archiving a batch offers the worktree two of them share once, after all are archived", async ({ page }) => {
  const sidebar = fixture()
  const removed: unknown[] = []

  // Two of the sessions started in the same worktree. Asked one by one, each would find the other still live and keep it.
  const shared = sessions.map((item, index) =>
    index === 10 || index === 11 ? { ...item, directory: WT, projectID: `proj_${PROJECTS[0]}`, metadata: RECORDED } : item,
  )

  await page.emulateMedia({ reducedMotion: "reduce" })
  await open(page, sidebar, {
    sessions: shared,
    workspace: {
      project: { id: `proj_${PROJECTS[0]}`, name: PROJECTS[0], sandboxes: [WT] },
      worktrees: [{ directory: `${ROOT}/${PROJECTS[0]}` }, { directory: WT, strategy: "git" }],
      rpc: (call) => sidebar.rpc(call) ?? (call.rpcID === "molly.worktrees" ? CLEAN : undefined),
      onWorktreeRemove: (input) => void removed.push(input),
    },
  })

  await page.getByRole("button", { name: "List options" }).click()
  await page.getByRole("menuitem", { name: "Select sessions" }).click()

  for (const index of [10, 11]) await list(page).getByRole("checkbox", { name: title(index) }).click()

  await page.locator('[data-quiet="selectionBar"]').getByRole("button", { name: "Archive" }).click()

  await expect(page.getByText("2 sessions archived")).toBeVisible()
  // One dialog for the one worktree, not one per session.
  await expect(page.locator('[data-quiet="worktree-remove"]')).toHaveCount(1)
  await shot(page, "worktree-bulk", "light")
  await page.locator('[data-quiet="worktree-remove"]').click()

  await expect.poll(() => removed.length).toBe(1)
  expect(removed[0]).toMatchObject({ directory: WT, force: false })
})

test("a session archived from its row's menu offers the worktree it made too", async ({ page }) => {
  const sidebar = fixture()

  const made = sessions.map((item, index) =>
    index === 12 ? { ...item, directory: WT, projectID: `proj_${PROJECTS[0]}`, metadata: RECORDED } : item,
  )

  await page.emulateMedia({ reducedMotion: "reduce" })
  await open(page, sidebar, {
    sessions: made,
    workspace: {
      project: { id: `proj_${PROJECTS[0]}`, name: PROJECTS[0], sandboxes: [WT] },
      worktrees: [{ directory: `${ROOT}/${PROJECTS[0]}` }, { directory: WT, strategy: "git" }],
      rpc: (call) => sidebar.rpc(call) ?? (call.rpcID === "molly.worktrees" ? CLEAN : undefined),
    },
  })

  const row = list(page).locator(".qk-session", { hasText: title(12) })

  await row.hover()
  await row.getByRole("button", { name: "Session actions" }).click()
  await page.getByRole("menuitem", { name: "Archive" }).click()

  await expect(page.getByText("Remove this session's worktree?")).toBeVisible()
})

// The open session is loaded in the window, and the window's copy used to bring its row back after the archive event.
test("the open session leaves the list when it is archived, the view moves off it, and unarchive brings it back", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await open(page, fixture())

  const row = () => list(page).locator(".qk-session", { hasText: title(0) })

  await expect(row()).toHaveCount(1)
  await row().hover()
  await row().getByRole("button", { name: "Session actions" }).click()
  await page.getByRole("menuitem", { name: "Archive" }).click()

  await expect(page.getByText("1 session archived")).toBeVisible()
  await expect(page).not.toHaveURL(new RegExp(`${sessions[0]!.id}$`))
  // The view goes home, where Recent lists the newest sessions: the archived one is gone, the next one is first.
  const recent = page.locator('[data-quiet="recent"]')

  await expect(recent.getByText(title(0), { exact: true })).toHaveCount(0)
  await expect(recent.locator(".qk-nav-item").first()).toHaveText(title(1))

  // Opened again by its link, the archived session is unarchived from the command palette and is listed again.
  await page.goto(sessionHref(sessions[0]!.id))
  await expectSessionTitle(page, sessions[0]!.title)
  await page.keyboard.press("ControlOrMeta+Shift+P")

  const dialog = page.getByRole("dialog")

  await dialog.getByRole("combobox").fill("unarchive session")
  await dialog.getByRole("option", { name: /^Unarchive session/ }).click()

  await expect(row()).toHaveCount(1)
})

test("the archive toast counts the sessions the server archived, not the ones asked for", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await open(page, fixture())

  // The server refuses one of the two.
  await page.route(new RegExp(`/api/session/${id(11)}$`), (route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({ status: 500, json: { message: "refused" } })
      : route.fallback(),
  )

  await page.getByRole("button", { name: "List options" }).click()
  await page.getByRole("menuitem", { name: "Select sessions" }).click()

  for (const index of [10, 11]) await list(page).getByRole("checkbox", { name: title(index) }).click()

  await page.locator('[data-quiet="selectionBar"]').getByRole("button", { name: "Archive" }).click()

  await expect(page.getByText("1 session archived")).toBeVisible()
  await expect(page.getByText("2 sessions archived")).toHaveCount(0)
})

test("Escape leaves select mode", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await open(page, fixture())

  await page.getByRole("button", { name: "List options" }).click()
  await page.getByRole("menuitem", { name: "Select sessions" }).click()
  await expect(page.locator('[data-quiet="selectionBar"]')).toBeVisible()

  await page.keyboard.press("Escape")
  await expect(page.locator('[data-quiet="selectionBar"]')).toHaveCount(0)
})

test("a search row names the project of the session's own folder", async ({ page }) => {
  const sidebar = fakeSidebar({
    titles: { [TARGET]: title(5) },
    transcripts: { [TARGET]: [{ messageID: MESSAGE, text: "The walrus module." }] },
    directories: { [TARGET]: `${ROOT}/${PROJECTS[5 % PROJECTS.length]}` },
  })

  await open(page, sidebar)
  await page.locator('[data-quiet="sidebarSearch"] input').fill("walrus")

  await expect(page.locator('[data-quiet="searchResult"]').first()).toContainText(PROJECTS[5 % PROJECTS.length]!)
})

test("a pin older than the index window is loaded by id, and one the server lost says so and lets go", async ({ page }) => {
  // The window holds the newest 200 root sessions; the oldest of 205 is a pin from long ago.
  const many = make(205)
  const OLD = many[204]!.id

  const sidebar = fakeSidebar({ state: { pinned: [OLD, "ses_lost"] } })

  await open(page, sidebar, {
    sessions: many,
    // The server's answer for an id it has no session for.
    routes: (loaded) =>
      loaded.route(/\/api\/session\/ses_lost$/, (route) =>
        route.fulfill({
          status: 404,
          // SAFETY: the server's wire body for a missing session, which the client decodes into its own error.
          // oxlint-disable-next-line anti-slop-effect/no-manual-tagged-construction -- see SAFETY above
          json: { _tag: "SessionNotFoundError", sessionID: "ses_lost", message: "Session not found: ses_lost" },
        }),
      ),
  })

  const pinned = list(page).locator('[data-quiet="pinned"]')

  await expect(pinned.getByRole("link", { name: many[204]!.title })).toBeVisible()
  await expect(pinned.getByText("Session not found")).toBeVisible()
  await expect(list(page).locator('[data-quiet="group"]', { hasText: many[204]!.title })).toHaveCount(0)

  // The row is a session like the others: it opens.
  await pinned.getByRole("link", { name: many[204]!.title }).click()
  await expect(page).toHaveURL(new RegExp(OLD))

  const lost = pinned.locator(".qk-session", { hasText: "Session not found" })

  await lost.hover()
  await lost.getByRole("button", { name: "Session actions" }).click()
  await page.getByRole("menuitem", { name: "Unpin" }).click()

  await expect(pinned.getByText("Session not found")).toHaveCount(0)
  expect(sidebar.state.pinned).toEqual([OLD])
})
