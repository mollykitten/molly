import { expect, test, type Page } from "@playwright/test"
import {
  assistantMessage,
  partDelta,
  partUpdated,
  setupTimeline,
  textPart,
  userMessage,
  userText,
  type TimelineMessage,
} from "../utils/timeline"

// A long session opens at its end with its newest page. Scrolling up loads the older ones, and the line the reader is
// on does not move: not when a page lands, not while its markdown renders, not while a reply streams below.

const PAGE = 20

const filler = "The controller waits for the old core to close before it starts the new one. ".repeat(3)

/**
 * `exchanges` questions, each answered in `steps` messages: a run of one turn that a page boundary cuts in the middle.
 * Every message carries its own marker, so a test finds the same line again whatever node draws it.
 */
function conversation(exchanges: number, steps: number): TimelineMessage[] {
  return Array.from({ length: exchanges }, (_, exchange) => {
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

/** The marker of the first answer that starts inside the view, and where it sits there. */
function reading(page: Page) {
  return scroller(page).evaluate((element) => {
    const box = element.getBoundingClientRect()

    for (const paragraph of element.querySelectorAll('[data-quiet="markdown"] p')) {
      const rect = paragraph.getBoundingClientRect()
      const marker = paragraph.textContent?.match(/^Answer \d{3}\.\d+:/)?.[0]

      if (marker && rect.top >= box.top && rect.top < box.bottom) return { marker, top: rect.top - box.top }
    }

    throw new Error("No answer starts inside the view")
  })
}

/** Records on every frame where the marked line sits, or null while it is not on the page. */
async function watch(page: Page, marker: string) {
  await scroller(page).evaluate((element, marker) => {
    const seen: (number | null)[] = []
    window.__places = seen

    const frame = () => {
      const line = [...element.querySelectorAll('[data-quiet="markdown"] p')].find((item) => item.textContent?.startsWith(marker))
      seen.push(line ? line.getBoundingClientRect().top - element.getBoundingClientRect().top : null)
      requestAnimationFrame(frame)
    }

    requestAnimationFrame(frame)
  }, marker)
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
  const { older } = await open(page, history, { older: () => (holding ? hold.wait() : Promise.resolve()) })
  let holding = false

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
