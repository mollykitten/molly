import { expect, test, type Page } from "@playwright/test"
import { pageMessagesFrom, provider } from "../utils/app"
import {
  assistantMessage,
  partDelta,
  partUpdated,
  setupTimeline,
  shell,
  textPart,
  userMessage,
  userText,
  type TimelineMessage,
} from "../utils/timeline"
import { openSession } from "../utils/workspace"

// A long session opens at its end with its newest page. Scrolling up loads the older ones, and the line the reader is
// on does not move: not when a page lands, not while its markdown renders, not while a reply streams below.

const PAGE = 20

const filler = "The controller waits for the old core to close before it starts the new one. ".repeat(3)

/**
 * `exchanges` questions, each answered in `steps` messages: a run of one turn that a page boundary cuts in the middle.
 * Every message carries its own marker, so a test finds the same line again whatever node draws it.
 */
function conversation(exchanges: number, steps: number, first = 0): TimelineMessage[] {
  return Array.from({ length: exchanges }, (_, index) => {
    const exchange = first + index
    const tag = String(exchange).padStart(3, "0")
    const asked = `msg_0${tag}_0`

    return [
      userMessage([userText(`Question ${tag}`, { id: `prt_${asked}` })], { id: asked, created: 1690000000000 + exchange * 1000 }),
      ...Array.from({ length: steps }, (_, step) => {
        const id = `msg_0${tag}_${step + 1}`

        return assistantMessage([textPart(`prt_${id}`, `Answer ${tag}.${step}: ${filler}`)], {
          id,
          parentID: asked,
          created: 1690000000000 + exchange * 1000 + step + 1,
        })
      }),
    ]
  }).flat()
}

/** One question answered by tool calls alone, a message each: one group of steps, longer than several pages. */
function toolRun(steps: number): TimelineMessage[] {
  const asked = "msg_0000_0000"

  return [
    userMessage([userText("Question 000", { id: `prt_${asked}` })], { id: asked, created: 1690000000000 }),
    ...Array.from({ length: steps }, (_, step) => {
      const id = `msg_0000_${String(step + 1).padStart(4, "0")}`

      return assistantMessage([shell(`tool_${id}`, "completed", "ok", `echo 000.${step}`)], {
        id,
        parentID: asked,
        created: 1690000000000 + step + 1,
      })
    }),
  ]
}

type Options = {
  /** Messages a page holds, whatever the client asks for. */
  page?: number
  /** Holds or fails the answer to a request for an older page. */
  older?: () => Promise<void>
}

async function open(page: Page, history: TimelineMessage[], options: Options = {}) {
  const older: string[] = []

  const timeline = await setupTimeline(page, {
    messages: history,
    pageMessages: (_sessionID, limit, before) => {
      const end = before ? history.findIndex((message) => message.id === before) : history.length
      const start = Math.max(0, end - (options.page ?? Math.min(limit, PAGE)))

      return { items: history.slice(start, end), cursor: start > 0 ? history[start].id : undefined }
    },
    onMessages: (request) => {
      if (request.before && request.phase === "start") older.push(request.before)
    },
    beforeMessagesResponse: async (request) => {
      if (request.before) await options.older?.()
    },
  })

  return { timeline, older }
}

const scroller = (page: Page) => page.locator(".q-scroll")

/** Waits until nothing loads and the column stops changing: the pages are in and their markdown has rendered. */
async function settled(page: Page, older: readonly string[]) {
  const state = async () => `${older.length}:${await scroller(page).evaluate((element) => element.scrollHeight)}`

  await expect
    .poll(
      async () => {
        const before = await state()
        await page.waitForTimeout(700)

        return (await state()) === before
      },
      { timeout: 20_000 },
    )
    .toBe(true)
}

declare global {
  interface Window {
    __places?: (number | null)[]
  }
}

const scrollTo = (page: Page, top: number) => scroller(page).evaluate((element, top) => (element.scrollTop = top), top)

/** What a test reads by: a paragraph of an answer, or a step's row, and the marker that names it. */
const LINES = '[data-quiet="markdown"] p, [data-quiet="toolRow"]'

const MARKER = /Answer \d{3}\.\d+:|echo \d{3}\.\d+/

/** The marker of the first such line that starts inside the view, and where it sits there. */
function reading(page: Page) {
  return scroller(page).evaluate(
    (element, { lines, marker }) => {
      const box = element.getBoundingClientRect()

      for (const line of element.querySelectorAll(lines)) {
        const rect = line.getBoundingClientRect()
        const found = line.textContent?.match(new RegExp(marker))?.[0]

        if (found && rect.top >= box.top && rect.top < box.bottom) return { marker: found, top: rect.top - box.top }
      }

      throw new Error("No marked line starts inside the view")
    },
    { lines: LINES, marker: MARKER.source },
  )
}

/** Records on every frame where the marked line sits, or null while it is not on the page. */
async function watch(page: Page, marker: string) {
  await scroller(page).evaluate(
    (element, { lines, pattern, marker }) => {
      const seen: (number | null)[] = []
      window.__places = seen

      const frame = () => {
        const line = [...element.querySelectorAll(lines)].find(
          (item) => item.textContent?.match(new RegExp(pattern))?.[0] === marker,
        )

        seen.push(line ? line.getBoundingClientRect().top - element.getBoundingClientRect().top : null)
        requestAnimationFrame(frame)
      }

      requestAnimationFrame(frame)
    },
    { lines: LINES, pattern: MARKER.source, marker },
  )
}

/** How far the watched line ever was from where it was read; Infinity when a frame did not have it at all. */
async function moved(page: Page, from: number) {
  const places = await page.evaluate(() => window.__places ?? [])

  return Math.max(...places.map((place) => (place === null ? Infinity : Math.abs(place - from))))
}

function gate() {
  const held = Promise.withResolvers<void>()

  return { wait: () => held.promise, release: () => held.resolve() }
}

test("scrolling to the top loads the older page and the line being read stays put", async ({ page }) => {
  const history = conversation(29, 6)
  const hold = gate()
  let holding = false
  const { older } = await open(page, history, { older: () => (holding ? hold.wait() : Promise.resolve()) })

  await settled(page, older)
  const loaded = await page.locator('[data-quiet="userBubble"]').count()
  const before = older.length

  holding = true
  await scrollTo(page, 0)
  await expect.poll(() => older.length).toBe(before + 1)

  const place = await reading(page)
  await watch(page, place.marker)
  hold.release()

  await expect.poll(() => page.locator('[data-quiet="userBubble"]').count()).toBeGreaterThan(loaded)
  await settled(page, older)

  expect(await moved(page, place.top)).toBeLessThanOrEqual(2)
  // One scroll to the top, one page: the reader is far from the new top, so nothing chains.
  expect(older.length).toBe(before + 1)
})

test("scrolling up again and again reaches the first message", async ({ page }) => {
  const history = conversation(29, 6)
  const { older } = await open(page, history)
  const first = page.locator('[data-quiet="userBubble"]', { hasText: "Question 000" })

  for (let turn = 0; turn < 15; turn++) {
    await settled(page, older)

    if (await first.count()) break
    await scrollTo(page, 0)
    await page.waitForTimeout(200)
  }

  await expect(first).toBeAttached()
  await expect(page.locator('[data-quiet="userBubble"]')).toHaveCount(29)
  // Every message once: no page is asked for twice.
  expect(new Set(older).size).toBe(older.length)
})

test("a turn longer than several pages keeps the line being read while its start loads", async ({ page }) => {
  // Longer than what the page loads on its own to find the start of the turn it opens on.
  const history = conversation(1, 200)
  const { older } = await open(page, history)

  await settled(page, older)
  await expect(page.locator('[data-quiet="userBubble"]')).toHaveCount(0)
  const before = older.length
  await scrollTo(page, 150)
  await expect.poll(() => older.length).toBe(before + 1)
  const place = await reading(page)
  await watch(page, place.marker)
  await settled(page, older)

  expect(await moved(page, place.top)).toBeLessThanOrEqual(2)
  expect(older.length).toBe(before + 1)
})

test("a reply streaming below does not move the reader while an older page loads", async ({ page }) => {
  const reply = assistantMessage([], { completed: false })
  const history = [...conversation(29, 6), userMessage(), reply]
  const hold = gate()
  let holding = false
  const { timeline, older } = await open(page, history, { older: () => (holding ? hold.wait() : Promise.resolve()) })
  const text = textPart("prt_history_reply", "")

  await timeline.send(partUpdated(text))
  await timeline.send(partDelta(text.id, "Reading the logs. "))
  await settled(page, older)
  const loaded = await page.locator('[data-quiet="userBubble"]').count()
  const before = older.length

  holding = true
  await scrollTo(page, 0)
  await expect.poll(() => older.length).toBe(before + 1)
  const place = await reading(page)
  await watch(page, place.marker)

  await timeline.send(partDelta(text.id, `${filler}\n\n`.repeat(6)))
  hold.release()
  await timeline.send(partDelta(text.id, `${filler}\n\n`.repeat(6)))
  await expect.poll(() => page.locator('[data-quiet="userBubble"]').count()).toBeGreaterThan(loaded)
  await settled(page, older)

  expect(await moved(page, place.top)).toBeLessThanOrEqual(2)
  expect(older.length).toBe(before + 1)
})

test("pages too short to fill the screen load until it is filled, and the end stays in view", async ({ page }) => {
  const history = conversation(40, 1)
  const { older } = await open(page, history, { page: 2 })

  await expect
    .poll(() => scroller(page).evaluate((element) => element.scrollHeight - element.clientHeight))
    .toBeGreaterThan(1)
  await settled(page, older)

  const gap = await scroller(page).evaluate((element) => element.scrollHeight - element.clientHeight - element.scrollTop)
  expect(gap).toBeLessThanOrEqual(2)
  // It stops once the screen is full instead of walking the whole history.
  expect(older.length).toBeLessThan(20)
})

test("a page that overflows by a few lines still loads older messages at the top", async ({ page }) => {
  const history = conversation(29, 6)
  const { older } = await open(page, history, { page: 6 })
  await settled(page, older)

  // Make the view just short of the content, so the reader is "at the end" wherever they are.
  const overflow = await scroller(page).evaluate((element) => element.scrollHeight - element.clientHeight)
  const viewport = page.viewportSize()!
  await page.setViewportSize({ width: viewport.width, height: viewport.height + overflow - 60 })
  await settled(page, older)
  const before = older.length

  await scrollTo(page, 0)
  await expect.poll(() => older.length).toBeGreaterThan(before)
})

test("a failed page is not asked for again until the reader scrolls", async ({ page }) => {
  const history = conversation(29, 6)
  let failing = false

  const { older } = await open(page, history, {
    older: async () => {
      if (failing) throw new Error("The server is down")
    },
  })

  await settled(page, older)
  const before = older.length
  const loaded = await page.locator('[data-quiet="userBubble"]').count()

  failing = true
  await scrollTo(page, 0)
  await expect.poll(() => older.length).toBe(before + 1)

  // Past the cooldown after a failure, with the reader still at the top: no request of its own.
  await page.waitForTimeout(4000)
  expect(older.length).toBe(before + 1)

  failing = false
  await scrollTo(page, 100)
  await expect.poll(() => older.length).toBe(before + 2)
  await expect.poll(() => page.locator('[data-quiet="userBubble"]').count()).toBeGreaterThan(loaded)
})

test("an open group of tool calls that a page extends stays open with its rows in place", async ({ page }) => {
  // Text after the run fills the screen: a closed group is one line, and history would load until there is more.
  const history = [...toolRun(200), ...conversation(2, 6, 1)]
  const { older } = await open(page, history)
  await settled(page, older)

  const summary = page.locator('[data-quiet="toolSummary"]')
  await summary.click()
  await expect(summary).toHaveAttribute("aria-expanded", "true")
  await settled(page, older)
  const rows = await page.locator('[data-quiet="toolRow"]').count()
  const before = older.length

  await scrollTo(page, 150)
  await expect.poll(() => older.length).toBe(before + 1)
  const place = await reading(page)
  await watch(page, place.marker)

  await expect.poll(() => page.locator('[data-quiet="toolRow"]').count()).toBeGreaterThan(rows)
  await settled(page, older)
  await expect(summary).toHaveAttribute("aria-expanded", "true")
  expect(await moved(page, place.top)).toBeLessThanOrEqual(2)
  expect(older.length).toBe(before + 1)
})

test("a failed page in a view too short to scroll waits for the reader's wheel", async ({ page }) => {
  let failing = true

  const { older } = await open(page, conversation(40, 1), {
    page: 2,
    older: async () => {
      if (failing) throw new Error("The server is down")
    },
  })

  await expect.poll(() => older.length).toBe(1)
  await page.waitForTimeout(5000)
  expect(older.length).toBe(1)

  failing = false
  await scroller(page).hover()
  await page.mouse.wheel(0, -200)
  await expect.poll(() => older.length).toBeGreaterThan(1)
})

test("a conversation that is off screen loads nothing", async ({ page }) => {
  const { older } = await open(page, conversation(29, 6))
  await settled(page, older)
  const before = older.length

  await page.locator('[data-slot="session-chat-panel"]').evaluate((element) => (element.style.display = "none"))
  await page.waitForTimeout(2000)

  expect(older.length).toBe(before)
})

test("the wheel moves the view by what it was turned, over an open command whose output was scrolled", async ({ page }) => {
  const output = Array.from({ length: 200 }, (_, line) => `line ${line}`).join("\n")

  const history = [
    ...conversation(10, 1),
    userMessage([userText("Run it", { id: "prt_run" })], { id: "msg_0010_0" }),
    assistantMessage([shell("tool_run", "completed", output, "cat log")], { id: "msg_0010_1", parentID: "msg_0010_0" }),
    ...conversation(10, 1, 11),
  ]

  const { older } = await open(page, history, { page: history.length })
  await settled(page, older)
  await page.locator('[data-quiet="toolSummary"]').click()
  await page.locator('[data-quiet="toolRow"]').getByRole("button", { expanded: false }).click()

  const card = page.locator('[data-quiet="shellCard"]')
  await card.evaluate((element) => element.scrollIntoView({ block: "start" }))
  await card.locator("pre").hover()
  await page.mouse.wheel(0, 120)
  await expect.poll(() => card.locator("pre").evaluate((element) => element.scrollTop)).toBeGreaterThan(0)

  const top = () => scroller(page).evaluate((element) => element.scrollTop)
  const box = (await scroller(page).boundingBox())!
  // Beside the column, so the wheel goes to the conversation and not to the output.
  await page.mouse.move(box.x + 8, box.y + box.height / 2)
  const from = await top()

  await page.mouse.wheel(0, -300)
  await expect.poll(top).toBe(from - 300)
  await page.mouse.wheel(0, 150)
  await expect.poll(top).toBe(from - 150)
  await page.waitForTimeout(500)
  expect(await top()).toBe(from - 150)
  expect(older).toEqual([])
})

/** Where the find's current match is drawn, and whether it is in view. */
const currentMatch = (page: Page) =>
  page.evaluate(() => {
    const item = Array.from(CSS.highlights.get("quiet-find-current") ?? []).find((range) => range instanceof StaticRange)
    const view = document.querySelector(".q-scroll")

    if (!item || !view) return undefined

    const range = new Range()
    range.setStart(item.startContainer, item.startOffset)
    range.setEnd(item.endContainer, item.endOffset)

    const rect = range.getBoundingClientRect()
    const box = view.getBoundingClientRect()

    return { text: range.toString(), inView: rect.top >= box.top && rect.bottom <= box.bottom }
  })

test("a search begun while an older page loads finds the whole history, and its match stays in view", async ({ page }) => {
  const held = Promise.withResolvers<void>()
  const history = conversation(50, 1)
  const { older } = await open(page, history, { older: () => held.promise })

  // The reader is at the top and a page is on its way when the search asks for everything.
  await scroller(page).hover()
  await page.mouse.wheel(0, -20_000)
  await expect.poll(() => older.length).toBe(1)

  await page.keyboard.press("ControlOrMeta+f")

  const bar = page.getByRole("search", { name: "Find in session" })
  await bar.getByRole("textbox").fill("Question 0")
  await expect(bar.locator(".qk-find-count")).toContainText("+")
  held.resolve()

  // Every question is found once, though both loads brought messages in.
  await expect(bar.locator(".qk-find-count")).toHaveText(/^\d+ of 50$/)
  await settled(page, older)
  expect(await currentMatch(page)).toEqual({ text: "Question 0", inView: true })

  // To the very first message and round to the last: neither the place held for the reader nor the end pulls the view away.
  await bar.getByRole("textbox").fill("Question 000")
  await expect(bar.locator(".qk-find-count")).toHaveText("1 of 1")
  await page.keyboard.press("Enter")
  await settled(page, older)
  expect(await currentMatch(page)).toEqual({ text: "Question 000", inView: true })

  await bar.getByRole("textbox").fill("Question 049")
  await expect(bar.locator(".qk-find-count")).toHaveText("1 of 1")
  await page.keyboard.press("Enter")
  await settled(page, older)
  expect(await currentMatch(page)).toEqual({ text: "Question 049", inView: true })
})

test("a search whose match is already at the end leaves the end followed", async ({ page }) => {
  const reply = assistantMessage([], { completed: false })
  const history = [...conversation(12, 1), userMessage(), reply]
  const { timeline, older } = await open(page, history)
  const text = textPart("prt_history_reply", "")

  await timeline.send(partUpdated(text))
  await timeline.send(partDelta(text.id, "Reading the zebra logs. "))
  await settled(page, older)

  const fromEnd = () =>
    scroller(page).evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)

  expect(await fromEnd()).toBeLessThanOrEqual(2)

  await page.keyboard.press("ControlOrMeta+f")
  const bar = page.getByRole("search", { name: "Find in session" })
  await bar.getByRole("textbox").fill("zebra")
  await expect(bar.locator(".qk-find-count")).toHaveText("1 of 1")
  // The view is as far down as it goes, so the jump moves nothing and no scroll event tells the reader where they are.
  await page.keyboard.press("Enter")
  await page.keyboard.press("Escape")
  await expect(bar).toHaveCount(0)

  await timeline.send(partDelta(text.id, `\n\n${filler}`.repeat(12)))
  await settled(page, older)
  expect(await fromEnd()).toBeLessThanOrEqual(2)
})

test("the bar does not cover a match in the first message, and opening and closing it moves no line", async ({ page }) => {
  const { older } = await open(page, conversation(50, 1))
  const bar = page.getByRole("search", { name: "Find in session" })

  await settled(page, older)
  await scroller(page).hover()
  await page.mouse.wheel(0, -700)
  await settled(page, older)

  const place = await reading(page)
  await watch(page, place.marker)
  await page.keyboard.press("ControlOrMeta+f")
  await expect(bar).toBeVisible()
  await settled(page, older)
  await page.keyboard.press("Escape")
  await expect(bar).toHaveCount(0)
  await settled(page, older)
  expect(await moved(page, place.top)).toBeLessThanOrEqual(2)

  await page.keyboard.press("ControlOrMeta+f")
  await bar.getByRole("textbox").fill("Question 000")
  await expect(bar.locator(".qk-find-count")).toHaveText("1 of 1")
  await settled(page, older)

  const covered = await bar.evaluate((element) => {
    const item = Array.from(CSS.highlights.get("quiet-find-current") ?? []).find((range) => range instanceof StaticRange)!
    const range = new Range()
    range.setStart(item.startContainer, item.startOffset)
    range.setEnd(item.endContainer, item.endOffset)

    return element.getBoundingClientRect().bottom - range.getBoundingClientRect().top
  })

  // Nothing is above the first message to scroll to, so the conversation makes room for the bar.
  expect(covered).toBeLessThanOrEqual(0)
})

const fromEnd = (page: Page) =>
  scroller(page).evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)

test("an older page that lands before the scroll event of a move to the end does not take the reader off it", async ({ page }) => {
  const { older } = await open(page, conversation(12, 1))

  await settled(page, older)
  expect(await fromEnd(page)).toBeLessThanOrEqual(2)

  // The order the race has: the end grows, the view is taken to it, and the page above is in before its scroll event.
  await scroller(page).evaluate((element) => {
    const column = element.querySelector("[data-quiet='column']")!

    const block = (height: number) => {
      const box = document.createElement("div")
      box.style.flex = "none"
      box.style.height = `${height}px`

      return box
    }

    column.append(block(50))
    element.scrollTo({ top: element.scrollHeight })
    column.prepend(block(1000))
  })
  await settled(page, older)
  expect(await fromEnd(page)).toBeLessThanOrEqual(2)
})

test("a session opened after one that was scrolled up is at its own end", async ({ page }) => {
  const model = { id: "quiet-model", providerID: "opencode" }
  const a = { id: "ses_history_a", title: "Session A", model }
  const b = { id: "ses_history_b", title: "Session B", model }
  const of = (sessionID: string, first: number) => conversation(15, 1, first).map((message) => ({ ...message, sessionID }))

  await openSession(page, {
    name: "QuietHistorySwitch",
    sessions: [a, b],
    provider: provider({ id: "quiet-model", name: "Quiet Model" }),
    pageMessages: pageMessagesFrom({ [a.id]: of(a.id, 100), [b.id]: of(b.id, 200) }),
    sessionStatus: () => ({ [a.id]: { type: "idle" }, [b.id]: { type: "idle" } }),
  })

  const shows = (text: string) => expect(page.locator('[data-quiet="userBubble"]', { hasText: text })).toBeAttached()

  // Both are loaded once, so the second look at one finds it there and the conversation's body stays.
  await shows("Question 114")
  await page.getByRole("link", { name: "Session B" }).click()
  await shows("Question 214")
  await page.getByRole("link", { name: "Session A" }).click()
  await shows("Question 114")
  await settled(page, [])
  await scroller(page).hover()
  await page.mouse.wheel(0, -900)
  await settled(page, [])
  expect(await fromEnd(page)).toBeGreaterThan(500)

  await page.getByRole("link", { name: "Session B" }).click()
  await shows("Question 214")
  await settled(page, [])
  expect(await fromEnd(page)).toBeLessThanOrEqual(2)
})
