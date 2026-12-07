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

const sessions = Array.from({ length: COUNT }, (_, index) => ({
  id: id(index),
  title: title(index),
  directory: `${ROOT}/${PROJECTS[index % PROJECTS.length]}`,
  projectID: `proj_${PROJECTS[index % PROJECTS.length]}`,
  time: {
    created: 1_700_000_000_000 + (COUNT - index) * 60_000,
    updated: 1_700_000_000_000 + (COUNT - index) * 60_000,
  },
}))

const TARGET = id(5)

const MESSAGE = "msg_sb_target"

const shots = process.env.SB_SHOTS

const shot = async (page: Page, name: string, theme: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.${theme}.png`) })
}

async function open(page: Page, sidebar: ReturnType<typeof fakeSidebar>) {
  await mockWorkspace(page, {
    name: NAME,
    // The first project is the workspace's own; the other three are projects the server lists.
    directory: `${ROOT}/${PROJECTS[0]}`,
    project: { id: `proj_${PROJECTS[0]}`, name: PROJECTS[0] },
    projects: PROJECTS.slice(1).map((name) => project({ id: `proj_${name}`, directory: `${ROOT}/${name}`, name })),
    provider: provider(model),
    sessions,
    pageMessages: () => ({ items: [] }),
    sessionStatus: () => Object.fromEntries(sessions.map((item) => [item.id, { type: "idle" }])),
    rpc: sidebar.rpc,
    seed: { tabs: [sessions[0]!.id] },
  })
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
