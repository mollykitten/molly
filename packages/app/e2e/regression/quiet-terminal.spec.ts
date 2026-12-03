import { expect, test, type Page } from "@playwright/test"
import { terminalScreen, terminalText } from "../utils/terminal"
import { openSession } from "../utils/workspace"

// The terminal tab of the side panel in molly's Quiet shell: a real terminal of the session, several of them, search,
// the shell's colors in both themes, and output that reaches the chat only when the reader sends it.

test.use({ viewport: { width: 1440, height: 900 } })

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"])
})

const side = (page: Page) => page.getByRole("complementary", { name: "Review and files", exact: true })

async function openTerminal(page: Page) {
  const workspace = await openSession(page, {
    name: "QuietTerminal",
    persistentPty: {},
    seed: { panes: { ses_quietterminal: { review: true } } },
  })

  await side(page).getByRole("button", { name: "Add tab", exact: true }).click()

  return workspace
}

test("opens a terminal from the panel's plus menu and runs a command in it", async ({ page }) => {
  const { persistentPty } = await openTerminal(page)
  await page.getByRole("button", { name: /^Terminal/ }).click()

  await expect(side(page).getByRole("tab", { name: "Terminal 1", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect.poll(() => persistentPty.sockets.length).toBe(1)
  const id = persistentPty.created[0]!.id
  const screen = terminalScreen(page, id)
  await expect(screen.locator("textarea")).toBeFocused()

  await page.keyboard.type("echo hello")
  await page.keyboard.press("Enter")
  await expect.poll(() => persistentPty.sockets[0]!.input.join("")).toContain("echo hello\r")

  // The mock has no shell: the output is what the terminal service would stream back.
  persistentPty.output(id, "$ echo hello\r\nhello\r\n$ ")
  await expect.poll(() => terminalText(page, screen)).toContain("hello")
})

test("keeps several terminals, each with its own screen", async ({ page }) => {
  const { persistentPty } = await openTerminal(page)
  await page.getByRole("button", { name: /^Terminal/ }).click()
  await expect(side(page).getByRole("tab", { name: "Terminal 1", exact: true })).toBeVisible()

  await side(page).getByRole("button", { name: "Add tab", exact: true }).click()
  await page.getByRole("button", { name: /^Terminal/ }).click()
  await expect(side(page).getByRole("tab", { name: "Terminal 2", exact: true })).toHaveAttribute("aria-selected", "true")
  expect(persistentPty.created.map((info) => info.title)).toEqual(["Terminal 1", "Terminal 2"])

  const [first, second] = persistentPty.created.map((info) => info.id)
  persistentPty.output(first!, "first screen\r\n")
  persistentPty.output(second!, "second screen\r\n")
  await expect.poll(() => terminalText(page, terminalScreen(page, second!))).toContain("second screen")

  await side(page).getByRole("tab", { name: "Terminal 1", exact: true }).click()
  await expect.poll(() => terminalText(page, terminalScreen(page, first!))).toContain("first screen")
})

for (const scheme of ["dark", "light"] as const) {
  test(`draws on the shell's own surface in the ${scheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    const { persistentPty } = await openTerminal(page)
    await page.getByRole("button", { name: /^Terminal/ }).click()
    await expect.poll(() => persistentPty.sockets.length).toBe(1)

    const screen = terminalScreen(page, persistentPty.created[0]!.id)
    await expect(screen).toBeVisible()

    const colors = await screen.evaluate((element) => {
      const root = element.closest(".q-root")!
      const probe = document.createElement("div")
      probe.style.backgroundColor = getComputedStyle(root).getPropertyValue("--panel-2")
      document.body.append(probe)
      const panel = getComputedStyle(probe).backgroundColor
      probe.remove()

      return { terminal: getComputedStyle(element).backgroundColor, panel, theme: root.getAttribute("data-th") }
    })

    expect(colors.theme).toBe(scheme)
    expect(colors.terminal).toBe(colors.panel)
  })
}

test("searches the output: counts the hits, steps through them and closes on Escape", async ({ page }) => {
  const { persistentPty } = await openTerminal(page)
  await page.getByRole("button", { name: /^Terminal/ }).click()
  await expect.poll(() => persistentPty.sockets.length).toBe(1)
  const id = persistentPty.created[0]!.id
  const screen = terminalScreen(page, id)
  await expect(screen.locator("textarea")).toBeFocused()

  persistentPty.output(id, "alpha one\r\nbeta\r\nalpha two\r\n")
  await expect.poll(() => terminalText(page, screen)).toContain("alpha two")
  await screen.locator("textarea").focus()

  const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform))
  await page.keyboard.press(mac ? "Meta+F" : "Control+Shift+F")

  const find = page.locator('[data-component="terminal-find"]')
  await expect(find).toBeVisible()
  await expect(find.getByRole("textbox", { name: "Find in terminal" })).toBeFocused()

  await find.getByRole("textbox").fill("alpha")
  await expect(find.getByRole("status")).toHaveText("1 of 2")
  await page.keyboard.press("Enter")
  await expect(find.getByRole("status")).toHaveText("2 of 2")
  await page.keyboard.press("Shift+Enter")
  await expect(find.getByRole("status")).toHaveText("1 of 2")

  await find.getByRole("textbox").fill("nothing like this")
  await expect(find.getByRole("status")).toHaveText("No matches")

  await page.keyboard.press("Escape")
  await expect(find).toHaveCount(0)
  await expect(screen.locator("textarea")).toBeFocused()
})

test("sends output to the chat only when the reader asks, and then only into the composer", async ({ page }) => {
  const prompts: unknown[] = []

  const workspace = await openSession(page, {
    name: "QuietTerminal",
    persistentPty: {},
    onPrompt: (prompt) => prompts.push(prompt),
    seed: { panes: { ses_quietterminal: { review: true } } },
  })

  const { persistentPty } = workspace

  await side(page).getByRole("button", { name: "Add tab", exact: true }).click()
  await page.getByRole("button", { name: /^Terminal/ }).click()
  await expect.poll(() => persistentPty.sockets.length).toBe(1)
  const id = persistentPty.created[0]!.id
  const screen = terminalScreen(page, id)

  persistentPty.output(id, "the build failed at step three\r\n")
  await expect.poll(() => terminalText(page, screen)).toContain("build failed")

  // Output alone reaches nothing: no prompt was sent, and nothing sits in the composer.
  expect(prompts).toEqual([])

  const toolbar = page.locator('[data-component="terminal-quote"]')
  await expect(toolbar).toBeVisible()
  await toolbar.getByRole("button", { name: "Send selection to chat", exact: true }).click()

  // The quote waits in the composer as an attachment of its own.
  await expect(page.locator('[data-slot="attachment-card-title"]').filter({ hasText: "build failed" })).toHaveCount(1)
  // Still nothing is sent: the reader reads the quote, adds to it and sends it.
  expect(prompts).toEqual([])
})

test("closing a terminal's tab ends it on the server", async ({ page }) => {
  const { persistentPty } = await openTerminal(page)
  await page.getByRole("button", { name: /^Terminal/ }).click()
  await expect.poll(() => persistentPty.sockets.length).toBe(1)
  const id = persistentPty.created[0]!.id
  const tab = side(page).getByRole("tab", { name: "Terminal 1", exact: true })
  await expect(tab).toBeVisible()

  await tab.hover()
  await side(page).locator(`div[data-value$="${id}"]`).getByRole("button", { name: "Close tab", exact: true }).click()

  await expect.poll(() => persistentPty.removed).toContain(id)
  await expect(tab).toHaveCount(0)
})
