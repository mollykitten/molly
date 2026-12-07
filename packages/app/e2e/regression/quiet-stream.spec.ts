import { expect, test, type Locator, type Page } from "@playwright/test"
import {
  assistantMessage,
  completedAssistantInfo,
  messageUpdated,
  partDelta,
  partUpdated,
  setupTimeline,
  status,
  textPart,
  userMessage,
} from "../utils/timeline"

// A reply's text in Quiet comes in at a reader's pace: a provider's burst shows a few words at a time and catches up within
// about half a second; a code fence and a table come whole, so the markdown never shows its raw marks for a frame. The turn's
// end, and reduced motion, show everything at once.

const paragraph = (index: number) =>
  `Paragraph ${index}: the controller waits for the old core to close before it starts the new one, so both never hold the socket. `

const burst =
  [1, 2, 3, 4, 5].map(paragraph).join("") +
  "\n\n```dart\nawait core?.close();\ncore = await Core.start(config);\n```\n\n" +
  "| file | change |\n|---|---|\n| lib/vpn/tunnel_controller.dart | waits for close() |\n| test/vpn/tunnel_test.dart | 20 switches |\n\n" +
  [6, 7, 8, 9, 10].map(paragraph).join("")

// The burst's last sentence, to its end: the reveal is measured to the burst's very tail.
const last = paragraph(10).trim()

type Sample = { at: number; length: number; raw: boolean; pre: number; table: number }

declare global {
  interface Window {
    __streamSamples?: Sample[]
  }
}

/** Records the reply block on every frame from now on: its text's length, raw markdown marks, code blocks and tables. */
async function sample(page: Page) {
  await page.evaluate(() => {
    const samples: Sample[] = []
    const start = performance.now()
    window.__streamSamples = samples

    const frame = () => {
      const block = [...document.querySelectorAll('[data-quiet="assistant"] [data-quiet="markdown"]')].at(-1)
      const text = block?.textContent ?? ""

      samples.push({
        at: performance.now() - start,
        length: text.length,
        raw: /```|\|\s*-{3}/.test(text),
        pre: block?.querySelectorAll("pre").length ?? 0,
        table: block?.querySelectorAll("table").length ?? 0,
      })
      requestAnimationFrame(frame)
    }

    requestAnimationFrame(frame)
  })
}

const samples = (page: Page) => page.evaluate(() => window.__streamSamples ?? [])

async function streaming(page: Page) {
  const assistant = assistantMessage([], { completed: false })
  const timeline = await setupTimeline(page, { messages: [userMessage(), assistant] })
  const reply = textPart("prt_stream_reply", "")

  await timeline.send(partUpdated(reply))
  await timeline.send(partDelta(reply.id, "Found it. "))

  const text: Locator = page.locator('[data-quiet="assistant"] [data-quiet="markdown"]').last()
  await expect(text).toContainText("Found it.")

  return { timeline, assistant, reply, text }
}

test("a burst of text comes in a few words at a time, catches up within a second, and never shows raw markdown", async ({ page }) => {
  const { timeline, reply, text } = await streaming(page)

  await sample(page)
  await timeline.send(partDelta(reply.id, burst))
  await expect(text).toContainText(last)

  const seen = await samples(page)
  const full = seen.at(-1)!.length
  const growing = seen.filter((item) => item.length > seen[0].length && item.length < full)
  const first = seen.find((item) => item.length > seen[0].length)!
  const whole = seen.find((item) => item.length === full)!

  // From the first new word on screen to the whole burst, up to its last word: about half a second, never much over one.
  expect(whole.at - first.at).toBeLessThan(1200)

  // Not at once: the text went through many lengths on its way.
  expect(new Set(growing.map((item) => item.length)).size).toBeGreaterThan(8)
  // No frame showed a fence's backticks or a table's divider as text, and a code block or table once there stayed.
  expect(seen.filter((item) => item.raw)).toEqual([])

  for (let index = 1; index < seen.length; index++) {
    expect(seen[index].pre).toBeGreaterThanOrEqual(seen[index - 1].pre)
    expect(seen[index].table).toBeGreaterThanOrEqual(seen[index - 1].table)
  }

  expect(seen.at(-1)!.pre).toBe(1)
  expect(seen.at(-1)!.table).toBe(1)

  // The words that come in still rise from a blur, with the kit's animation.
  const entering = text.locator("[data-markdown-enter]")
  await expect(entering.first()).toBeAttached()
  expect(await entering.first().evaluate((element) => getComputedStyle(element).animationName)).toBe("qk-word-in")
})

test("the turn's end shows the rest of the reply at once", async ({ page }) => {
  const { timeline, assistant, reply, text } = await streaming(page)

  await timeline.send(partDelta(reply.id, burst))
  await timeline.send(messageUpdated(completedAssistantInfo(assistant)))
  await timeline.send(status("idle"))
  // Far sooner than the reveal would take: the end does not wait for the pace.
  await expect(text).toContainText("20 switches", { timeout: 250 })
  await expect(text).toContainText(last, { timeout: 250 })
})

test("under reduced motion a burst shows at once", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  const { timeline, reply, text } = await streaming(page)

  await sample(page)
  await timeline.send(partDelta(reply.id, burst))
  await expect(text).toContainText(last)

  const seen = await samples(page)
  const lengths = new Set(seen.map((item) => item.length))

  // The text before the burst, the burst while it renders, and the whole: nothing in between.
  expect(lengths.size).toBeLessThanOrEqual(3)
})
