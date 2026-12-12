import { expect, test, type Page } from "@playwright/test"
import { pageMessagesFrom, provider } from "../utils/app"
import { openFileLauncher } from "../utils/side-panel"
import { terminalScreen } from "../utils/terminal"
import {
  assistantMessage,
  partDelta,
  sessionID as timelineSession,
  setupTimeline,
  shell,
  textPart,
  userMessage,
  userText,
} from "../utils/timeline"
import { fileNode, openSession } from "../utils/workspace"

// Find in the session (⌘F / Ctrl+F) in Quiet's conversation: the bar over the text, every match marked, the count, the steps
// between matches, the history that is loaded for a query, what the key does beside a file or a terminal, and what a streaming
// reply does to the match the person is on.

declare global {
  interface Window {
    /** How many `StaticRange`s the page made, and how often the big highlight was changed: what a search costs. */
    findMade: number
    findCalls: { add: number; delete: number; clear: number }
  }
}

test.use({ viewport: { width: 1440, height: 900 } })

const sessionID = "ses_quiet_find"

const ASK = "Why does the tunnel crash on a network switch?"

const FIRST = "I looked at the controller first. The tunnel restarts when the network switches."

const REPLY = [
  "Wait for `close()` to finish before the **new core** starts.",
  "",
  "The old core was still open when the new one started.",
  "",
  "```dart",
  "await core.close();",
  "```",
].join("\n")

const ask = userMessage([userText(ASK, { id: "prt_find_user" })], { id: "msg_find_user" })

const reply = assistantMessage(
  [
    textPart("prt_find_first", FIRST),
    shell("tool_find_shell", "completed", "folded output: core panic", "flutter test test/vpn"),
    textPart("prt_find_reply", REPLY),
  ],
  { id: "msg_find_reply", parentID: ask.id },
)

async function open(page: Page) {
  await openSession(page, {
    name: "QuietFind",
    sessions: [{ id: sessionID, title: "Find in session", model: { id: "quiet-model", providerID: "opencode" } }],
    provider: provider({ id: "quiet-model", name: "Quiet Model" }),
    pageMessages: () => ({ items: [ask, reply] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" } }),
  })
}

const bar = (page: Page) => page.getByRole("search", { name: "Find in session" })

const field = (page: Page) => bar(page).getByRole("textbox", { name: "Find in session" })

const count = (page: Page) => bar(page).locator(".qk-find-count")

const composer = (page: Page) => page.locator('[data-component="composer-editor"]')

/** The text of every range of a highlight, and which of them lies in which turn: what the page marks. */
const marked = (page: Page, name: "quiet-find" | "quiet-find-current") =>
  page.evaluate((highlight) => {
    const found = Array.from(globalThis.CSS.highlights.get(highlight) ?? []).filter((item) => item instanceof StaticRange)

    return found.map((item) => {
      const range = new Range()
      range.setStart(item.startContainer, item.startOffset)
      range.setEnd(item.endContainer, item.endOffset)

      return {
        text: range.toString(),
        turn: item.startContainer.parentElement?.closest<HTMLElement>("[data-turn-id]")?.dataset.turnId,
      }
    })
  }, name)

const current = async (page: Page) => (await marked(page, "quiet-find-current")).map((item) => item.text)

async function find(page: Page, query: string) {
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(field(page)).toBeFocused()
  await field(page).fill(query)
}

test("⌘F in the composer opens the bar on its field, and marks every match with a count", async ({ page }) => {
  await open(page)

  await expect(bar(page)).toHaveCount(0)
  await find(page, "core")

  // The new core, the old core, and the one in the code: the folded step's output is not searched.
  await expect(count(page)).toHaveText("1 of 3")
  await expect.poll(() => marked(page, "quiet-find").then((items) => items.map((item) => item.text))).toEqual(["core", "core", "core"])
  await expect.poll(() => current(page)).toEqual(["core"])
  await expect(page.getByText("folded output")).toHaveCount(0)
})

const scrollTop = (page: Page) => page.locator(".q-scroll").evaluate((element) => element.scrollTop)

/** Whether the current match lies inside the conversation's scroller, and how far its middle is from the scroller's middle. */
const currentPlace = (page: Page) =>
  page.evaluate(() => {
    const item = Array.from(CSS.highlights.get("quiet-find-current") ?? []).find((range) => range instanceof StaticRange)
    const scroller = document.querySelector(".q-scroll")

    if (!item || !scroller) return undefined

    const range = new Range()
    range.setStart(item.startContainer, item.startOffset)
    range.setEnd(item.endContainer, item.endOffset)
    const rect = range.getClientRects()[0]!
    const box = scroller.getBoundingClientRect()

    return { inView: rect.top >= box.top && rect.bottom <= box.bottom, offset: Math.round(rect.top + rect.height / 2 - (box.top + box.height / 2)) }
  })

test("Enter steps down, Shift+Enter up, round the ends, and a step brings the match to the middle", async ({ page }) => {
  await open(page)
  await find(page, "core")
  await expect(count(page)).toHaveText("1 of 3")

  await page.keyboard.press("Enter")
  await expect(count(page)).toHaveText("2 of 3")
  await page.keyboard.press("Enter")
  await expect(count(page)).toHaveText("3 of 3")
  await page.keyboard.press("Enter")
  await expect(count(page)).toHaveText("1 of 3")
  await page.keyboard.press("Shift+Enter")
  await expect(count(page)).toHaveText("3 of 3")
  await page.keyboard.press("Shift+Enter")
  await expect(count(page)).toHaveText("2 of 3")

  // The current mark is one range, and it is the one the count names.
  await expect.poll(() => marked(page, "quiet-find-current")).toHaveLength(1)
  await bar(page).getByRole("button", { name: "Next match" }).click()
  await expect(count(page)).toHaveText("3 of 3")
  await bar(page).getByRole("button", { name: "Previous match" }).click()
  await expect(count(page)).toHaveText("2 of 3")
})

test("a phrase through inline code and bold text is found, one across two blocks is not", async ({ page }) => {
  await open(page)

  await find(page, "wait for close() to finish")
  await expect(count(page)).toHaveText("1 of 1")
  await expect.poll(() => marked(page, "quiet-find").then((items) => items.map((item) => item.text))).toEqual(["Wait for close() to finish"])

  // Case does not matter, and the match runs from plain text into bold.
  await field(page).fill("BEFORE THE NEW CORE")
  await expect(count(page)).toHaveText("1 of 1")
  await expect.poll(() => current(page)).toEqual(["before the new core"])

  // The end of one paragraph and the start of the next are two blocks: no match runs across them.
  await field(page).fill("starts. the old")
  await expect(count(page)).toHaveText("No matches")
  await expect.poll(() => marked(page, "quiet-find")).toEqual([])
})

test("what is not read is not found: a folded step, a message's buttons and counters, the bar itself", async ({ page }) => {
  await open(page)

  // The folded step's output is not mounted; the step's buttons and the reply's counters are not text to find.
  await find(page, "panic")
  await expect(count(page)).toHaveText("No matches")
  await field(page).fill("copy message")
  await expect(count(page)).toHaveText("No matches")
  await field(page).fill("find in session")
  await expect(count(page)).toHaveText("No matches")
  await field(page).fill("tokens")
  await expect(count(page)).toHaveText("No matches")
  await field(page).fill("tunnel")
  await expect(count(page)).toHaveText("1 of 2")
})

test("⌘F again selects the query; Escape closes the bar, clears the marks and gives the focus back to the composer", async ({ page }) => {
  await open(page)
  await find(page, "core")
  await expect(count(page)).toHaveText("1 of 3")

  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(field(page)).toBeFocused()
  expect(await field(page).evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([0, 4])

  // The key is the bar's own when the focus is in it too: it selects again, and does not open a second bar.
  await field(page).evaluate((input: HTMLInputElement) => input.setSelectionRange(4, 4))
  await page.keyboard.press("ControlOrMeta+f")
  expect(await field(page).evaluate((input: HTMLInputElement) => [input.selectionStart, input.selectionEnd])).toEqual([0, 4])
  await expect(bar(page)).toHaveCount(1)

  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
  await expect.poll(() => page.evaluate(() => [...CSS.highlights.keys()].filter((name) => name.startsWith("quiet-find")))).toEqual([])

  // The query stays for the next time, and the marks come back with the bar.
  await page.keyboard.press("ControlOrMeta+f")
  await expect(field(page)).toHaveValue("core")
  await expect(count(page)).toHaveText("1 of 3")
})

test("Escape in the bar does not stop the agent, and the focus goes back to where it was", async ({ page }) => {
  const interrupts: string[] = []
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.endsWith("/interrupt")) interrupts.push(request.url())
  })

  const working = assistantMessage([textPart("prt_find_live", "The old core is still open.")], {
    id: "msg_find_live",
    parentID: ask.id,
    completed: false,
  })

  await setupTimeline(page, { messages: [ask, working] })

  const stop = page.getByRole("button", { name: "Stop", exact: true })
  await expect(stop).toBeVisible()

  // From a message of the conversation, not the composer: the focus returns to that message.
  const message = page.locator('[data-quiet="userBubble"]')
  await message.focus()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(field(page)).toBeFocused()
  await field(page).fill("core")
  await expect(count(page)).toHaveText("1 of 1")

  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)
  await expect(message).toBeFocused()

  // And from the composer: Escape closes the bar, the turn goes on, nothing was sent to the server to stop it.
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(field(page)).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)
  await expect(composer(page)).toBeFocused()
  await expect(stop).toBeVisible()
  expect(interrupts).toEqual([])
})

test("an Enter that ends an IME composition does not step", async ({ page }) => {
  await open(page)
  await find(page, "core")
  await expect(count(page)).toHaveText("1 of 3")

  await field(page).evaluate((input: HTMLInputElement) => {
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true, keyCode: 229, bubbles: true, cancelable: true }))
  })
  await expect(count(page)).toHaveText("1 of 3")

  await field(page).fill("controller")
  await expect(count(page)).toHaveText("1 of 1")
})

// A session of 100 exchanges, the last twenty or so of which the page loads first. The word is in the question of an old exchange
// (loaded only for the search) and in the answer of a recent one.
const OLD = 3

const RECENT = 90

function longHistory() {
  return Array.from({ length: 100 }, (_, index) => {
    const id = String(index).padStart(4, "0")

    const question = userMessage([userText(`Question number ${index}${index === OLD ? " about the zebra" : ""}`, { id: `prt_q${id}` })], {
      id: `msg_${id}_a`,
      created: 1700000000000 + index * 2000,
    })

    const answer = assistantMessage([textPart(`prt_r${id}`, `Answer number ${index}${index === RECENT ? " about a zebra" : ""}.`)], {
      id: `msg_${id}_b`,
      parentID: question.id,
      created: 1700000001000 + index * 2000,
    })

    return [question, answer]
  }).flat()
}

test("the first query loads the history, says so, keeps the count open until it is in, and stays on the same match", async ({ page }) => {
  const messages = longHistory()
  const gate = Promise.withResolvers<void>()
  const requests: (string | undefined)[] = []

  await setupTimeline(page, {
    sessionMessages: messages,
    pageMessages: pageMessagesFrom({ [timelineSession]: messages }),
    onMessages: ({ before, phase }) => {
      if (phase === "start") requests.push(before)
    },
    // The older page waits until the test lets it in.
    beforeMessagesResponse: async ({ before }) => {
      if (before) await gate.promise
    },
  })

  await expect(page.locator("[data-turn-id]").last()).toContainText("Answer number 99")
  expect(requests).toHaveLength(1)

  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await field(page).fill("zebra")

  // What is loaded is searched at once; the bar says that more is coming, and the count is not the last one.
  await expect(bar(page).getByRole("status")).toHaveText("Loading earlier messages…")
  await expect(count(page)).toHaveText("1 of 1+")
  await expect.poll(() => current(page)).toEqual(["zebra"])
  await expect.poll(() => marked(page, "quiet-find-current").then((items) => items[0]?.turn)).toBe(`msg_${String(RECENT).padStart(4, "0")}_b`)
  await expect.poll(() => currentPlace(page).then((place) => place?.inView)).toBe(true)

  gate.resolve()
  await expect(bar(page).getByRole("status")).toHaveCount(0)
  await expect(count(page)).toHaveText("2 of 2")
  expect(requests.length).toBeGreaterThan(1)

  // The match the person was on is still the current one, and still in view.
  await expect.poll(() => marked(page, "quiet-find-current").then((items) => items[0]?.turn)).toBe(`msg_${String(RECENT).padStart(4, "0")}_b`)
  await expect.poll(() => currentPlace(page).then((place) => place?.inView)).toBe(true)

  // The old exchange is in the conversation now: a step reaches it, in the middle of the view.
  await page.keyboard.press("Shift+Enter")
  await expect(count(page)).toHaveText("1 of 2")
  await expect.poll(() => marked(page, "quiet-find-current").then((items) => items[0]?.turn)).toBe(`msg_${String(OLD).padStart(4, "0")}_a`)
  await expect.poll(() => currentPlace(page).then((place) => Math.abs(place?.offset ?? 9999))).toBeLessThan(40)
})

test("a history that fails to load is said, and the count stays open until it is tried again", async ({ page }) => {
  const messages = longHistory()
  let broken = true

  await setupTimeline(page, {
    sessionMessages: messages,
    pageMessages: pageMessagesFrom({ [timelineSession]: messages }),
    beforeMessagesResponse: async ({ before }) => {
      if (before && broken) throw new Error("offline")
    },
  })

  await expect(page.locator("[data-turn-id]").last()).toContainText("Answer number 99")
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await field(page).fill("zebra")

  await expect(bar(page).getByRole("status")).toContainText("Couldn't load earlier messages")
  await expect(count(page)).toHaveText("1 of 1+")

  broken = false
  await bar(page).getByRole("button", { name: "Try again" }).click()
  await expect(bar(page).getByRole("status")).toHaveCount(0)
  await expect(count(page)).toHaveText("2 of 2")
})

test("closing the bar while the history loads stops the load", async ({ page }) => {
  const messages = longHistory()
  const gate = Promise.withResolvers<void>()
  let aborted = false

  await setupTimeline(page, {
    sessionMessages: messages,
    pageMessages: pageMessagesFrom({ [timelineSession]: messages }),
    beforeMessagesResponse: async ({ before }) => {
      if (before) await gate.promise
    },
  })

  let cursors = 0

  page.on("request", (request) => {
    if (request.url().includes("cursor")) cursors++
  })

  page.on("requestfailed", (request) => {
    if (request.url().includes("cursor")) aborted = true
  })

  await expect(page.locator("[data-turn-id]").last()).toContainText("Answer number 99")
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await field(page).fill("zebra")
  await expect(bar(page).getByRole("status")).toHaveText("Loading earlier messages…")

  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)
  await expect.poll(() => aborted).toBe(true)

  // The page that was held answers into nothing: the conversation is not changed by it, and the next query loads the history again.
  const shown = await page.locator("[data-turn-id]").count()

  gate.resolve()
  await expect(page.locator("[data-turn-id]")).toHaveCount(shown)
  expect(shown).toBeLessThan(200)

  const before = cursors
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await expect.poll(() => cursors).toBeGreaterThan(before)
})

test("a reply streaming below does not move the match the person is on, and does not scroll", async ({ page }) => {
  const history = Array.from({ length: 14 }, (_, index) => {
    const id = String(index).padStart(2, "0")

    const question = userMessage([userText(`Question ${index}: is the core ready?`, { id: `prt_sq${id}` })], {
      id: `msg_s${id}_a`,
      created: 1700000000000 + index * 2000,
    })

    const answer = assistantMessage([textPart(`prt_sr${id}`, `Answer ${index}: the core is ready.\n\n${"A line of the answer.\n\n".repeat(5)}`)], {
      id: `msg_s${id}_b`,
      parentID: question.id,
      created: 1700000001000 + index * 2000,
    })

    return [question, answer]
  }).flat()

  const live = userMessage([userText("One more thing about the core.", { id: "prt_s_last" })], { id: "msg_s99_a", created: 1700000090000 })

  const reply = assistantMessage([textPart("prt_s_live", "Looking at the core")], {
    id: "msg_s99_b",
    parentID: live.id,
    created: 1700000091000,
    completed: false,
  })

  const timeline = await setupTimeline(page, { messages: [...history, live, reply] })

  await expect(page.locator("[data-turn-id]").last()).toContainText("Looking at the core")
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await field(page).fill("core")
  await expect(count(page)).toHaveText(/^\d+ of 30$/)

  // Step up to a match above the view, far from the end that grows.
  const start = Number((await count(page).innerText()).split(" ")[0])

  for (let step = 0; step < 4; step++) await page.keyboard.press("Shift+Enter")
  await expect(count(page)).toHaveText(`${start - 4} of 30`)
  const turn = (await marked(page, "quiet-find-current"))[0]!.turn
  await expect.poll(() => currentPlace(page).then((place) => place?.inView)).toBe(true)
  const top = await scrollTop(page)

  await timeline.send(partDelta("prt_s_live", " and the core of the problem, and then the core again", "msg_s99_b"))
  await expect(page.locator("[data-turn-id]").last()).toContainText("the core again")

  // The count grows by what the reply wrote, the current match is the same one, and the page did not move.
  await expect(count(page)).toHaveText(`${start - 4} of 32`)
  expect((await marked(page, "quiet-find-current"))[0]!.turn).toBe(turn)
  expect(await scrollTop(page)).toBe(top)
})

const sidePanel = (page: Page) => page.locator("#review-panel")

async function openFile(page: Page) {
  const directory = "C:/OpenCode/QuietFindFile"

  await openSession(page, {
    name: "QuietFindFile",
    sessions: [{ id: sessionID, title: "Find in session", model: { id: "quiet-model", providerID: "opencode" } }],
    provider: provider({ id: "quiet-model", name: "Quiet Model" }),
    pageMessages: () => ({ items: [ask, reply] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" } }),
    fileList: (path) => (path ? [] : [fileNode(directory, "README.md")]),
    fileContent: (path) => ({ type: "text", content: `# ${path}\n\nThe core of the file.\n` }),
    seed: { panes: { [sessionID]: { review: true } } },
  })

  const panel = sidePanel(page)

  await openFileLauncher(panel)
  await panel.getByRole("treeitem", { name: "README.md", exact: true }).click()
  await expect(panel.getByRole("tab", { name: "README.md", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("The core of the file.")).toBeVisible()
}

test("with a file open beside the conversation, the key is the session's in the conversation and the file's in the file", async ({ page }) => {
  await openFile(page)

  const fileFind = page.locator("[data-floating-overlay]").getByPlaceholder("Find")

  // In the composer, and on a message: the session's find, and the file's bar stays shut.
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(bar(page)).toBeVisible()
  await expect(field(page)).toBeFocused()
  await expect(fileFind).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)

  await page.locator('[data-quiet="assistant"]').focus()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(field(page)).toBeFocused()
  await expect(fileFind).toHaveCount(0)
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)

  // In the file: the file's find, and no bar over the conversation.
  await sidePanel(page).getByText("The core of the file.").click()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(fileFind).toBeFocused()
  await expect(bar(page)).toHaveCount(0)

  // With the focus nowhere (on the page), the file that is shown keeps the key, as before.
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement : undefined)?.blur())
  await page.keyboard.press("Escape")
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement : undefined)?.blur())
  await page.keyboard.press("ControlOrMeta+f")
  await expect(fileFind).toBeFocused()
  await expect(bar(page)).toHaveCount(0)
})

test("⌘F in the terminal is the terminal's find and opens nothing over the conversation", async ({ page }) => {
  const { persistentPty } = await openSession(page, {
    name: "QuietFindTerminal",
    persistentPty: {},
    seed: { panes: { ses_quietfindterminal: { review: true } } },
  })

  await sidePanel(page).getByRole("button", { name: "Add tab", exact: true }).click()
  await page.getByRole("button", { name: /^Terminal/ }).click()
  await expect.poll(() => persistentPty.sockets.length).toBe(1)
  const screen = terminalScreen(page, persistentPty.created[0]!.id)
  await expect(screen.locator("textarea")).toBeFocused()

  const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform))

  // On a Mac ⌘F is the terminal's find; elsewhere Ctrl+F is the shell's (a character), Ctrl+Shift+F the find.
  await page.keyboard.press(mac ? "Meta+F" : "Control+Shift+F")
  await expect(page.locator('[data-component="terminal-find"]')).toBeVisible()
  await expect(bar(page)).toHaveCount(0)
  await page.keyboard.press("Escape")

  if (!mac) {
    await page.keyboard.press("Control+f")
    await expect(bar(page)).toHaveCount(0)
  }
})

test("the key finds in the session that is shown after another session's tab was open, and the query is that session's own", async ({ page }) => {
  const other = { id: "ses_quiet_find_other", title: "Another session", model: { id: "quiet-model", providerID: "opencode" } }

  const otherAsk = userMessage([userText("A different question about the zebra", { id: "prt_other_user" })], { id: "msg_other_user" })

  await openSession(page, {
    name: "QuietFindTabs",
    sessions: [{ id: sessionID, title: "Find in session", model: { id: "quiet-model", providerID: "opencode" } }, other],
    provider: provider({ id: "quiet-model", name: "Quiet Model" }),
    pageMessages: pageMessagesFrom({ [sessionID]: [ask, reply], [other.id]: [otherAsk] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" }, [other.id]: { type: "idle" } }),
    seed: { tabs: [sessionID, other.id] },
  })

  await find(page, "core")
  await expect(count(page)).toHaveText("1 of 3")

  await page.getByRole("link", { name: "Another session" }).click()
  await expect(page.locator('[data-quiet="userBubble"]')).toContainText("different question")
  // Nothing of the first session's query, marks or bar comes along.
  await expect(bar(page)).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => [...CSS.highlights.keys()].filter((name) => name.startsWith("quiet-find")))).toEqual([])

  await find(page, "zebra")
  await expect(count(page)).toHaveText("1 of 1")
  await expect(bar(page)).toHaveCount(1)
})

// ---- review round: keys, steps, history, scrolling, scope, marks ----

test("Escape closes the bar from its buttons too, and the focus goes back to the composer; in the composer Escape stays the composer's", async ({ page }) => {
  await open(page)
  await find(page, "core")
  await expect(count(page)).toHaveText("1 of 3")

  // Tab from the field to the count's neighbours: the arrow, and then the close button.
  await page.keyboard.press("Tab")
  await expect(bar(page).getByRole("button", { name: "Previous match" })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)
  await expect(composer(page)).toBeFocused()

  await find(page, "core")
  await bar(page).getByRole("button", { name: "Close find" }).focus()
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)

  // With the bar open and the focus in the composer, Escape is not the bar's.
  await find(page, "core")
  await composer(page).click()
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(1)
})

test("the arrows are off only with no match: a single match can be stepped back to, and the focus stays in the bar when they go off", async ({ page }) => {
  await open(page)
  await find(page, "controller")
  await expect(count(page)).toHaveText("1 of 1")

  const next = bar(page).getByRole("button", { name: "Next match" })
  const previous = bar(page).getByRole("button", { name: "Previous match" })
  await expect(next).toBeEnabled()
  await expect(previous).toBeEnabled()

  // Away from the match, the button brings the single match back.
  await page.locator(".q-scroll").evaluate((element) => (element.scrollTop = 0))
  await next.click()
  await expect(count(page)).toHaveText("1 of 1")
  await expect.poll(() => currentPlace(page).then((place) => place?.inView)).toBe(true)

  // The focus is on an arrow when the matches go: it must not fall to the page.
  await next.focus()
  await field(page).evaluate((input: HTMLInputElement) => {
    input.value = "zzzz"
    input.dispatchEvent(new Event("input", { bubbles: true }))
  })
  await expect(count(page)).toHaveText("No matches")
  await expect(next).toBeDisabled()
  await expect(previous).toBeDisabled()
  await expect.poll(() => bar(page).evaluate((element) => element.contains(document.activeElement))).toBe(true)
})

// One long run of replies, as a tool loop writes it: the page boundary falls inside the run, so the turn that holds the newest
// replies changes its id (a turn takes the id of its first message) when the older ones come in.
function longRun() {
  const user = userMessage([userText("Tell me about the zebra", { id: "prt_run_user" })], { id: "msg_run_000", created: 1700000000000 })

  const steps = Array.from({ length: 150 }, (_, index) => {
    const id = String(index + 1).padStart(3, "0")

    return assistantMessage([textPart(`prt_run_${id}`, `Step ${index + 1} of the run says that a zebra has stripes.`)], {
      id: `msg_run_${id}`,
      parentID: user.id,
      created: 1700000001000 + index * 1000,
    })
  })

  return [user, ...steps]
}

/** The paragraph the current match is in. */
const currentBlock = (page: Page) =>
  page.evaluate(() => {
    const item = Array.from(CSS.highlights.get("quiet-find-current") ?? []).find((range) => range instanceof StaticRange)

    return item?.startContainer.parentElement?.closest("p")?.textContent ?? undefined
  })

test("the match the person is on stays the same one when the history comes in and the turn that holds it changes its id", async ({ page }) => {
  const messages = longRun()
  const gate = Promise.withResolvers<void>()

  await setupTimeline(page, {
    sessionMessages: messages,
    pageMessages: pageMessagesFrom({ [timelineSession]: messages }),
    beforeMessagesResponse: async ({ before }) => {
      if (before) await gate.promise
    },
  })

  await expect(page.locator("[data-turn-id]").last()).toContainText("Step 150")
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await field(page).fill("zebra")
  await expect(bar(page).getByRole("status")).toHaveText("Loading earlier messages…")
  await expect.poll(() => currentBlock(page)).toMatch(/^Step \d+ of the run/)

  const was = await currentBlock(page)
  const shown = await marked(page, "quiet-find")

  gate.resolve()
  await expect(bar(page).getByRole("status")).toHaveCount(0)
  await expect(count(page)).toHaveText(/ of 151$/)
  expect((await marked(page, "quiet-find")).length).toBeGreaterThan(shown.length)

  // The same step, where the person left it, now with the earlier ones above it.
  await expect.poll(() => currentBlock(page)).toBe(was)
  await expect.poll(() => currentPlace(page).then((place) => place?.inView)).toBe(true)
})

test("a scroll by the person ends the settling time after the history: the search does not pull the view back", async ({ page }) => {
  const messages = longRun()
  const gate = Promise.withResolvers<void>()

  await setupTimeline(page, {
    sessionMessages: messages,
    pageMessages: pageMessagesFrom({ [timelineSession]: messages }),
    beforeMessagesResponse: async ({ before }) => {
      if (before) await gate.promise
    },
  })

  await expect(page.locator("[data-turn-id]").last()).toContainText("Step 150")
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await field(page).fill("zebra")
  await expect(bar(page).getByRole("status")).toHaveText("Loading earlier messages…")

  gate.resolve()
  await expect(bar(page).getByRole("status")).toHaveCount(0)
  await expect(count(page)).toHaveText(/ of 151$/)

  // The wheel up (at once, inside the settling time), and then the conversation changes: nothing may scroll back to the match.
  const [top, after] = await page.evaluate(async () => {
    const scroller = document.querySelector(".q-scroll")!
    const frames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))

    scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -1500, bubbles: true }))
    scroller.scrollTop -= 1500
    await frames()

    const held = scroller.scrollTop

    Array.from(document.querySelectorAll("[data-turn-id]")).at(-1)?.append(document.createTextNode(" more"))
    await frames()

    return [held, scroller.scrollTop]
  })

  await expect(count(page)).toHaveText(/ of 151$/)
  expect(after).toBe(top)})

test("a match in a long output that scrolls inside its block is brought into view in that block", async ({ page }) => {
  const output = Array.from({ length: 120 }, (_, index) => `line ${index} of the output`).join("\n") + "\nthe needle at the very end"

  const long = assistantMessage([shell("tool_find_long", "completed", output, "dart test")], { id: "msg_find_long", parentID: ask.id })

  await setupTimeline(page, { messages: [ask, long] })
  await page.getByText(/Done in/).first().click()
  await page.getByText("dart test").first().click()
  await expect(page.locator(".qk-code-output")).toBeVisible()

  await find(page, "needle")
  await expect(count(page)).toHaveText("1 of 1")

  const inside = () =>
    page.evaluate(() => {
      const item = Array.from(CSS.highlights.get("quiet-find-current") ?? []).find((range) => range instanceof StaticRange)
      const block = document.querySelector(".qk-code-output")

      if (!item || !block) return false

      const range = new Range()
      range.setStart(item.startContainer, item.startOffset)
      range.setEnd(item.endContainer, item.endOffset)
      const rect = range.getClientRects()[0]!
      const box = block.getBoundingClientRect()

      return rect.top >= box.top && rect.bottom <= box.bottom
    })

  await expect.poll(inside).toBe(true)
})

test("⌘F opens the session's find from the sidebar and the top bar too", async ({ page }) => {
  await open(page)
  await find(page, "core")
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)

  await page.locator('[data-quiet="navSettings"]').focus()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(bar(page)).toBeVisible()
  await expect(field(page)).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)

  await page.locator('[data-quiet="inspectorToggle"]').focus()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(bar(page)).toBeVisible()
})

test("with a file open beside, ⌘F from the sidebar is still the session's", async ({ page }) => {
  await openFile(page)

  const fileFind = page.locator("[data-floating-overlay]").getByPlaceholder("Find")

  await page.locator('[data-quiet="navSettings"]').focus()
  await page.keyboard.press("ControlOrMeta+f")
  await expect(bar(page)).toBeVisible()
  await expect(fileFind).toHaveCount(0)
})

test("a bar opened with nothing focused and closed from its button gives the focus to its own page's composer", async ({ page }) => {
  await open(page)
  await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement : undefined)?.blur())
  await page.keyboard.press("ControlOrMeta+f")
  await expect(field(page)).toBeFocused()
  await field(page).fill("core")

  // Another conversation's composer, first in the document (a second pane).
  await page.evaluate(() => {
    const decoy = document.createElement("div")
    decoy.className = "q-page"
    decoy.innerHTML = '<div data-component="composer-editor" tabindex="0" id="decoy"></div>'
    document.body.prepend(decoy)
  })

  await bar(page).getByRole("button", { name: "Close find" }).click()
  await expect(bar(page)).toHaveCount(0)
  await expect(composer(page).last()).toBeFocused()
  expect(await page.evaluate(() => document.activeElement?.id)).not.toBe("decoy")
})

test("another pane's marks under the same name survive this bar closing", async ({ page }) => {
  await open(page)
  await find(page, "core")
  await expect(count(page)).toHaveText("1 of 3")

  // The other pane took the name over after this bar's marks were set.
  await page.evaluate(() => CSS.highlights.set("quiet-find", new Highlight()))
  await page.keyboard.press("Escape")
  await expect(bar(page)).toHaveCount(0)
  expect(await page.evaluate(() => CSS.highlights.has("quiet-find"))).toBe(true)
})

// ---- the cap, the cost of a streaming change, a session that changes under a load ----

/** Pairs whose replies are a hundred "e" each: a one-letter query matches far more than the cap. */
function manyMatches(pairs: number) {
  return Array.from({ length: pairs }, (_, index) => {
    const id = String(index).padStart(4, "0")

    const question = userMessage([userText(`Question ${index}`, { id: `prt_mq${id}` })], { id: `msg_m${id}_a`, created: 1700000000000 + index * 2000 })

    const answer = assistantMessage([textPart(`prt_mr${id}`, "e ".repeat(100).trim())], {
      id: `msg_m${id}_b`,
      parentID: question.id,
      created: 1700000001000 + index * 2000,
    })

    return [question, answer]
  }).flat()
}

test("the count stops at 10,000 and says so, only that many are marked and no more are read", async ({ page }) => {
  await page.addInitScript(() => {
    const Real = window.StaticRange

    window.findMade = 0
    window.StaticRange = class extends Real {
      constructor(init: StaticRangeInit) {
        super(init)
        window.findMade++
      }
    }
  })

  const messages = manyMatches(150)

  await setupTimeline(page, { sessionMessages: messages, pageMessages: pageMessagesFrom({ [timelineSession]: messages }) })
  await expect(page.locator("[data-turn-id]").last()).toContainText("e e e")
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await field(page).fill("e")

  await expect(count(page)).toHaveText(/^[\d,]+ of 10,000\+$/)
  await expect(bar(page).getByRole("status")).toHaveCount(0)
  await expect.poll(() => marked(page, "quiet-find").then((items) => items.length)).toBe(10_000)

  // The turns beyond the cap are not read: the ranges made are the 10,000 kept and the two thousand of the turns that were read
  // before the history came in (the conversation draws them again when it does), not every match of every turn (15,000 here, and
  // 17,000 when each turn was read in full).
  expect(await page.evaluate(() => window.findMade)).toBeLessThan(13_000)
})

test("a change in one turn changes only that turn's marks, not the whole set", async ({ page }) => {
  await page.addInitScript(() => {
    const proto = Highlight.prototype
    const { add, delete: remove, clear } = proto

    window.findCalls = { add: 0, delete: 0, clear: 0 }

    // Only the big set (every match) is counted, not the one-range set of the current match.
    proto.add = function (range) {
      if (this.size > 100) window.findCalls.add++

      return add.call(this, range)
    }

    proto.delete = function (range) {
      if (this.size > 100) window.findCalls.delete++

      return remove.call(this, range)
    }

    proto.clear = function () {
      if (this.size > 100) window.findCalls.clear++

      return clear.call(this)
    }
  })

  const messages = manyMatches(150)

  await setupTimeline(page, { sessionMessages: messages, pageMessages: pageMessagesFrom({ [timelineSession]: messages }) })
  await expect(page.locator("[data-turn-id]").last()).toContainText("e e e")
  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await field(page).fill("e")
  await expect(count(page)).toHaveText(/^[\d,]+ of 10,000\+$/)
  await expect(bar(page).getByRole("status")).toHaveCount(0)
  await expect.poll(() => marked(page, "quiet-find").then((items) => items.length)).toBe(10_000)

  await page.evaluate(() => {
    window.findCalls = { add: 0, delete: 0, clear: 0 }
  })

  // One turn near the top grows by a match.
  await page.locator("[data-turn-id]").first().evaluate((element) => element.append(document.createTextNode(" e")))
  await expect.poll(() => page.evaluate(() => window.findCalls.add)).toBeGreaterThan(0)

  const calls = await page.evaluate(() => window.findCalls)

  expect(calls.clear).toBe(0)
  expect(calls.add + calls.delete).toBeLessThan(50)
})

test("changing the session in the middle of the history load leaves the other session with no bar, no marks and no load", async ({ page }) => {
  const a = { id: "ses_find_a", title: "Session A", model: { id: "quiet-model", providerID: "opencode" } }
  const b = { id: "ses_find_b", title: "Session B", model: { id: "quiet-model", providerID: "opencode" } }
  const gate = Promise.withResolvers<void>()
  const history = longHistory().map((message) => ({ ...message, sessionID: a.id }))
  const other = userMessage([userText("A short question about the zebra", { id: "prt_b_user" })], { id: "msg_b_user" })

  await openSession(page, {
    name: "QuietFindSwitch",
    sessions: [a, b],
    provider: provider({ id: "quiet-model", name: "Quiet Model" }),
    pageMessages: pageMessagesFrom({ [a.id]: history, [b.id]: [{ ...other, sessionID: b.id }] }),
    sessionStatus: () => ({ [a.id]: { type: "idle" }, [b.id]: { type: "idle" } }),
    beforeMessagesResponse: async ({ before }) => {
      if (before) await gate.promise
    },
  })

  await composer(page).click()
  await page.keyboard.press("ControlOrMeta+f")
  await field(page).fill("zebra")
  await expect(bar(page).getByRole("status")).toHaveText("Loading earlier messages…")

  await page.getByRole("link", { name: "Session B" }).click()
  await expect(page.locator('[data-quiet="userBubble"]')).toContainText("short question")
  await expect(bar(page)).toHaveCount(0)
  await expect.poll(() => page.evaluate(() => [...CSS.highlights.keys()].filter((name) => name.startsWith("quiet-find")))).toEqual([])

  // The load of the first session finishes now; nothing of it comes into the second.
  gate.resolve()
  await find(page, "zebra")
  await expect(count(page)).toHaveText("1 of 1")
  await expect(bar(page).getByRole("status")).toHaveCount(0)
})
