import { expect, test, type Page } from "@playwright/test"
import type { OpenCodeEvent } from "@opencode/client/promise"
import {
  expectPath,
  sessionHref,
} from "../utils/app"
import { openFileLauncher, reviewTabs } from "../utils/side-panel"
import { fileNode, mockWorkspace, openSession } from "../utils/workspace"
import { expectSessionTitle } from "../utils/waits"

const a = { id: "ses_tab_a", title: "Tab A session" }

const b = { id: "ses_tab_b", title: "Tab B session" }

test.use({ serviceWorkers: "block" })

test("⌘⇧S toggles archive on the open session, and Unarchive session has its own command", async ({ page }) => {
  const archived = { ...a, time: { created: Date.now(), archived: Date.now() } }

  const workspace = await mockWorkspace(page, {
    name: "UnarchiveShortcut",
    sessions: [archived, b],
    seed: { tabs: [a.id, b.id] },
  })

  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)

  const update = () =>
    page.waitForRequest(
      (request) => request.method() === "PATCH" && new URL(request.url()).pathname === `/api/session/${a.id}`,
    )

  // The mock doesn't announce updates, so send the server's event once the request lands.
  const unarchived = () =>
    workspace.push([
      {
        id: "evt_unarchived",
        type: "session.unarchived",
        created: Date.now(),
        location: { directory: workspace.directory },
        durable: { aggregateID: a.id, seq: 1, version: 1 },
        data: { sessionID: a.id },
      } satisfies Extract<OpenCodeEvent, { type: "session.unarchived" }>,
    ])

  const prompt = page.getByRole("textbox", { name: "Prompt", exact: true })

  // ⌘⇧S on an archived session unarchives it and keeps it open.
  const shortcut = update()
  await prompt.click()
  await page.keyboard.press("ControlOrMeta+Shift+s")
  expect((await shortcut).postDataJSON()).toMatchObject({ archived: false })
  await expectPath(page, sessionHref(a.id))
  unarchived()

  // Unarchived now, so the same shortcut archives it, and Unarchive session is no longer offered.
  await prompt.click()
  await page.keyboard.press("ControlOrMeta+Shift+p")
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("combobox").fill("archive session")
  await expect(dialog.getByRole("option", { name: /^Archive session/ })).toBeVisible()
  await expect(dialog.getByRole("option", { name: /^Unarchive session/ })).toHaveCount(0)
  await page.keyboard.press("Escape")

  const archive = update()
  await prompt.click()
  await page.keyboard.press("ControlOrMeta+Shift+s")
  expect((await archive).postDataJSON()).toMatchObject({ archived: true })
  await expectPath(page, sessionHref(b.id))

  // From the palette on an archived session.
  await page.goto(sessionHref(a.id))
  await expectSessionTitle(page, a.title)
  await prompt.click()
  await page.keyboard.press("ControlOrMeta+Shift+p")
  await dialog.getByRole("combobox").fill("unarchive session")
  const command = update()
  await dialog.getByRole("option", { name: /^Unarchive session/ }).click()
  expect((await command).postDataJSON()).toMatchObject({ archived: false })
  await expectPath(page, sessionHref(a.id))
})

test("⌘W past the side panel's last tab keeps the session tab", async ({ page }) => {
  await page.clock.install()
  const sessions = await emptySidePanel(page, () => holdClock(page))
  await page.keyboard.press("ControlOrMeta+w")
  await page.clock.resume()

  // From the composer ⌘W closes the session tab, so only a swallowed press above leaves Beta to land on.
  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+w")
  await expectPath(page, sessionHref(sessions.beta.id))
  await expect(sessions.alphaTab).toHaveCount(0)
})

test("⌘W past the side panel's last tab closes the session tab once ⌘W has rested", async ({ page }) => {
  await page.clock.install()
  const sessions = await emptySidePanel(page, () => holdClock(page))

  // Each ⌘W within the rest is swallowed and restarts it, so the third lands 800ms after the panel closed.
  await page.keyboard.press("ControlOrMeta+w")
  await page.clock.runFor(400)
  await page.keyboard.press("ControlOrMeta+w")
  await page.clock.runFor(400)
  await page.keyboard.press("ControlOrMeta+w")
  await expect(sessions.alphaTab).toHaveCount(1)

  await page.clock.runFor(600)
  await page.clock.resume()
  await page.keyboard.press("ControlOrMeta+w")
  await expectPath(page, sessionHref(sessions.beta.id))
  await expect(sessions.alphaTab).toHaveCount(0)
})

test("⌘⇧T brings back a side tab and opens the side panel it closed with", async ({ page }) => {
  await emptySidePanel(page)
  const panel = page.locator("#review-panel")

  await page.getByRole("textbox", { name: "Prompt", exact: true }).click()
  await page.keyboard.press("ControlOrMeta+Shift+t")
  await expect(panel).toHaveAttribute("aria-hidden", "false")
  await expect(panel.getByRole("tab", { selected: true })).toHaveCount(1)
})

test("⌘W past the side panel's last tab keeps the session tab when focus leaves the panel just after", async ({
  page,
}) => {
  // Stands in for a panel that hands focus back after its close rather than during it.
  await page.addInitScript(() => {
    const observer = new MutationObserver((records) => {
      const hidden = records.some(
        (record) =>
          record.target instanceof Element &&
          record.target.id === "review-panel" &&
          record.target.getAttribute("aria-hidden") === "true",
      )

      if (!hidden) return
      observer.disconnect()
      document.querySelector<HTMLElement>('[data-component="composer-editor"]')?.focus()
    })

    observer.observe(document, { subtree: true, attributes: true, attributeFilter: ["aria-hidden"] })
  })

  await page.clock.install()
  const sessions = await emptySidePanel(page, () => holdClock(page))
  const composer = page.getByRole("textbox", { name: "Prompt", exact: true })
  await expect(composer).toBeFocused()
  await page.keyboard.press("ControlOrMeta+w")
  await page.clock.resume()

  // Only a swallowed press above leaves Beta for this one to land on.
  await composer.click()
  await page.keyboard.press("ControlOrMeta+w")
  await expectPath(page, sessionHref(sessions.beta.id))
  await expect(sessions.alphaTab).toHaveCount(0)
})

test("⌘W closes the session tab again once the window loses focus after the side panel empties", async ({ page }) => {
  const sessions = await emptySidePanel(page)
  // ⌘Tab away and back sends no click or key the page sees.
  await page.evaluate(() => window.dispatchEvent(new Event("blur")))
  await page.keyboard.press("ControlOrMeta+w")
  await expectPath(page, sessionHref(sessions.beta.id))
  await expect(sessions.alphaTab).toHaveCount(0)
})

// Stops the clock `page.clock.install()` set up, so the ⌘W guard's rest after the panel empties only moves when the
// test moves it, however slow the runner.
const holdClock = (page: Page) => page.evaluate(() => Date.now()).then((now) => page.clock.pauseAt(now + 1_000))

// Closes Alpha's side tabs with ⌘W until the side panel empties and collapses, as an overshooting hand would.
async function emptySidePanel(page: Page, beforeLastClose?: () => Promise<void>) {
  await page.setViewportSize({ width: 1440, height: 900 })
  const directory = "C:/OpenCode/SideCloseOvershoot"
  const alpha = { id: "ses_side_close_alpha", title: "Side close alpha" }
  const beta = { id: "ses_side_close_beta", title: "Side close beta" }
  await openSession(page, {
    name: "SideCloseOvershoot",
    sessions: [alpha, beta],
    fileList: (path) => (path ? [] : ["README.md"].map((file) => fileNode(directory, file))),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      panes: { [alpha.id]: { review: true }, [beta.id]: { review: true } },
      storage: reviewTabs(directory, alpha.id),
    },
  })

  const panel = page.locator("#review-panel")
  const reviewTab = panel.getByRole("tab", { name: "Changes", exact: true })
  const fileTab = panel.getByRole("tab", { name: "README.md", exact: true })

  await openFileLauncher(panel)
  await panel.getByRole("treeitem", { name: "README.md", exact: true }).click()
  await expect(fileTab).toHaveAttribute("aria-selected", "true")
  await panel.getByText("contents:README.md", { exact: true }).click()
  await page.keyboard.press("ControlOrMeta+w")
  await expect(fileTab).toHaveCount(0)
  await expect(reviewTab).toHaveAttribute("aria-selected", "true")
  await beforeLastClose?.()
  await page.keyboard.press("ControlOrMeta+w")
  await expect(panel).toHaveAttribute("aria-hidden", "true")

  return { beta, alphaTab: page.locator(`[data-titlebar-tab-slot]:has(a[href="${sessionHref(alpha.id)}"])`) }
}
