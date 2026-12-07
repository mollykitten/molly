import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { provider, sessionHref } from "../utils/app"
import { fakeSidebar } from "../utils/sidebar"
import { expectSessionTitle } from "../utils/waits"
import { mockWorkspace } from "../utils/workspace"

// One sidebar in molly's Quiet shell: the same navigation on every screen (Home, a session, a session with its inspector
// open, Memory, Automations, the board), folded into a strip by hand or when the window is too narrow, and the hand's
// choice remembered. With ONE_SHOTS set the walk writes a screenshot of every screen, both themes, to that folder.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const NAME = "OneSidebar"

const model = { id: "quiet-model", name: "Quiet Model" }

const ROOT = `C:/OpenCode/${NAME}`

const PROJECTS = ["molly", "sota-client"]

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
      await page.locator('[data-quiet="segment"]').getByText("Kanban").click()
      await expect(root(page)).toHaveAttribute("data-screen", "board")
    },
  },
  {
    name: "settings",
    go: async (page) => {
      await page.goto("/")
      await page.locator('[data-quiet="navSettings"], [data-quiet="railSettings"]').first().click()
      await expect(root(page)).toHaveAttribute("data-screen", "settings")
    },
  },
]

const sidebar = (page: Page) => page.locator('[data-quiet="sidebar"]')

const slot = (page: Page) => page.locator(".qk-nav-slot")

/** The rows of the sidebar every screen shows, by their e2e keys. */
const ROWS = ["newSession", "navInbox", "navAutomations", "navMemory", "navFold", "navSettings"]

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

  test("every screen but Settings shows the same sidebar, the inspector included", async ({ page }) => {
    for (const screen of SCREENS.filter((item) => item.name !== "settings")) {
      await screen.go(page)
      await expect(sidebar(page), screen.name).toBeVisible()
      expect(await rowsOf(page), screen.name).toEqual(ROWS)
      await expect(page.locator('[data-quiet="rail"]'), screen.name).toHaveCount(0)
      await expect(sidebar(page), screen.name).not.toHaveAttribute("data-folded", "")
    }

    // The session list stays when the inspector opens: the sidebar is not swapped for another.
    await SCREENS.find((item) => item.name === "inspector")!.go(page)
    await expect(page.locator('[data-quiet="sessionList"]')).toBeVisible()
    await expect(sidebar(page).getByText(sessions[2]!.title)).toBeVisible()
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
    // The strip lists the sessions that need the person or are working, as dots.
    await expect(sidebar(page).locator('[data-quiet="stripSession"]').first()).toBeVisible()
    // Its rows say their names on hover.
    await sidebar(page).locator('[data-quiet="navInbox"]').hover()
    await expect(page.locator(".qk-tip")).toHaveText("Inbox")

    await page.reload()
    await expectSessionTitle(page, sessions[0]!.title)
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

    // Opened by hand in a narrow window, it lies over the page until Escape, and the choice is not kept.
    await fold(page)
    await expect(slot(page)).toHaveAttribute("data-over", "")
    await expect(sidebar(page)).not.toHaveAttribute("data-folded", "")
    await page.keyboard.press("Escape")
    await expect(slot(page)).not.toHaveAttribute("data-over", "")
    expect(await page.evaluate(() => localStorage.getItem("quiet.nav.folded"))).toBeNull()

    await page.setViewportSize({ width: 1440, height: 900 })
    await expect(sidebar(page)).not.toHaveAttribute("data-folded", "")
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
