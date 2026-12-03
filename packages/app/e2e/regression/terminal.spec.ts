import { expect, test, type Page } from "@playwright/test"
import { holdRoute } from "../utils/app"
import { terminalScreen } from "../utils/terminal"
import { openSession } from "../utils/workspace"

test.use({ viewport: { width: 1440, height: 900 } })

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
})

test("a click into the composer while a new terminal is created keeps the focus there", async ({ page }) => {
  const { persistentPty, editor } = await openSession(page, { name: "Terminals", persistentPty: {} })

  const create = await holdRoute(page, /\/api\/experimental\/session\/ses_terminals\/terminal(\?|$)/, {
    method: "POST",
  })

  await editor.click()
  await page.keyboard.press("Control+Alt+T")
  await create.arrived
  await editor.click()
  create.release()

  await expect(side(page).getByRole("tab", { name: "Terminal 1", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await expect.poll(() => persistentPty.sockets.length).toBe(1)
  await expect(editor).toBeFocused()
})

// Both presses used to send a create, so two tabs both titled "Terminal 1" opened.
test("pressing New terminal again while one is created creates one terminal", async ({ page }) => {
  const { persistentPty, editor } = await openSession(page, { name: "Terminals", persistentPty: {} })

  const create = await holdRoute(page, /\/api\/experimental\/session\/ses_terminals\/terminal(\?|$)/, {
    method: "POST",
  })

  await editor.click()
  await page.keyboard.press("Control+Alt+T")
  await create.arrived
  await page.keyboard.press("Control+Alt+T")
  create.release()

  await expect(side(page).getByRole("tab", { name: "Terminal 1", exact: true })).toHaveAttribute(
    "aria-selected",
    "true",
  )
  await expect(terminalScreen(page, persistentPty.created[0]!.id).locator("textarea")).toBeFocused()
  expect(create.requests).toHaveLength(1)
  expect(persistentPty.created.map((info) => info.title)).toEqual(["Terminal 1"])
})

function side(page: Page) {
  return page.getByRole("complementary", { name: "Review and files", exact: true })
}
