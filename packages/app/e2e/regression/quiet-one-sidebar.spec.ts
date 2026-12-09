import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { provider, sessionHref } from "../utils/app"
import { fakeSidebar } from "../utils/sidebar"
import { expectSessionTitle } from "../utils/waits"
import { mockWorkspace } from "../utils/workspace"

// One sidebar in molly's Quiet shell: the same navigation on every screen (Home, a session, a session with its inspector
// open, Memory, Automations, the board, which the sidebar's Kanban opens), folded into a strip by hand or when the window is too narrow, and the hand's
// choice remembered. With ONE_SHOTS set the walk writes a screenshot of every screen, both themes, to that folder.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const NAME = "OneSidebar"

const model = { id: "quiet-model", name: "Quiet Model" }

const ROOT = `C:/OpenCode/${NAME}`

const PROJECTS = ["molly", "acme-kit"]

const sessions = Array.from({ length: 8 }, (_, index) => ({
  id: `ses_one_${index}`,
  title: `Session ${index + 1} of ${PROJECTS[index % PROJECTS.length]}`,
  directory: `${ROOT}/${PROJECTS[index % PROJECTS.length]}`,
  projectID: `proj_${PROJECTS[index % PROJECTS.length]}`,
  time: { created: 1_700_000_000_000 + (8 - index) * 60_000, updated: 1_700_000_000_000 + (8 - index) * 60_000 },
}))

const shots = process.env.ONE_SHOTS

const shot = async (page: Page, name: string) => {
  if (!shots) return
  mkdirSync(shots, { recursive: true })
  await page.screenshot({ path: join(shots, `${name}.png`) })
}

const sidebarRpc = fakeSidebar({}).rpc

async function open(page: Page) {
  await mockWorkspace(page, {
    name: NAME,
    directory: `${ROOT}/${PROJECTS[0]}`,
    project: { id: `proj_${PROJECTS[0]}`, name: PROJECTS[0] },
    provider: provider(model),
    sessions,
    pageMessages: () => ({ items: [] }),
    sessionStatus: () => ({ [sessions[1]!.id]: { type: "busy" } }),
    // The setup was done: the first-run screen stays away, and the sidebar is the one the person sees every day.
    rpc: (call) => (call.rpcID === "molly.onboarding" && call.method === "get" ? { done: true, at: 1 } : sidebarRpc(call)),
    seed: { tabs: [sessions[0]!.id] },
  })
}

const root = (page: Page) => page.locator('[data-quiet="root"]')

const openSession = async (page: Page) => {
  await page.goto(sessionHref(sessions[0]!.id))
  await expectSessionTitle(page, sessions[0]!.title)
}

/** Every screen the sidebar shows on, reached the way a person reaches it. */
const SCREENS: { name: string; go: (page: Page) => Promise<void> }[] = [
  {
    name: "home",
    go: async (page) => {
      await page.goto("/")
      await expect(root(page)).toHaveAttribute("data-screen", "home")
    },
  },
  {
    name: "session",
    go: async (page) => {
      await openSession(page)
      // The inspector stays open for a session once opened: close it, so the page is the conversation alone.
      await expect(async () => {
        if ((await root(page).getAttribute("data-screen")) === "focus") await page.locator('[data-quiet="inspectorToggle"]').click()
        await expect(root(page)).toHaveAttribute("data-screen", "session", { timeout: 2_000 })
      }).toPass({ timeout: 20_000 })
    },
  },
  {
    name: "inspector",
    go: async (page) => {
      await openSession(page)
      // The page may still be wiring its top bar: click until the inspector is open.
      await expect(async () => {
        if ((await root(page).getAttribute("data-screen")) !== "focus") await page.locator('[data-quiet="inspectorToggle"]').click()
        await expect(root(page)).toHaveAttribute("data-screen", "focus", { timeout: 2_000 })
      }).toPass({ timeout: 20_000 })
    },
  },
  {
    name: "memory",
    go: async (page) => {
      await page.goto("/memory")
      await expect(root(page)).toHaveAttribute("data-screen", "memory")
    },
  },
  {
    name: "automations",
    go: async (page) => {
      await page.goto("/automations")
      await expect(root(page)).toHaveAttribute("data-screen", "automations")
    },
  },
  {
    name: "board",
    go: async (page) => {
      await openSession(page)
      await page.locator('[data-quiet="sidebar"] [data-quiet="navKanban"]').click()
      await expect(root(page)).toHaveAttribute("data-screen", "board")
    },
  },
  {
    name: "settings",
    go: async (page) => {
      await page.goto("/")
      await expect(root(page)).toHaveAttribute("data-screen", "home")
      // Home may still be settling its first draft: click until Settings opens.
      await expect(async () => {
        if ((await root(page).getAttribute("data-screen")) !== "settings")
          await page.locator('[data-quiet="navSettings"]').click()
        await expect(root(page)).toHaveAttribute("data-screen", "settings", { timeout: 2_000 })
      }).toPass({ timeout: 20_000 })
    },
  },
]

const sidebar = (page: Page) => page.locator('[data-quiet="sidebar"]')

const slot = (page: Page) => page.locator(".qk-nav-slot")

/** The rows of the sidebar every screen shows, by their e2e keys. */
const ROWS = ["newSession", "navInbox", "navAutomations", "navMemory", "navKanban", "navFold", "navSettings"]

const rowsOf = async (page: Page) =>
  sidebar(page)
    .locator("[data-quiet]")
    .evaluateAll((nodes, keys) => nodes.map((node) => node.getAttribute("data-quiet")).filter((key) => keys.includes(key ?? "")), ROWS)

const fold = (page: Page) => sidebar(page).locator('[data-quiet="navFold"]').click()

test.describe("one sidebar", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await open(page)
  })

  test("every screen shows the same sidebar, the inspector and Settings included", async ({ page }) => {
    for (const screen of SCREENS) {
      await screen.go(page)
      await expect(sidebar(page), screen.name).toBeVisible()
      expect(await rowsOf(page), screen.name).toEqual(ROWS)
      await expect(page.locator('[data-quiet="rail"]'), screen.name).toHaveCount(0)

      // The board's five columns need 1560px beside the open sidebar: at 1440 it is the strip, and that is not saved.
      if (screen.name === "board") await expect(sidebar(page), screen.name).toHaveAttribute("data-folded", "")
      else await expect(sidebar(page), screen.name).not.toHaveAttribute("data-folded", "")
    }

    // A window wide enough for the board keeps the sidebar open beside its five columns.
    await SCREENS.find((item) => item.name === "board")!.go(page)
    await page.setViewportSize({ width: 1600, height: 900 })
    await expect(sidebar(page)).not.toHaveAttribute("data-folded", "")
    expect(await page.evaluate(() => localStorage.getItem("quiet.nav.folded"))).toBeNull()
    await page.setViewportSize({ width: 1440, height: 900 })

    // The session list stays when the inspector opens: the sidebar is not swapped for another.
    await SCREENS.find((item) => item.name === "inspector")!.go(page)
    await expect(page.locator('[data-quiet="sessionList"]')).toBeVisible()
    await expect(sidebar(page).getByText(sessions[2]!.title)).toBeVisible()

    // Settings lists its pages in a column of the page area, to the right of the sidebar, and the sidebar marks Settings.
    await SCREENS.find((item) => item.name === "settings")!.go(page)
    await expect(page.locator('[data-quiet="settingsNav"]')).toBeVisible()
    await expect(sidebar(page).locator('[data-quiet="settingsNav"]')).toHaveCount(0)
    await expect(sidebar(page).locator('[data-quiet="navSettings"]')).toHaveAttribute("aria-current", "page")
    await page.locator('[data-quiet="settingsNav"]').getByText("Providers", { exact: true }).click()
    await expect(page.locator('[data-quiet="navActive"]')).toHaveText("Providers")
    await expect(sidebar(page)).toBeVisible()
  })

  test("the place on screen is marked, and a place opens its screen", async ({ page }) => {
    await openSession(page)
    await sidebar(page).locator('[data-quiet="navMemory"]').click()
    await expect(root(page)).toHaveAttribute("data-screen", "memory")
    await expect(sidebar(page).locator('[data-quiet="navMemory"]')).toHaveAttribute("aria-current", "page")
    await sidebar(page).locator('[data-quiet="navAutomations"]').click()
    await expect(root(page)).toHaveAttribute("data-screen", "automations")
    await expect(sidebar(page).locator('[data-quiet="navAutomations"]')).toHaveAttribute("aria-current", "page")
    await sidebar(page).getByText(sessions[2]!.title).click()
    await expect(root(page)).toHaveAttribute("data-screen", "session")

    // Kanban opens the board in place of the page; the session's top bar has no switch of its own for it.
    await expect(page.locator('[data-quiet="topbar"] [data-quiet="segment"]')).toHaveCount(0)
    const kanban = sidebar(page).locator('[data-quiet="navKanban"]')
    await kanban.click()
    await expect(root(page)).toHaveAttribute("data-screen", "board")
    await expect(kanban).toHaveAttribute("aria-current", "page")
    await expect(page.locator('[data-quiet="headerTitle"]')).toHaveText("Kanban")
    // A second press is not a toggle: the board stays.
    await kanban.click()
    await expect(root(page)).toHaveAttribute("data-screen", "board")
    // Inbox leaves the board, and so does Inbox when it is the page under the board.
    const inbox = sidebar(page).locator('[data-quiet="navInbox"]')
    await inbox.click()
    await expect(root(page)).toHaveAttribute("data-screen", "inbox")
    await expect(inbox).toHaveAttribute("aria-current", "page")
    await expect(kanban).not.toHaveAttribute("aria-current", "page")
    await kanban.click()
    await expect(root(page)).toHaveAttribute("data-screen", "board")
    await inbox.click()
    await expect(root(page)).toHaveAttribute("data-screen", "inbox")
  })

  test("folding by hand is a strip of the same rows, kept across a reload, and the shortcut opens it again", async ({ page }) => {
    await openSession(page)
    await fold(page)
    await expect(sidebar(page)).toHaveAttribute("data-folded", "")
    await expect(page.locator('[data-quiet="sessionList"]')).toBeHidden()
    expect(await rowsOf(page)).toEqual(ROWS)
    // A strip: as wide as an icon with the paddings around it, and the icons stay where they were in the open sidebar.
    const strip = await slot(page).boundingBox()

    expect(strip!.width).toBeLessThan(80)
    // The sessions leave the strip: Inbox counts on its icon those that wait or are at work (one runs here), and says so.
    await expect(sidebar(page).locator('[data-quiet="sessionList"], [data-quiet="stripSession"]')).toBeHidden()
    const inbox = sidebar(page).locator('[data-quiet="navInbox"]')
    await expect(inbox.locator(".qk-nav-count")).toHaveText("1")
    await expect(inbox).toHaveAttribute("aria-label", "1 session running")
    await inbox.hover()
    await expect(page.locator(".qk-tip")).toHaveText("1 session running")
    // The other rows say their names on hover.
    await sidebar(page).locator('[data-quiet="navMemory"]').hover()
    await expect(page.locator(".qk-tip")).toHaveText("Memory")
    // Inbox opens its screen, which lists the session at work; the row opens the session.
    await inbox.click()
    await expect(root(page)).toHaveAttribute("data-screen", "inbox")
    await expect(inbox).toHaveAttribute("aria-current", "page")
    await page.locator('[data-quiet="inboxWorking"] [data-qk-roving]').filter({ hasText: sessions[1]!.title }).click()
    await expectSessionTitle(page, sessions[1]!.title)

    await page.reload()
    await expectSessionTitle(page, sessions[1]!.title)
    await expect(sidebar(page)).toHaveAttribute("data-folded", "")

    await page.keyboard.press(process.platform === "darwin" ? "Meta+Backslash" : "Control+Backslash")
    await expect(sidebar(page)).not.toHaveAttribute("data-folded", "")
    await expect(slot(page)).toHaveAttribute("data-still", "")
    await expect(page.locator('[data-quiet="sessionList"]')).toBeVisible()
  })

  test("a window too narrow for the inspector folds the sidebar, and it opens again when there is room", async ({ page }) => {
    await SCREENS.find((item) => item.name === "inspector")!.go(page)
    await expect(sidebar(page)).not.toHaveAttribute("data-folded", "")

    await page.setViewportSize({ width: 1000, height: 800 })
    await expect(sidebar(page)).toHaveAttribute("data-folded", "")

    // Opened by hand in a narrow window, it lies over the page like a sheet: it takes focus and holds the page inert until
    // Escape, which hands focus back to the fold button. The choice is not kept.
    await fold(page)
    await expect(slot(page)).toHaveAttribute("data-over", "")
    await expect(sidebar(page)).not.toHaveAttribute("data-folded", "")
    await expect(sidebar(page).locator('[data-quiet="newSession"]')).toBeFocused()
    await expect(page.locator('[data-quiet="main"]')).toHaveAttribute("inert", "")
    await page.keyboard.press("Escape")
    await expect(slot(page)).not.toHaveAttribute("data-over", "")
    await expect(page.locator('[data-quiet="main"]')).not.toHaveAttribute("inert", "")
    await expect(sidebar(page).locator('[data-quiet="navFold"]')).toBeFocused()
    expect(await page.evaluate(() => localStorage.getItem("quiet.nav.folded"))).toBeNull()

    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(sidebar(page)).not.toHaveAttribute("data-folded", "")
  })
})

test.describe("the width fold keeps the person's choice", () => {
  test.beforeEach(async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" })
    await open(page)
  })

  const closeInspector = async (page: Page) => {
    await expect(async () => {
      if ((await root(page).getAttribute("data-screen")) === "focus") await page.locator('[data-quiet="inspectorToggle"]').click()
      await expect(root(page)).toHaveAttribute("data-screen", "session", { timeout: 2_000 })
    }).toPass({ timeout: 20_000 })
  }

  test("left open: the inspector in a narrow window folds it, and closing the inspector opens it again", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 800 })
    await SCREENS.find((item) => item.name === "inspector")!.go(page)
    await expect(sidebar(page)).toHaveAttribute("data-folded", "")

    await closeInspector(page)
    await expect(sidebar(page)).not.toHaveAttribute("data-folded", "")
    expect(await page.evaluate(() => localStorage.getItem("quiet.nav.folded"))).toBeNull()
  })

  test("folded by hand: it stays folded with the inspector and after it closes", async ({ page }) => {
    await openSession(page)
    await fold(page)
    await expect(sidebar(page)).toHaveAttribute("data-folded", "")

    await page.setViewportSize({ width: 1000, height: 800 })
    await SCREENS.find((item) => item.name === "inspector")!.go(page)
    await expect(sidebar(page)).toHaveAttribute("data-folded", "")
    await closeInspector(page)
    await expect(sidebar(page)).toHaveAttribute("data-folded", "")
    expect(await page.evaluate(() => localStorage.getItem("quiet.nav.folded"))).toBe("1")
  })
})

test.describe("the screens, for screenshots", () => {
  test.skip(!shots, "ONE_SHOTS names the folder for the screenshots")

  for (const theme of ["light", "dark"] as const)
    test(`every screen, ${theme}`, async ({ page }) => {
      test.setTimeout(300_000)
      await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
      await open(page)

      for (const screen of SCREENS) {
        await screen.go(page)
        await page.waitForTimeout(400)
        await shot(page, `${screen.name}.${theme}`)
      }

      // The same screens with the sidebar folded (the choice is kept, so one press folds it for all of them).
      await SCREENS[1]!.go(page)

      if (await page.locator('[data-quiet="navFold"]').count()) {
        await page.locator('[data-quiet="navFold"]').click()

        for (const screen of SCREENS.filter((item) => item.name !== "settings")) {
          await screen.go(page)
          await page.waitForTimeout(400)
          await shot(page, `${screen.name}.folded.${theme}`)
        }

        await page.locator('[data-quiet="navFold"]').click()
      }
    })
})
