import { expect, test, type Locator, type Page } from "@playwright/test"
import { fakeSidebar } from "../utils/sidebar"
import {
  assistantMessage,
  directory,
  partDelta,
  partUpdated,
  session,
  sessionID,
  setupTimeline,
  textPart,
  title,
  userMessage,
  userText,
  type TimelineMessage,
} from "../utils/timeline"

// A search result in the sidebar is a link to one message. The session opens on that message, not on its end: the history
// is paged in until the message is there, the end stops being followed, and a scroll of the person's own calls it off.

const PAGE = 20

const filler = "The controller waits for the old core to close before it starts the new one. ".repeat(3)

/** `exchanges` questions, each answered in `steps` messages: a run of one turn, whose id is its first message's. */
function conversation(exchanges: number, steps: number): TimelineMessage[] {
  return Array.from({ length: exchanges }, (_, exchange) => {
    const tag = String(exchange).padStart(3, "0")
    const asked = `msg_0${tag}_0`

    return [
      userMessage([userText(`Question ${tag}`, { id: `prt_${asked}` })], { id: asked, created: 1690000000000 + exchange * 1000 }),
      ...Array.from({ length: steps }, (_, step) => {
        const id = `msg_0${tag}_${step + 1}`

        return assistantMessage([textPart(`prt_${id}`, `Answer ${tag}.${step + 1}: ${filler}`)], {
          id,
          parentID: asked,
          created: 1690000000000 + exchange * 1000 + step + 1,
        })
      }),
    ]
  }).flat()
}

/** What the search finds: one word per target, so each query gives one row that links to one message. */
const LINKS = {
  oldQuestion: { word: "walrus", messageID: "msg_0003_0" },
  oldReply: { word: "otter", messageID: "msg_0003_4" },
  loadedReply: { word: "badger", messageID: "msg_0027_2" },
  beforeAll: { word: "lynx", messageID: "msg_0000" },
  goneLoaded: { word: "marten", messageID: "msg_0027_9" },
  goneOlder: { word: "stoat", messageID: "msg_0003_9" },
}

const OTHER = "ses_message_link_other"

/** A result in the other session: its message is in `elsewhere()`. */
const OTHER_LINK = { word: "heron", messageID: "msg_z0005_0" }

type Options = {
  /** Holds the answer to a request for an older page. */
  older?: () => Promise<void>
  history?: TimelineMessage[]
  /** What the other session holds: nothing unless a test needs it. */
  other?: TimelineMessage[]
}

async function open(page: Page, options: Options = {}) {
  const history = options.history ?? conversation(29, 6)
  const older: string[] = []

  const sidebar = fakeSidebar({
    titles: { [sessionID]: title, [OTHER]: "Other session" },
    directories: { [sessionID]: directory, [OTHER]: directory },
    transcripts: {
      [sessionID]: Object.values(LINKS).map((link) => ({ messageID: link.messageID, text: `${link.word} is here` })),
      [OTHER]: [{ messageID: OTHER_LINK.messageID, text: `${OTHER_LINK.word} is here` }],
    },
  })

  const timeline = await setupTimeline(page, {
    messages: history,
    sessions: [session(), session({ id: OTHER, title: "Other session" })],
    rpc: sidebar.rpc,
    pageMessages: (id, limit, before) => {
      if (id !== sessionID) return { items: options.other ?? [] }
      const end = before ? history.findIndex((message) => message.id === before) : history.length
      const start = Math.max(0, end - Math.min(limit, PAGE))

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

const question = (page: Page, tag: string) => page.locator('[data-quiet="userBubble"]', { hasText: `Question ${tag}` })

const answer = (page: Page, tag: string) => page.locator('[data-quiet="markdown"]', { hasText: `Answer ${tag}:` })

async function follow(page: Page, link: { word: string }) {
  await page.locator('[data-quiet="sidebarSearch"] input').fill(link.word)
  const result = page.locator('[data-quiet="searchResult"]')
  await expect(result).toHaveCount(1)
  await expect(result).toContainText(link.word)
  await result.click()
}

/** Waits until nothing loads and the column stops changing: the pages are in and their markdown has rendered. */
async function settled(page: Page, older: readonly string[]) {
  const state = async () =>
    `${older.length}:${await scroller(page).evaluate((element) => `${element.scrollHeight}:${element.scrollTop}`)}`

  let before = ""

  // Longer apart than the reader holds a message: two looks alike say that is over too.
  await expect
    .poll(
      async () => {
        const now = await state()
        const same = now === before
        before = now

        return same
      },
      { intervals: [1200], timeout: 30_000 },
    )
    .toBe(true)
}

/** The first line of the target is what is drawn there: inside the conversation's view, with no panel over it. */
const inView = (target: Locator) =>
  target.evaluate((element) => {
    const view = element.closest(".q-scroll")!.getBoundingClientRect()
    const composer = document.querySelector('[data-quiet="composerWrap"]')!.getBoundingClientRect()
    const rect = element.getBoundingClientRect()
    const at = { x: rect.left + 8, y: rect.top + 8 }
    const hit = document.elementFromPoint(at.x, at.y)

    return at.y >= view.top && at.y < Math.min(view.bottom, composer.top) && !!hit && element.contains(hit)
  })

const fromEnd = (page: Page) =>
  scroller(page).evaluate((element) => element.scrollHeight - element.scrollTop - element.clientHeight)

function gate() {
  const held = Promise.withResolvers<void>()

  return { wait: () => held.promise, release: () => held.resolve() }
}

test("a result on an older page loads the history up to it and shows it", async ({ page }) => {
  const { older } = await open(page)
  await settled(page, older)

  await follow(page, LINKS.oldQuestion)

  await expect(question(page, "003")).toBeAttached()
  await settled(page, older)
  expect(await inView(question(page, "003"))).toBe(true)
  // Every page once, and none past what was needed.
  expect(new Set(older).size).toBe(older.length)
  expect(await question(page, "000").count()).toBe(0)
})

test("a result inside a reply shows that message, not the start of its turn", async ({ page }) => {
  const { older } = await open(page)
  await settled(page, older)

  await follow(page, LINKS.oldReply)

  await expect(answer(page, "003.4")).toBeAttached()
  await settled(page, older)
  expect(await inView(answer(page, "003.4"))).toBe(true)
})

test("a result that is already loaded scrolls to it without loading more", async ({ page }) => {
  const { older } = await open(page)
  await settled(page, older)
  const before = older.length
  await expect(answer(page, "027.2")).toBeAttached()

  await follow(page, LINKS.loadedReply)

  await expect.poll(() => inView(answer(page, "027.2"))).toBe(true)
  await settled(page, older)
  expect(await inView(answer(page, "027.2"))).toBe(true)
  expect(older.length).toBe(before)
})

test("the same result clicked again goes back to it", async ({ page }) => {
  const { older } = await open(page)
  await settled(page, older)

  await follow(page, LINKS.oldReply)
  await expect(answer(page, "003.4")).toBeAttached()
  await settled(page, older)

  await scroller(page).hover()
  await page.mouse.wheel(0, 2_000)
  await settled(page, older)
  expect(await inView(answer(page, "003.4"))).toBe(false)

  await page.locator('[data-quiet="searchResult"]').click()

  await expect.poll(() => inView(answer(page, "003.4"))).toBe(true)
  await settled(page, older)
  expect(await inView(answer(page, "003.4"))).toBe(true)
})

test("after the jump a reply streaming below does not pull the view to the end", async ({ page }) => {
  const reply = assistantMessage([], { completed: false })
  const { timeline, older } = await open(page, { history: [...conversation(29, 6), userMessage(), reply] })
  const text = textPart("prt_link_reply", "")

  await timeline.send(partUpdated(text))
  await timeline.send(partDelta(text.id, "Reading the logs. "))
  await settled(page, older)

  await follow(page, LINKS.oldQuestion)
  await expect(question(page, "003")).toBeAttached()
  await settled(page, older)
  await timeline.send(partDelta(text.id, `${filler}\n\n`.repeat(8)))
  await settled(page, older)

  expect(await inView(question(page, "003"))).toBe(true)
})

test("a result of a session that is not open opens it on the message", async ({ page }) => {
  const { older } = await open(page)
  await settled(page, older)
  await page.locator('[data-quiet="sessionList"]').getByRole("link", { name: "Other session" }).click()
  await expect(page.locator('[data-quiet="userBubble"]')).toHaveCount(0)

  await follow(page, LINKS.oldReply)

  await expect(answer(page, "003.4")).toBeAttached()
  await settled(page, older)
  expect(await inView(answer(page, "003.4"))).toBe(true)
})

const elsewhere = () =>
  conversation(12, 3).map((message) => ({ ...message, id: message.id.replace("msg_", "msg_z") }))

/** Opens a session from the sidebar's list, which a search in its field hides. */
async function openSession(page: Page, name: string) {
  await page.locator('[data-quiet="sidebarSearch"] input').fill("")
  await page.locator('[data-quiet="sessionList"]').getByRole("link", { name }).click()
}

test("another session opened after a jump is at its own end", async ({ page }) => {
  const { older } = await open(page, { other: elsewhere() })
  await settled(page, older)
  // Seen once, so it is there at once the second time, in the same body.
  await openSession(page, "Other session")
  await expect(question(page, "011")).toBeAttached()
  await openSession(page, title)
  await expect(question(page, "028")).toBeAttached()
  await settled(page, older)

  await follow(page, LINKS.oldQuestion)
  await expect(question(page, "003")).toBeAttached()
  await settled(page, older)
  await openSession(page, "Other session")

  await expect(question(page, "011")).toBeAttached()
  await settled(page, older)
  expect(await fromEnd(page)).toBeLessThanOrEqual(2)
})

test("another session opened while the history still loads is at its own end", async ({ page }) => {
  const hold = gate()
  let holding = false

  const { older } = await open(page, {
    other: elsewhere(),
    older: () => (holding ? hold.wait() : Promise.resolve()),
  })

  await settled(page, older)
  await openSession(page, "Other session")
  await expect(question(page, "011")).toBeAttached()
  await openSession(page, title)
  await expect(question(page, "028")).toBeAttached()
  await settled(page, older)
  const before = older.length

  holding = true
  await follow(page, LINKS.oldQuestion)
  await expect.poll(() => older.length).toBe(before + 1)
  await openSession(page, "Other session")
  await expect(question(page, "011")).toBeAttached()
  holding = false
  hold.release()
  await settled(page, older)

  expect(await fromEnd(page)).toBeLessThanOrEqual(2)
})

test("a result of another session clicked while the history still loads is shown there", async ({ page }) => {
  const hold = gate()
  let holding = false

  const { older } = await open(page, {
    other: elsewhere(),
    older: () => (holding ? hold.wait() : Promise.resolve()),
  })

  await settled(page, older)
  // Seen once, so its body is still mounted when the link takes the window back to it.
  await openSession(page, "Other session")
  await expect(question(page, "011")).toBeAttached()
  await openSession(page, title)
  await expect(question(page, "028")).toBeAttached()
  await settled(page, older)
  const before = older.length

  holding = true
  await follow(page, LINKS.oldQuestion)
  await expect.poll(() => older.length).toBe(before + 1)
  await follow(page, OTHER_LINK)
  await expect(question(page, "005")).toBeAttached()
  holding = false
  hold.release()

  await settled(page, older)
  expect(page.url()).toContain(`#message-${OTHER_LINK.messageID}`)
  expect(await inView(question(page, "005"))).toBe(true)
})

/** Runs a command of the session from the palette. */
async function run(page: Page, name: RegExp) {
  await page.keyboard.press("ControlOrMeta+Shift+P")
  const palette = page.getByRole("dialog")
  await palette.getByRole("combobox").fill(name.source.replace("^", ""))
  await palette.getByRole("option", { name }).click()
  await expect(palette).toHaveCount(0)
}

test("previous and next message step from a reply a result chose", async ({ page }) => {
  const { older } = await open(page)
  await settled(page, older)

  await follow(page, LINKS.oldReply)
  await expect(answer(page, "003.4")).toBeAttached()
  await settled(page, older)

  await run(page, /^Previous message/)
  await expect.poll(() => inView(question(page, "003"))).toBe(true)
  await run(page, /^Next message/)
  await expect.poll(() => inView(question(page, "004"))).toBe(true)
})

test("previous message keeps walking back when the last prompt is already on screen at the end", async ({ page }) => {
  const { older } = await openStreaming(page)

  await run(page, /^Previous message/)
  await settled(page, older)
  await run(page, /^Previous message/)

  await expect.poll(() => inView(question(page, "028"))).toBe(true)
})

test("another result clicked while the history still loads is the one that is shown", async ({ page }) => {
  const hold = gate()
  let holding = false
  const { older } = await open(page, { older: () => (holding ? hold.wait() : Promise.resolve()) })

  await settled(page, older)
  const before = older.length

  holding = true
  await follow(page, LINKS.oldQuestion)
  await expect.poll(() => older.length).toBe(before + 1)
  await follow(page, LINKS.oldReply)
  await expect.poll(() => page.url()).toContain(`#message-${LINKS.oldReply.messageID}`)
  holding = false
  hold.release()

  await expect(answer(page, "003.4")).toBeAttached()
  await settled(page, older)
  expect(await inView(answer(page, "003.4"))).toBe(true)
  expect(page.url()).toContain(`#message-${LINKS.oldReply.messageID}`)
})

/** A session with a reply being written at its end, to see afterwards whether the end is still followed. */
async function openStreaming(page: Page) {
  const reply = assistantMessage([], { completed: false })
  const { timeline, older } = await open(page, { history: [...conversation(29, 6), userMessage(), reply] })
  const text = textPart("prt_link_reply", "")

  await timeline.send(partUpdated(text))
  await timeline.send(partDelta(text.id, "Reading the logs. "))
  await settled(page, older)

  return {
    older,
    /** Grows the reply and answers how far from the end the view is after. */
    grow: async () => {
      await timeline.send(partDelta(text.id, `${filler}\n\n`.repeat(8)))
      await settled(page, older)

      return fromEnd(page)
    },
  }
}

test("a result for a message gone from among the loaded ones asks for nothing and stays at the end", async ({ page }) => {
  const { older, grow } = await openStreaming(page)
  const before = older.length

  // Newer than the oldest loaded message, and not among them: no older page can hold it.
  await follow(page, LINKS.goneLoaded)

  await expect.poll(() => page.url()).not.toContain("#message-")
  await settled(page, older)
  expect(older.length).toBe(before)
  expect(await fromEnd(page)).toBeLessThanOrEqual(2)
  expect(await grow()).toBeLessThanOrEqual(2)
})

// Gone from an older page, the search ends at the page it would have been on; older than everything, at the first one.
for (const [name, link, reached] of [
  ["gone from an older page", LINKS.goneOlder, "004"],
  ["older than the whole history", LINKS.beforeAll, "000"],
] as const) {
  test(`a result ${name} is paged toward once and leaves the reader at the end`, async ({ page }) => {
    const { older, grow } = await openStreaming(page)

    await follow(page, link)

    await expect(question(page, reached)).toBeAttached({ timeout: 20_000 })
    await expect.poll(() => page.url()).not.toContain("#message-")
    await settled(page, older)
    // Every page once, and nothing after the answer is known.
    expect(new Set(older).size).toBe(older.length)
    expect(await question(page, "000").count()).toBe(reached === "000" ? 1 : 0)
    expect(await fromEnd(page)).toBeLessThanOrEqual(2)
    expect(await grow()).toBeLessThanOrEqual(2)
  })
}

test("a scroll of the person's own while the history loads calls the jump off", async ({ page }) => {
  const hold = gate()
  let holding = false
  const { older } = await open(page, { older: () => (holding ? hold.wait() : Promise.resolve()) })
  await settled(page, older)
  const before = older.length

  holding = true
  await follow(page, LINKS.oldQuestion)
  await expect.poll(() => older.length).toBe(before + 1)

  await scroller(page).hover()
  await page.mouse.wheel(0, -300)
  await expect.poll(() => fromEnd(page)).toBeGreaterThan(200)
  await expect.poll(() => page.url()).not.toContain("#message-")
  holding = false
  hold.release()
  await settled(page, older)

  // The page that was on its way lands, and nothing asks for the next one.
  expect(older.length).toBe(before + 1)
  expect(await question(page, "003").count()).toBe(0)
})
