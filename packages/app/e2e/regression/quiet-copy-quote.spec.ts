import { expect, test, type Page } from "@playwright/test"
import { provider } from "../utils/app"
import {
  assistantMessage,
  completedAssistantInfo,
  messageUpdated,
  partDelta,
  reasoningPart,
  setupTimeline,
  shell,
  status,
  textPart,
  userMessage,
  userText,
} from "../utils/timeline"
import { openSession } from "../utils/workspace"

// Copying a message and quoting a reply in Quiet's conversation: what reaches the clipboard (the message as markdown, without its
// steps or thinking), ⌘C on a focused message, text that selects, and a selection quoted into the composer and sent to the model.

const sessionID = "ses_quiet_copy"

const ASK = "Why does the **tunnel** crash on a network switch?"

const FIRST = "I looked at the controller first."

const REPLY = [
  "The old core was still open when the new one started.",
  "",
  "```dart",
  "await core.close();",
  "```",
  "",
  "| file | change |",
  "| --- | --- |",
  "| vpn.dart | waits for close |",
].join("\n")

const ask = userMessage([userText(ASK, { id: "prt_copy_user" })], { id: "msg_copy_user" })

const reply = assistantMessage(
  [
    reasoningPart("prt_copy_think", "Maybe the core is reused."),
    textPart("prt_copy_first", FIRST),
    shell("tool_copy_shell", "completed", "46 passed", "flutter test test/vpn"),
    textPart("prt_copy_reply", REPLY),
  ],
  { id: "msg_copy_reply", parentID: ask.id },
)

async function open(page: Page, onPrompt?: (text: string) => void) {
  // What the app writes to the clipboard, read back without the system clipboard: the last text and how many writes.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          const root = document.documentElement
          root.setAttribute("data-copied", text)
          root.setAttribute("data-copies", String(Number(root.getAttribute("data-copies") ?? "0") + 1))
        },
      },
    })
  })

  await openSession(page, {
    name: "QuietCopy",
    sessions: [{ id: sessionID, title: "Copy and quote", model: { id: "quiet-model", providerID: "opencode" } }],
    provider: provider({ id: "quiet-model", name: "Quiet Model" }),
    pageMessages: () => ({ items: [ask, reply] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" } }),
    onPrompt: (prompt) => onPrompt?.(String(prompt.body.text)),
  })
}

const copied = (page: Page) => page.locator("html").getAttribute("data-copied")

const copies = (page: Page) => page.locator("html").getAttribute("data-copies")

test("the copy button puts the reply's markdown on the clipboard, without its steps or thinking", async ({ page }) => {
  await open(page)

  const turn = page.locator('[data-quiet="assistant"]')
  const button = page.locator('[data-quiet="replyCopy"]')

  // The last reply keeps its button in sight.
  await expect(button).toBeVisible()
  await expect(page.locator('[data-quiet="replyActions"]')).toHaveCSS("opacity", "1")
  await expect(button).toHaveAttribute("aria-label", "Copy message")

  await button.click()
  await expect.poll(() => copied(page)).toBe(`${FIRST}\n\n${REPLY}`)
  expect(await copies(page)).toBe("1")
  // The icon turns into a check for a moment, and the label says so.
  await expect(button).toHaveAttribute("aria-label", "Copied")
  await expect(button.locator("[data-copied]")).toHaveCount(1)
  await expect(button).toHaveAttribute("aria-label", "Copy message", { timeout: 4000 })

  // Copying is not a step of the reply: nothing of the steps or the thinking was copied.
  expect(await copied(page)).not.toContain("46 passed")
  expect(await copied(page)).not.toContain("Maybe the core")
  await expect(turn).toBeVisible()
})

test("the person's message copies as typed, from its button on hover", async ({ page }) => {
  await open(page)

  const button = page.locator('[data-quiet="userCopy"]')
  const actions = page.locator('[data-quiet="userBubbleActions"]')
  await expect(actions).toHaveCSS("opacity", "0")
  await page.locator('[data-quiet="userBubble"]').hover()
  await expect(actions).toHaveCSS("opacity", "1")

  await button.click()
  await expect.poll(() => copied(page)).toBe(ASK)
})

test("⌘C on a focused message with nothing selected copies the whole message", async ({ page }) => {
  await open(page)

  const turn = page.locator('[data-quiet="assistant"]')
  await turn.focus()
  await page.keyboard.press("ControlOrMeta+c")
  await expect.poll(() => copied(page)).toBe(`${FIRST}\n\n${REPLY}`)
  await expect(page.locator('[data-quiet="replyCopy"]')).toHaveAttribute("aria-label", "Copied")
})

test("reply text, code and tables select; buttons do not", async ({ page }) => {
  await open(page)

  const select = (selector: string) =>
    page.locator(selector).first().evaluate((element) => getComputedStyle(element).userSelect)

  for (const selector of ['[data-quiet="assistant"] .q-md p', '[data-quiet="assistant"] .q-md pre', '[data-quiet="assistant"] .q-md td', '[data-quiet="userBubble"]'])
    expect(await select(selector), selector).toBe("text")

  for (const selector of ['[data-quiet="replyCopy"]', '[data-quiet="userCopy"]', '[data-quiet="assistant"] button'])
    expect(await select(selector), selector).toBe("none")

  // A drag that starts beside the column selects the text it passes (the shell turns selection off for its chrome).
  const paragraph = page.locator('[data-quiet="assistant"] .q-md p').first()
  const box = (await paragraph.boundingBox())!
  await page.mouse.move(box.x - 24, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 160, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()
  expect(await page.evaluate(() => String(getSelection()))).toContain("I looked")
})

test("a selection in a reply floats a Quote button that puts it into the composer and sends it as a quote", async ({ page }) => {
  const prompts: string[] = []
  await open(page, (text) => prompts.push(text))

  const paragraph = page.locator('[data-quiet="assistant"] .q-md p').filter({ hasText: "old core" })
  const box = (await paragraph.boundingBox())!
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 140, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()

  const selected = await page.evaluate(() => String(getSelection()))
  expect(selected.length).toBeGreaterThan(3)

  const quote = page.locator('[data-quiet="quoteButton"]')
  await expect(quote).toBeVisible()
  await expect(quote).toHaveText("Quote")
  await quote.click()
  await expect(quote).toHaveCount(0)

  // The quote waits in the composer, which takes the focus for the rest of the message.
  const editor = page.locator('[data-component="composer-editor"]')
  await expect(editor).toBeFocused()
  await page.keyboard.type("Why close first?")
  await page.keyboard.press("Enter")

  // The model reads the quote as a blockquote ahead of the person's words.
  await expect.poll(() => prompts).toEqual([`> ${selected}\n\nWhy close first?`])
})

test("a selection outside a reply's text offers no quote", async ({ page }) => {
  await open(page)

  const bubble = page.locator('[data-quiet="userBubble"]')
  const box = (await bubble.boundingBox())!
  await page.mouse.move(box.x + 14, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 140, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()

  expect(await page.evaluate(() => String(getSelection()).length)).toBeGreaterThan(3)
  await page.waitForTimeout(300)
  await expect(page.locator('[data-quiet="quoteButton"]')).toHaveCount(0)
})

test("a selection in a finished reply and its Quote button survive the next reply streaming in", async ({ page }) => {
  const earlier = userMessage([userText("What broke?", { id: "prt_stream_ask" })], { id: "msg_0800_ask", created: 1699999990000 })

  const done = assistantMessage([textPart("prt_stream_done", "The old core was still open when the new one started.")], {
    id: "msg_0801_done",
    parentID: earlier.id,
    created: 1699999991000,
  })

  const timeline = await setupTimeline(page, {
    messages: [earlier, done, userMessage(), assistantMessage([textPart("prt_stream_live", "Checking")], { completed: false })],
  })

  const paragraph = page.locator('[data-quiet="assistant"] .q-md p').filter({ hasText: "old core" })
  const box = (await paragraph.boundingBox())!
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 140, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()

  const selected = await page.evaluate(() => String(getSelection()))
  const quote = page.locator('[data-quiet="quoteButton"]')
  await expect(quote).toBeVisible()

  for (const word of [" the", " tunnel", " now", " waits", " for", " the", " old", " core"]) {
    await timeline.send(partDelta("prt_stream_live", word))
    await page.waitForTimeout(150)
  }

  await expect(page.locator('[data-quiet="assistant"]').last()).toContainText("waits for the old core")

  expect(await page.evaluate(() => String(getSelection()))).toBe(selected)
  await expect(quote).toBeVisible()
})

test("a reply written while the page is open gets its copy, by button and by ⌘C, once it ends", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (text: string) => document.documentElement.setAttribute("data-copied", text) },
    })
  })

  const assistant = assistantMessage([textPart("prt_late_reply", "The controller")], { completed: false })
  const timeline = await setupTimeline(page, { messages: [userMessage(), assistant] })

  // While the reply is written it has no copy button yet.
  await expect(page.locator('[data-quiet="assistant"] [data-quiet="markdown"]').last()).toContainText("The controller")
  await expect(page.locator('[data-quiet="replyCopy"]')).toHaveCount(0)

  await timeline.send(partDelta("prt_late_reply", " waits for the old core."))
  await timeline.send(messageUpdated(completedAssistantInfo(assistant)))
  await timeline.send(status("idle"))

  const button = page.locator('[data-quiet="replyCopy"]')
  await expect(button).toBeVisible()

  await page.locator('[data-quiet="assistant"]').last().focus()
  await page.keyboard.press("ControlOrMeta+c")
  await expect.poll(() => copied(page)).toBe("The controller waits for the old core.")
  await expect(button).toHaveAttribute("aria-label", "Copied")
})

test("a quote across blocks keeps their line breaks and leaves the steps between them out", async ({ page }) => {
  const prompts: string[] = []
  await open(page, (text) => prompts.push(text))

  const first = (await page.locator('[data-quiet="assistant"] .q-md p').filter({ hasText: "I looked" }).boundingBox())!
  const cell = (await page.locator('[data-quiet="assistant"] .q-md td').filter({ hasText: "vpn.dart" }).boundingBox())!
  await page.mouse.move(first.x + 1, first.y + first.height / 2)
  await page.mouse.down()
  await page.mouse.move(cell.x + 40, cell.y + cell.height / 2, { steps: 16 })
  await page.mouse.up()

  await page.locator('[data-quiet="quoteButton"]').click()
  await page.keyboard.type("Explain")
  await page.keyboard.press("Enter")

  await expect.poll(() => prompts.length).toBe(1)
  const [quote = "", own] = prompts[0]!.split("\n\nExplain")
  expect(own).toBe("")
  expect(quote).toContain("> I looked at the controller first.")
  expect(quote).toContain("> The old core was still open when the new one started.")
  expect(quote).toContain("> await core.close();")
  expect(quote).not.toContain("Done in")
  expect(quote).not.toContain("46 passed")
  // Every line of the quote is quoted.

  for (const line of quote.split("\n")) expect(line.startsWith(">"), line).toBe(true)
})

test("⌘C from a button inside a message keeps the button's own copy", async ({ page }) => {
  await open(page)

  await page.locator('[data-quiet="replyCopy"]').focus()
  await page.keyboard.press("ControlOrMeta+c")
  await page.waitForTimeout(300)
  expect(await copies(page)).toBeNull()
})

test("after a long reply the last reply's copy button is in view without scrolling", async ({ page }) => {
  const long = Array.from({ length: 60 }, (_, index) => `Paragraph ${index + 1} of the long answer.`).join("\n\n")
  const assistant = assistantMessage([textPart("prt_long_reply", "Start.")], { completed: false })
  const timeline = await setupTimeline(page, { messages: [userMessage(), assistant] })

  await timeline.send(partDelta("prt_long_reply", `\n\n${long}`))
  await expect(page.locator('[data-quiet="assistant"]').last()).toContainText("Paragraph 60 of the long answer.")
  await timeline.send(messageUpdated(completedAssistantInfo(assistant)))
  await timeline.send(status("idle"))

  await expect(page.locator('[data-quiet="replyCopy"]')).toBeInViewport()
})

// Drags across the start of the reply's paragraph that has `text`, the way a person selects a few words of it.
async function selectIn(page: Page, text: string) {
  const box = (await page.locator('[data-quiet="assistant"] .q-md p').filter({ hasText: text }).boundingBox())!
  await page.mouse.move(box.x + 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 140, box.y + box.height / 2, { steps: 8 })
  await page.mouse.up()

  return page.evaluate(() => String(getSelection()))
}

test("the quote key quotes the selection without the bar", async ({ page }) => {
  const prompts: string[] = []
  await open(page, (text) => prompts.push(text))

  const selected = await selectIn(page, "old core")
  expect(selected.length).toBeGreaterThan(3)
  // The bar names the key.
  await expect(page.locator('[data-quiet="quoteButton"]')).toHaveAttribute("title", /E/)

  await page.keyboard.press("ControlOrMeta+Shift+E")
  await expect(page.locator('[data-quiet="quoteButton"]')).toHaveCount(0)
  await expect(page.locator('[data-component="composer-editor"]')).toBeFocused()
  await page.keyboard.type("Why?")
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts).toEqual([`> ${selected}\n\nWhy?`])
})

test("the quote key without a selection in a reply quotes nothing", async ({ page }) => {
  const prompts: string[] = []
  await open(page, (text) => prompts.push(text))

  await page.locator('[data-quiet="assistant"]').focus()
  await page.keyboard.press("ControlOrMeta+Shift+E")
  await page.waitForTimeout(300)
  await expect(page.locator('[data-component="composer-editor"]')).not.toBeFocused()
  await expect(page.locator('[data-component="composer-editor"]')).not.toContainText(">")
})

test("Tab from a selection reaches the Quote button, and Enter quotes", async ({ page }) => {
  const prompts: string[] = []
  await open(page, (text) => prompts.push(text))

  const selected = await selectIn(page, "old core")
  const quote = page.locator('[data-quiet="quoteButton"]')
  await expect(quote).toBeVisible()

  await page.keyboard.press("Tab")
  await expect(quote).toBeFocused()
  // Moving the focus to the bar keeps the selection it works on.
  expect(await page.evaluate(() => String(getSelection()))).toBe(selected)

  await page.keyboard.press("Enter")
  await expect(quote).toHaveCount(0)
  await page.keyboard.type("And?")
  await page.keyboard.press("Enter")
  await expect.poll(() => prompts).toEqual([`> ${selected}\n\nAnd?`])
})

test("the Quote bar closes on Escape and on a press elsewhere", async ({ page }) => {
  await open(page)

  const quote = page.locator('[data-quiet="quoteButton"]')

  const selected = await selectIn(page, "old core")
  await expect(quote).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(quote).toHaveCount(0)
  // Escape closes the bar and leaves the selection to the person.
  expect(await page.evaluate(() => String(getSelection()))).toBe(selected)

  // From the bar, Escape gives the focus back to the reply it came from.
  await page.evaluate(() => getSelection()?.removeAllRanges())
  await selectIn(page, "old core")
  await expect(quote).toBeVisible()
  await page.keyboard.press("Tab")
  await expect(quote).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(quote).toHaveCount(0)
  await expect(page.locator('[data-quiet="assistant"]')).toBeFocused()

  // A press inside a selection would drag the selected text, so the next selection starts from none.
  await page.evaluate(() => getSelection()?.removeAllRanges())
  await selectIn(page, "old core")
  await expect(quote).toBeVisible()
  // A press on the composer, outside the conversation and the bar.
  await page.locator('[data-component="composer-editor"]').click()
  await expect(quote).toHaveCount(0)
})

test("the messages are one stop of Tab, named, and the arrows move between them", async ({ page }) => {
  await open(page)

  const bubble = page.locator('[data-quiet="userBubble"]')
  const reply = page.locator('[data-quiet="assistant"]')

  await expect(bubble).toHaveAttribute("role", "article")
  await expect(bubble).toHaveAttribute("aria-label", "Your message")
  await expect(reply).toHaveAttribute("role", "article")
  await expect(reply).toHaveAttribute("aria-label", "Molly's reply")

  // One message holds the stop: the latest.
  await expect(page.locator('[data-qk-message][tabindex="0"]')).toHaveCount(1)
  await expect(reply).toHaveAttribute("tabindex", "0")
  await expect(bubble).toHaveAttribute("tabindex", "-1")

  await reply.focus()
  await page.keyboard.press("ArrowUp")
  await expect(bubble).toBeFocused()
  await expect(bubble).toHaveAttribute("tabindex", "0")
  await expect(reply).toHaveAttribute("tabindex", "-1")

  await page.keyboard.press("End")
  await expect(reply).toBeFocused()
  await page.keyboard.press("Home")
  await expect(bubble).toBeFocused()
  await page.keyboard.press("ArrowDown")
  await expect(reply).toBeFocused()

  // A click focuses the message too, but leaves the arrows to scroll the page.
  await page.locator('[data-quiet="assistant"] .q-md p').first().click()
  await expect(reply).toBeFocused()
  await page.keyboard.press("ArrowUp")
  await expect(reply).toBeFocused()

  // ⌘C still copies the focused message.
  await page.keyboard.press("ControlOrMeta+c")
  await expect.poll(() => copied(page)).toBe(`${FIRST}\n\n${REPLY}`)
})

test("a copy the clipboard refuses says so", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error("denied")) },
    })
    // The fallback through a selected textarea fails too.
    document.execCommand = () => false
  })

  await openSession(page, {
    name: "QuietCopy",
    sessions: [{ id: sessionID, title: "Copy and quote", model: { id: "quiet-model", providerID: "opencode" } }],
    provider: provider({ id: "quiet-model", name: "Quiet Model" }),
    pageMessages: () => ({ items: [ask, reply] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" } }),
  })

  const button = page.locator('[data-quiet="replyCopy"]')
  await button.click()
  await expect(page.getByText("Couldn't copy")).toBeVisible()
  // The button does not claim a copy that did not happen.
  await expect(button).toHaveAttribute("aria-label", "Copy message")
})

test("a reply's copy button stays out of the turn under it, on the session screen, the focus screen and a narrow column", async ({
  page,
}) => {
  const next = userMessage(
    [
      userText("And why does the old core stay open after the switch, even when the controller is idle?", {
        id: "prt_copy_next",
      }),
    ],
    {
      id: "msg_copy_next",
      created: 1700000005000,
    },
  )

  const nextReply = assistantMessage([textPart("prt_copy_next_reply", "Because nothing closed it.")], {
    id: "msg_copy_next_reply",
    parentID: next.id,
    created: 1700000006000,
  })

  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => {} } })
  })
  await openSession(page, {
    name: "QuietCopy",
    sessions: [{ id: sessionID, title: "Copy and quote", model: { id: "quiet-model", providerID: "opencode" } }],
    provider: provider({ id: "quiet-model", name: "Quiet Model" }),
    pageMessages: () => ({ items: [ask, reply, next, nextReply] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" } }),
  })

  // The room between the first reply's buttons and the turn under it (negative: they reach into it).
  const room = () =>
    page.evaluate(() => {
      const column = document.querySelector('[data-quiet="column"]')!
      let turn: Element | null = document.querySelector('[data-quiet="assistant"]')
      const actions = turn!.querySelector(":scope > .qk-reply-actions")!

      while (turn && turn.parentElement !== column) turn = turn.parentElement

      return turn!.nextElementSibling!.getBoundingClientRect().top - actions.getBoundingClientRect().bottom
    })

  await expect(page.locator('[data-quiet="replyCopy"]')).toHaveCount(2)
  expect(await room(), "session").toBeGreaterThanOrEqual(0)

  const inspector = page.locator('[data-quiet="inspectorToggle"]')

  if (await inspector.isVisible()) {
    await inspector.click()
    await expect(page.locator('.q-root[data-screen="focus"]')).toHaveCount(1)
    expect(await room(), "focus").toBeGreaterThanOrEqual(0)
    await inspector.click()
  }

  await page.setViewportSize({ width: 720, height: 800 })
  expect(await room(), "narrow").toBeGreaterThanOrEqual(0)

  // The split screen (a panel beside the conversation) sets the turns closest: 18.
  await page.evaluate(() => document.querySelector('[data-quiet="main"]')?.setAttribute("data-split", ""))
  await expect(page.locator('[data-quiet="column"]')).toHaveCSS("row-gap", "18px")
  expect(await room(), "split").toBeGreaterThanOrEqual(0)
})
