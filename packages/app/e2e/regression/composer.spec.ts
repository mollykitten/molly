import { expect, test, type Locator, type Page } from "@playwright/test"
import { NO_PROVIDER, T0, expectPath, holdRoute, pageMessagesFrom, provider, sessionHref } from "../utils/app"
import { mockWorkspace, openDraft, openSession } from "../utils/workspace"
import { mockPluginsActivating, type MockServerConfig } from "../utils/mock-server"

test.use({ permissions: ["clipboard-read", "clipboard-write"] })

test("the composer shows its caret, never a focus ring, however focus arrives", async ({ page }) => {
  const view = await openSession(page, { name: "ComposerKeyboardFocus" })

  const frame = page.locator('[data-component="composer"]').filter({ has: view.editor })

  await expect(view.editor).toBeFocused()
  await expect(frame).toHaveCSS("outline-style", "none")

  await page.keyboard.press("Shift+Tab")
  await expect(view.editor).not.toBeFocused()
  await page.keyboard.press("Tab")
  await expect(view.editor).toBeFocused()
  await expect(frame).toHaveCSS("outline-style", "none")
  await expect(view.editor).toHaveCSS("outline-style", "none")

  const modifier = await page.evaluate(() => (/Mac/i.test(navigator.platform) ? "Meta" : "Control"))

  const dialog = page.getByRole("dialog")

  await page.keyboard.press(`${modifier}+Shift+p`)
  await expect(dialog.getByRole("combobox")).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(view.editor).toBeFocused()
  await expect(frame).toHaveCSS("outline-style", "none")

  await view.editor.click()
  await expect(view.editor).toBeFocused()
  await expect(frame).toHaveCSS("outline-style", "none")
  await page.keyboard.type("Still quiet")
  await expect(frame).toHaveCSS("outline-style", "none")
  await page.keyboard.press(`${modifier}+Shift+p`)
  await expect(dialog.getByRole("combobox")).toBeFocused()
  await page.mouse.click(20, 200)
  await expect(dialog).toBeHidden()
  await expect(view.editor).toBeFocused()
  await expect(frame).toHaveCSS("outline-style", "none")
})

test("closing the @ menu aborts its session search", async ({ page }) => {
  const view = await openSession(page, {
    name: "SessionMentionAbort",
    findFiles: () => [],
    sessions: [{ id: "ses_mention_abort_source", title: "Review the plan" }],
    seed: { tabs: ["ses_mention_abort_source"] },
  })

  const suggestions = page.locator('[data-component="composer-suggestions"]')
  const search = await holdRoute(page, /\/api\/session\?.*search=auth(&|$)/)

  try {
    await view.editor.pressSequentially("@auth")
    const request = await search.arrived

    const failed = page.waitForEvent("requestfailed", {
      predicate: (candidate) => candidate === request,
      timeout: 10_000,
    })

    await view.editor.press("Escape")
    await expect(suggestions).toBeHidden()
    expect((await failed).failure()?.errorText).toBe("net::ERR_ABORTED")
  } finally {
    search.release()
  }
})

test("ChatGPT's usage limit opens the ChatGPT usage dialog", async ({ page }) => {
  await page.clock.setFixedTime(T0)
  const sessionID = "ses_chatgpt_limit"
  const model = { id: "gpt-5.5", providerID: "openai" }

  const view = await openSession(page, {
    name: "ChatGPTLimit",
    sessions: [{ id: sessionID, agent: "build", model }],
    onFileWrite: () => undefined,
    pageMessages: () => ({
      items: [
        { id: "msg_chatgpt_user", type: "user", text: "Refactor the parser", time: { created: T0 } },
        {
          id: "msg_chatgpt_assistant",
          type: "assistant",
          agent: "build",
          model,
          content: [],
          time: { created: T0 + 1 },
        },
      ],
    }),
  })

  await expect(page.getByText("Refactor the parser", { exact: true })).toBeVisible()

  await view.push([
    {
      id: "evt_chatgpt_limit_1",
      created: T0 + 2,
      type: "session.step.failed",
      location: { directory: view.directory },
      durable: { aggregateID: sessionID, seq: 1, version: 1 },
      data: {
        sessionID,
        assistantMessageID: "msg_chatgpt_assistant",
        error: {
          type: "provider.chatgpt-limit",
          message: "ChatGPT usage limit reached. Check ChatGPT Settings → Usage for details.",
          status: 429,
        },
      },
    },
  ])

  await expect(page.getByRole("dialog", { name: "ChatGPT usage limit reached" })).toBeVisible()
})

test("a catalog refresh cannot replace an existing session's model", async ({ page }) => {
  const alpha = { id: "alpha", name: "Alpha", variants: { high: {} } }
  const beta = { id: "beta", name: "Beta" }
  const catalog = { current: provider(alpha, beta) }
  const switches: unknown[] = []
  const prompts: unknown[] = []
  const sessionID = "ses_catalog_selection"
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === `/api/session/${sessionID}/model`)
      switches.push(request.postDataJSON())
  })

  const view = await openSession(page, {
    name: "CatalogSelection",
    sessions: [{ id: sessionID, agent: "build", model: { id: "alpha", providerID: "opencode", variant: "high" } }],
    provider: () => catalog.current,
    onPrompt: (input) => void prompts.push(input.body),
    seed: { storage: { "opencode.global.dat:model": { recent: [{ providerID: "opencode", modelID: "beta" }] } } },
  })

  const control = page.locator('[data-action="composer-model"]')
  await expect(control).toHaveText("AlphaFree")
  await view.editor.fill("Keep my selected model")

  catalog.current = provider(beta)
  await view.push([
    {
      id: "evt_catalog_missing",
      created: T0 + 1,
      type: "model.updated",
      location: { directory: view.directory },
      data: {},
    },
  ])
  await expect(control).toHaveText("alpha (unavailable)")
  await view.editor.press("Enter")
  await expect(page.getByText("Select an agent and model", { exact: true })).toBeVisible()
  await expect(view.editor).toHaveText("Keep my selected model")
  expect(switches).toEqual([])
  expect(prompts).toEqual([])

  catalog.current = provider(alpha, beta)
  await view.push([
    {
      id: "evt_catalog_restored",
      created: T0 + 2,
      type: "model.updated",
      location: { directory: view.directory },
      data: {},
    },
  ])
  await expect(control).toHaveText("AlphaFree")
  await expect(page.getByRole("button", { name: "Choose model variant", exact: true })).toHaveText("high")
  await view.editor.press("Enter")
  await expect.poll(() => prompts.length).toBe(1)
  // The session already runs Alpha high, so the send has no switch to make.
  expect(switches).toEqual([])

  catalog.current = provider(beta)
  await view.push([
    {
      id: "evt_catalog_removed",
      created: T0 + 3,
      type: "model.updated",
      location: { directory: view.directory },
      data: {},
    },
  ])
  await expect(control).toHaveText("alpha (unavailable)")
  await control.click()
  await page
    .getByRole("dialog", { name: "Select model" })
    .getByRole("button", { name: "Beta Free", exact: true })
    .click()
  await expect(control).toHaveText("BetaFree")
  await view.editor.fill("Use the replacement I chose")
  await view.editor.press("Enter")
  await expect.poll(() => prompts.length).toBe(2)
  expect(switches).toEqual([{ model: { id: "beta", providerID: "opencode" } }])
})

test("an existing session's model never shows a fallback while its agent loads", async ({ page }) => {
  const sessionID = "ses_agent_pending"
  await mockWorkspace(page, {
    name: "AgentPending",
    sessions: [{ id: sessionID, agent: "build", model: { id: "alpha", providerID: "opencode" } }],
    provider: provider({ id: "alpha", name: "Alpha" }, { id: "beta", name: "Beta" }),
    seed: { storage: { "opencode.global.dat:model": { recent: [{ providerID: "opencode", modelID: "beta" }] } } },
  })
  const agents = Promise.withResolvers<void>()
  await page.route(/\/api\/agent(\?|$)/, async (route) => {
    await agents.promise
    await route.fallback()
  })

  // Every chip text painted from the first frame, so a fallback shown for even one frame fails the test.
  await page.addInitScript(() => {
    const seen = new Set<string>()
    window.__chipTexts = seen

    const tick = () => {
      const text = document.querySelector('[data-action="composer-model"]')?.textContent

      if (text) seen.add(text)
      requestAnimationFrame(tick)
    }

    requestAnimationFrame(tick)
  })

  const catalog = ["/api/model", "/api/provider", "/api/config"].map((path) =>
    page.waitForResponse((response) => new URL(response.url()).pathname === path),
  )

  const agentRequested = page.waitForRequest((request) => new URL(request.url()).pathname === "/api/agent")
  await page.goto(sessionHref(sessionID))
  await Promise.all(catalog)
  await expect(page.locator('[data-component="composer-editor"]')).toBeEditable()

  const control = page.locator('[data-action="composer-model"]')
  // The recent model must not stand in for the session's model while its agent is unresolved. The chip may stay
  // hidden or name the session's own model, which the loaded selection then keeps.
  await agentRequested
  const agentLoaded = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/agent")
  agents.resolve()
  await agentLoaded
  await expect(control).toHaveText("AlphaFree")
  expect(await page.evaluate(() => [...(window.__chipTexts ?? [])])).toEqual(["AlphaFree"])
})

test("a send pressed while the Location's plugins activate waits, Esc cancels it, and it sends once catalogs load", async ({
  page,
}) => {
  const sessionID = "ses_plugins_booting"
  const prompts: Parameters<NonNullable<MockServerConfig["onPrompt"]>>[0]["body"][] = []
  await mockWorkspace(page, {
    name: "PluginsBooting",
    sessions: [{ id: sessionID, agent: "build", model: { id: "alpha", providerID: "opencode" } }],
    provider: provider({ id: "alpha", name: "Alpha" }),
    onPrompt: (input) => void prompts.push(input.body),
  })
  // The server answers the catalogs once plugins activate, and the model list gives up first with a 503.
  await mockPluginsActivating(page)
  const held = await holdRoute(page, /\/api\/(agent|provider|model)(\?|$)/)
  const toast = page.getByText("Select an agent and model")
  const submit = page.locator('[data-action="composer-submit"]')

  try {
    await page.goto(sessionHref(sessionID))
    const editor = page.locator('[data-component="composer-editor"]')
    await expect(editor).toBeEditable()
    await held.arrived
    await editor.fill("ship it")
    await editor.press("Enter")
    await expect(submit).toHaveAttribute("aria-busy", "true")
    // Esc cancels the held send and keeps the prompt for the next press.
    await editor.press("Escape")
    await expect(submit).not.toHaveAttribute("aria-busy", "true")
    await expect(editor).toHaveText("ship it")
    await editor.press("Enter")
    await expect(submit).toHaveAttribute("aria-busy", "true")
    await expect(toast).toHaveCount(0)
    expect(prompts).toEqual([])

    held.release()
    await expect.poll(() => prompts.length).toBe(1)
    expect(prompts[0]).toMatchObject({ text: "ship it" })
    await expect(editor).toHaveText("")
    await expect(submit).not.toHaveAttribute("aria-busy", "true")
    await expect(toast).toHaveCount(0)
  } finally {
    held.release()
  }
})

declare global {
  interface Window {
    __chipTexts?: Set<string>
  }
}

test("a managed composer label follows direct connections, not picker filtering or model identity", async ({
  page,
}) => {
  const sessionID = "ses_managed_provider"
  const connected = { direct: false }
  const switches: unknown[] = []
  const prompts: Parameters<NonNullable<MockServerConfig["onPrompt"]>>[0]["body"][] = []
  page.on("request", (request) => {
    if (request.method() === "POST" && new URL(request.url()).pathname === `/api/session/${sessionID}/model`)
      switches.push(request.postDataJSON())
  })

  const view = await openSession(page, {
    name: "ManagedProvider",
    sessions: [{ id: sessionID, agent: "build", model: { id: "gpt", providerID: "console-openai" } }],
    provider: () => ({
      all: [
        {
          id: "opencode",
          integrationID: "opencode",
          name: "Anomaly / OpenCode",
          models: {},
        },
        {
          id: "console-openai",
          canonical: "openai",
          integrationID: "opencode",
          name: "Anomaly / OpenAI",
          models: { gpt: { id: "gpt", name: "GPT" } },
        },
        ...(connected.direct
          ? [
              {
                id: "openai",
                name: "OpenAI",
                models: { "direct-model": { id: "direct-model", name: "Direct Model" } },
              },
            ]
          : []),
      ],
      connected: ["opencode", "console-openai", ...(connected.direct ? ["openai"] : [])],
      default: {},
    }),
    onPrompt: (input) => void prompts.push(input.body),
    seed: {
      storage: {
        "opencode.global.dat:model": {
          user: [
            { providerID: "console-openai", modelID: "gpt", visibility: "show" },
            { providerID: "openai", modelID: "direct-model", visibility: "show" },
          ],
        },
      },
    },
  })

  const control = page.locator('[data-action="composer-model"]')
  const picker = page.getByRole("dialog", { name: "Select model", exact: true })
  const selected = picker.locator('[data-option-key="console-openai:gpt"]')
  await expect(control).toHaveText("OpenAI / GPT")

  connected.direct = true
  await view.push([
    {
      id: "evt_direct_connected",
      created: T0 + 1,
      type: "provider.updated",
      location: { directory: view.directory },
      data: {},
    },
    {
      id: "evt_direct_models_connected",
      created: T0 + 2,
      type: "model.updated",
      location: { directory: view.directory },
      data: {},
    },
  ])
  await expect(control).toHaveText("OpenCode / OpenAI / GPT")
  await expect(control).toHaveAccessibleName("OpenCode / OpenAI / GPT")
  await control.click()
  const search = picker.getByRole("combobox", { name: "Search models", exact: true })
  await expect(picker.locator('[data-option-key="openai:direct-model"]')).toBeVisible()
  await search.fill("GPT")
  await expect(picker.locator('[data-option-key="openai:direct-model"]')).toHaveCount(0)
  await expect(selected).toHaveAttribute("aria-current", "true")
  await expect(control).toHaveText("OpenCode / OpenAI / GPT")
  await search.press("Escape")
  await expect(picker).toBeHidden()

  connected.direct = false
  await view.push([
    {
      id: "evt_direct_disconnected",
      created: T0 + 3,
      type: "provider.updated",
      location: { directory: view.directory },
      data: {},
    },
    {
      id: "evt_direct_models_disconnected",
      created: T0 + 4,
      type: "model.updated",
      location: { directory: view.directory },
      data: {},
    },
  ])
  await expect(control).toHaveText("OpenAI / GPT")

  await view.editor.fill("Keep the managed provider selected")
  await view.editor.press("Enter")
  await expect.poll(() => prompts.length).toBe(1)
  expect(prompts[0]).toMatchObject({ text: "Keep the managed provider selected" })
  expect(switches).toEqual([])
})

async function draft(page: Page) {
  const { editor } = await openDraft(page, { name: "ComposerDraft", provider: NO_PROVIDER })
  await editor.click()

  return editor
}

async function expectCaretVisible(input: Locator) {
  await expect
    .poll(() =>
      input.evaluate((element) => {
        const selection = window.getSelection()

        if (!selection?.isCollapsed || !selection.rangeCount || !element.contains(selection.anchorNode)) return false
        const caret = selection.getRangeAt(0).getBoundingClientRect()
        const viewport = (element.closest("[data-scrollable]") ?? element).getBoundingClientRect()

        return caret.height > 0 && caret.top >= viewport.top - 1 && caret.bottom <= viewport.bottom + 1
      }),
    )
    .toBe(true)
}

test("keeps a 25000-line crash report editable in a new session", async ({ page }) => {
  const input = await draft(page)
  const text = "Thread 0 Crashed:\n" + "0   Example  0x0000000100000000 frame + 32\n".repeat(25000) + "End of report"
  await page.evaluate((text) => navigator.clipboard.writeText(text), text)

  const events = await input.evaluateHandle((element) => {
    const events = { count: 0 }
    element.addEventListener("input", () => events.count++)

    return events
  })

  await page.keyboard.press("ControlOrMeta+V")
  await expect.poll(async () => (await input.innerText()) === text).toBe(true)
  expect(await events.evaluate((events) => events.count)).toBe(1)
  await expect(input).toBeFocused()
  await expectCaretVisible(input)
  await page.keyboard.type("!")
  await expect.poll(async () => (await input.innerText()) === text + "!").toBe(true)
  await expectCaretVisible(input)
  await page.keyboard.press("ControlOrMeta+Home")
  await page.keyboard.press("ControlOrMeta+End")
  await expectCaretVisible(input)
})

test("keeps a line added at the end of a scrolling prompt clear of the bottom fade", async ({ page }) => {
  const { editor } = await openSession(page, { name: "ComposerFade" })
  await editor.click()

  for (const line of Array.from({ length: 12 }, (_, index) => `Line ${index + 1}`)) {
    await page.keyboard.type(line)
    await page.keyboard.press("Shift+Enter")
  }

  await page.keyboard.type("Last line")
  await expect.poll(() => editor.innerText()).toMatch(/Line 12\nLast line$/)

  // The mask fades the viewport's bottom --composer-fade-bottom pixels; the last line must end above them.
  await expect
    .poll(() =>
      editor.evaluate((element) => {
        const viewport = element.closest('[data-component="composer-scroll"]')!
        const range = document.createRange()
        range.selectNodeContents(element)

        const line = Array.from(range.getClientRects()).reduce((last, rect) =>
          rect.bottom > last.bottom ? rect : last,
        )

        const fade = parseFloat(getComputedStyle(viewport).getPropertyValue("--composer-fade-bottom"))

        return Math.max(0, Math.round(line.bottom - (viewport.getBoundingClientRect().bottom - fade)))
      }),
    )
    .toBe(0)
})

test("a key-up never moves the caret back after later navigation", async ({ page }) => {
  const input = await draft(page)
  await input.pressSequentially("first line")
  await expect(input).toHaveText("first line")

  // Navigation can land before the next frame; the cursor a key-up recorded must not overwrite it there.
  const offset = await input.evaluate(async (element) => {
    const text = document.createTreeWalker(element, NodeFilter.SHOW_TEXT).nextNode()!
    const selection = window.getSelection()!
    selection.collapse(text, 0)
    element.dispatchEvent(new KeyboardEvent("keyup", { key: "Home", bubbles: true }))
    selection.collapse(text, text.textContent!.length)
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

    return selection.anchorOffset
  })

  expect(offset).toBe("first line".length)
})

test("pastes plain text without markup and keeps native undo", async ({ page }) => {
  const input = await draft(page)

  for (const text of [
    "single line <b> &amp;",
    "first\nsecond",
    "\n\n  indented\ttext  \n\nlast\n\n",
    'literal <b>bold</b> &amp; & < > "quotes"\n<script>not code</script>\n<img src="example">',
    "first\r\nsecond\rthird",
  ]) {
    await page.evaluate((text) => navigator.clipboard.writeText(text), text)
    await page.keyboard.press("ControlOrMeta+V")
    const expected = text.replace(/\r\n?/g, "\n")
    await expect.poll(() => input.innerText()).toBe(expected)
    await expect(input.locator("b, script, img")).toHaveCount(0)
    await page.keyboard.press("ControlOrMeta+Z")
    await expect(input).toBeEmpty()
    await page.keyboard.press("ControlOrMeta+Shift+Z")
    await expect.poll(() => input.innerText()).toBe(expected)
    await page.keyboard.press("ControlOrMeta+Z")
    await expect(input).toBeEmpty()
  }
})

test("replaces only the selected text and leaves the caret after the paste", async ({ page }) => {
  const input = await draft(page)
  await page.evaluate(() => navigator.clipboard.writeText("one\ntwo"))
  await page.keyboard.type("before replace after")
  await expect(input).toHaveText("before replace after")
  await page.evaluate(() => document.fonts.ready)

  const word = await input.evaluate((element) => {
    const range = document.createRange()
    range.setStart(element.firstChild!, 7)
    range.setEnd(element.firstChild!, 14)
    const rect = range.getBoundingClientRect()

    return { x: rect.x, y: rect.y + rect.height / 2, width: rect.width }
  })

  await page.mouse.move(word.x, word.y)
  await page.mouse.down()
  await page.mouse.move(word.x + word.width, word.y, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("replace")
  await page.keyboard.press("ControlOrMeta+V")
  await expect.poll(() => input.innerText()).toBe("before one\ntwo after")
  await page.keyboard.press("ControlOrMeta+Z")
  await expect(input).toHaveText("before replace after")
  await page.keyboard.press("ControlOrMeta+Shift+Z")
  await expect.poll(() => input.innerText()).toBe("before one\ntwo after")
  await page.keyboard.type("!")
  await expect.poll(() => input.innerText()).toBe("before one\ntwo! after")
})

test("an attachment pasted mid-sentence leaves the text and the caret where they were", async ({ page }) => {
  const { editor } = await openDraft(page, {
    name: "ComposerDraft",
    provider: NO_PROVIDER,
    onFileWrite: () => undefined,
  })

  await editor.click()
  await page.keyboard.type("Hello world")
  await editor.press("Home")

  for (let count = 0; count < "Hello".length; count++) await editor.press("ArrowRight")

  const text = await editor.evaluateHandle((element) => element.firstChild)

  await editor.evaluate((element) => {
    const data = new DataTransfer()
    data.items.add(new File(["Attachment fixture"], "notes.txt", { type: "text/plain" }))
    element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect(page.locator('[data-component="composer-attachments"]')).toContainText("notes.txt")
  // A rewrite of the editor would replace this node, even when it put the caret back in the same place.
  expect(await editor.evaluate((element, node) => element.firstChild === node, text)).toBe(true)
  await page.keyboard.type(",")
  await expect(editor).toHaveText("Hello, world")
})

test("keeps a narrow session composer contained when invoking a built-in", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  const { editor } = await openSession(page, { name: "ComposerCommand", provider: NO_PROVIDER })
  const composer = page.locator('[data-component="composer"]')
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  await editor.fill("keep me")
  await composer.getByRole("button", { name: "Add images and files" }).click()
  await page.getByRole("menuitem", { name: "Commands" }).click()
  await page.locator('[data-suggestion-id="model.choose"]').click()

  const dialog = page.getByRole("dialog", { name: "Select model", exact: true })
  const search = dialog.getByRole("combobox", { name: "Search models", exact: true })
  await expect(search).toBeFocused()
  await expect(editor).toHaveText("keep me")
  await page.keyboard.press("Escape")
  await expect(dialog).toBeHidden()

  await editor.fill("/model")
  await expect(page.locator('[data-suggestion-id="model.choose"]')).toHaveAttribute("data-active", "")
  await editor.press("Enter")
  await expect(search).toBeFocused()
  await expect(editor).toBeEmpty()
})

test("keeps focus in a dialog that replaces the model dialog and returns it to the composer caret", async ({
  page,
}) => {
  const { editor } = await openSession(page, {
    name: "ComposerDialogFocus",
    provider: provider({ id: "paid", name: "Paid", cost: { input: 1, output: 1 } }),
  })

  await editor.fill("keep me")
  await editor.press("End")
  await editor.press("ArrowLeft")
  await editor.press("ArrowLeft")
  await editor.press("ArrowLeft")
  // Clicking the trigger leaves focus at the caret, so the replacing dialog returns it there.
  await page.locator('[data-component="composer"] [data-action="composer-model"]').click()

  const models = page.getByRole("dialog", { name: "Select model", exact: true })
  await expect(models.getByRole("combobox", { name: "Search models", exact: true })).toBeFocused()
  await models.getByRole("button", { name: "Manage models", exact: true }).click()
  await expect(models).toBeHidden()

  const manage = page.getByRole("dialog", { name: "Manage models", exact: true })
  const search = manage.getByRole("searchbox", { name: "Search models", exact: true })
  await expect(search).toBeFocused()
  // Code behind the dialog that focuses the composer must not pull focus out of the open dialog.
  await editor.evaluate((element) => element.focus())
  await expect(search).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(manage).toBeHidden()
  await expect(editor).toBeFocused()
  await page.keyboard.type(",")
  await expect(editor).toHaveText("keep, me")
})

test("lists OpenCode's free models in the model picker however old they are", async ({ page }) => {
  await page.clock.setFixedTime(T0)
  const year = { released: T0 - 365 * 24 * 60 * 60 * 1000 }
  await openSession(page, {
    name: "ComposerFreeModels",
    provider: provider(
      { id: "new-paid", name: "New Paid", cost: { input: 1, output: 1 }, time: { released: T0 } },
      { id: "old-paid", name: "Old Paid", cost: { input: 1, output: 1 }, time: year },
      { id: "big-pickle", name: "Big Pickle", cost: { input: 0, output: 0 }, time: year },
    ),
  })

  await page.locator('[data-component="composer"] [data-action="composer-model"]').click()
  const models = page.getByRole("dialog", { name: "Select model", exact: true })
  await expect(models.locator('[data-option-key="opencode:new-paid"]')).toBeVisible()
  await expect(models.locator('[data-option-key="opencode:big-pickle"]')).toBeVisible()
  await expect(models.locator('[data-option-key="opencode:old-paid"]')).toHaveCount(0)
})

test("/reload reloads the server's configuration once and reports it", async ({ page }) => {
  const { editor } = await openSession(page, { name: "ComposerReload", provider: NO_PROVIDER })
  const reloaded = Promise.withResolvers<void>()
  let reloads = 0
  await page.route(/\/api\/location\/reload$/, async (route) => {
    reloads++
    await reloaded.promise
    await route.fulfill({ status: 204 })
  })

  await editor.fill("/reload")
  await expect(page.locator('[data-suggestion-id="config.reload"]')).toHaveAttribute("data-active", "")
  await editor.press("Enter")
  await expect(page.getByText("Reloading configuration…", { exact: true })).toBeVisible()
  // A second /reload while the first runs joins it: no second request and no second toast.
  await expect(editor).toBeEmpty()
  await editor.fill("/reload")
  await expect(page.locator('[data-suggestion-id="config.reload"]')).toHaveAttribute("data-active", "")
  await editor.press("Enter")
  await expect(editor).toBeEmpty()
  await expect(page.getByText("Reloading configuration…", { exact: true })).toHaveCount(1)
  reloaded.resolve()
  await expect(page.getByText("Configuration reloaded", { exact: true })).toBeVisible()
  await expect(page.getByText("Reloading configuration…", { exact: true })).toBeHidden()
  await expect(editor).toBeEmpty()
  expect(reloads).toBe(1)
})

test("/fork forks once while its request is pending, can retry a failure, and restores the prompt", async ({
  page,
}) => {
  const source = { id: "ses_fork_source", title: "Fork source" }
  const forks: string[] = []
  const answers = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]

  const { editor } = await openSession(page, {
    name: "ComposerFork",
    provider: NO_PROVIDER,
    sessions: [source],
    pageMessages: pageMessagesFrom({
      [source.id]: [
        { id: "msg_fork_first", type: "user", text: "First prompt", time: { created: T0 } },
        { id: "msg_fork_second", type: "user", text: "Second prompt", time: { created: T0 + 1 } },
      ],
    }),
    onFork: async ({ body }) => {
      forks.push(String(body.before))
      await answers[forks.length - 1]?.promise

      if (forks.length === 1) return { status: 500, body: { message: "Fork failed" } }
    },
  })

  await editor.fill("/fork")
  await expect(page.locator('[data-suggestion-id="session.fork"]')).toHaveAttribute("data-active", "")
  await editor.press("Enter")

  const dialog = page.getByRole("dialog", { name: "Fork from message", exact: true })
  const search = dialog.getByRole("searchbox")
  const newest = dialog.getByRole("option", { name: /Second prompt/ })
  await expect(search).toBeFocused()

  // "Full session" leads the list; the newest prompt sits right below it. A second Enter while the fork runs sends
  // nothing.
  await expect(dialog.getByRole("option").first()).toHaveText("Full session")
  await search.press("ArrowDown")
  await expect(newest).toHaveAttribute("data-active", "")
  await search.press("Enter")
  await expect(newest).toHaveAttribute("aria-busy", "true")
  await expect(dialog.getByRole("option", { name: /First prompt/ })).toBeDisabled()
  await search.press("Enter")
  answers[0].resolve()

  await expect(page.getByText("Request failed", { exact: true })).toBeVisible()
  await expect(newest).toBeEnabled()
  await expect(newest).not.toHaveAttribute("aria-busy")
  expect(forks).toEqual(["msg_fork_second"])

  await search.press("Enter")
  await expect(newest).toHaveAttribute("aria-busy", "true")
  answers[1].resolve()

  await expectPath(page, sessionHref(`${source.id}_fork`))
  await expect(dialog).toBeHidden()
  await expect(editor).toHaveText("Second prompt")
  expect(forks).toEqual(["msg_fork_second", "msg_fork_second"])
})

test("/fork's Full session copies the whole history and opens with an empty composer", async ({ page }) => {
  const source = { id: "ses_fork_full", title: "Fork full" }
  const forks: unknown[] = []

  const { editor } = await openSession(page, {
    name: "ComposerForkFull",
    provider: NO_PROVIDER,
    sessions: [source],
    pageMessages: pageMessagesFrom({
      [source.id]: [
        { id: "msg_fork_full_first", type: "user", text: "First prompt", time: { created: T0 } },
        { id: "msg_fork_full_second", type: "user", text: "Second prompt", time: { created: T0 + 1 } },
      ],
    }),
    onFork: ({ body }) => {
      forks.push(body.before)
    },
  })

  await editor.fill("/fork")
  await expect(page.locator('[data-suggestion-id="session.fork"]')).toHaveAttribute("data-active", "")
  await editor.press("Enter")

  const dialog = page.getByRole("dialog", { name: "Fork from message", exact: true })
  const full = dialog.getByRole("option", { name: "Full session", exact: true })
  await expect(full).toHaveAttribute("data-active", "")

  // A bare Enter takes the first row, as in the TUI.
  await dialog.getByRole("searchbox").press("Enter")

  await expectPath(page, sessionHref(`${source.id}_fork`))
  await expect(dialog).toBeHidden()
  await expect(editor).toBeEmpty()
  expect(forks).toEqual([undefined])
})

const followUp = "Add follow-up, / for commands, @ for context…"

test("the shell shortcut toggles modes and keeps explicit bindings", async ({ page }) => {
  const view = await openDraft(page, {
    name: "ShellToggle",
    seed: {
      settings: {
        keybinds: { "prompt.mode.shell": "mod+alt+s", "prompt.mode.normal": "mod+alt+e" },
      },
    },
  })

  const modifier = await page.evaluate(() => (/Mac/i.test(navigator.platform) ? "Meta" : "Control"))

  const exit = page.getByRole("button", { name: /^Exit/ })

  await view.editor.fill("echo hello")
  await view.editor.press(`${modifier}+Shift+x`)
  await expect(exit).toBeVisible()
  await expect(view.editor).toHaveText("echo hello")
  await view.editor.press(`${modifier}+Shift+x`)
  await expect(exit).toHaveCount(0)
  await expect(view.editor).toHaveText("echo hello")
  await view.editor.press(`${modifier}+Shift+x`)
  await expect(exit).toBeVisible()
  await view.editor.press("Escape")
  await expect(exit).toHaveCount(0)
  await expect(view.editor).toBeFocused()
  await view.editor.press(`${modifier}+Alt+s`)
  await expect(exit).toBeVisible()
  await view.editor.press(`${modifier}+Alt+e`)
  await expect(exit).toHaveCount(0)
  await expect(view.editor).toHaveText("echo hello")
})

for (const row of [
  { state: "an idle", copy: "Ask anything, / for commands, @ for context…" },
  // molly: Quiet says the agent works and the composer still takes text.
  { state: "a running", copy: "Molly is working. You can keep writing", sessionStatus: { ses_placeholder: { type: "running" } } },
  {
    state: "an idle queued",
    copy: followUp,
    inbox: [
      {
        id: "inb_placeholder",
        sessionID: "ses_placeholder",
        time: { created: T0 },
        type: "user",
        payload: { text: "Queued follow-up" },
        delivery: "queue",
      },
    ],
  },
]) {
  test(`shows the placeholder for ${row.state} session and the shell example in shell mode`, async ({ page }) => {
    const { editor } = await openSession(page, {
      name: "ComposerPlaceholder",
      sessions: [{ id: "ses_placeholder", title: "Placeholder" }],
      sessionStatus: row.sessionStatus,
      inbox: row.inbox,
    })

    const scroll = page.locator('[data-component="composer-scroll"]')
    await expect(scroll).toHaveText(row.copy)
    await editor.pressSequentially("!")
    await expect(scroll).toHaveText("Enter shell command… git status")
  })
}
