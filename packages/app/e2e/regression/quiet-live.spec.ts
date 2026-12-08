import { expect, test } from "@playwright/test"
import {
  assistantMessage,
  completedAssistantInfo,
  executionFailed,
  messageUpdated,
  partDelta,
  partUpdated,
  setupTimeline,
  status,
  textPart,
  toolPart,
  userMessage,
} from "../utils/timeline"

// The live turn in Quiet, driven by the server's events: the step in progress on its own line, the steps done folded into a
// summary that opens, a test run's last lines and its count, the turn's numbers under its reply, and the end of the turn: done,
// or failed with the reason in a card. Nothing of the turn sits over the composer.

const command = "bun test test/vpn"

const read = toolPart("prt_live_read", "read", "completed", { path: "src/tunnel.ts" })

const search = toolPart("prt_live_grep", "grep", "completed", { pattern: "onConnectivityChanged", path: "src" })

const run = (state: "running" | "completed", output = "") =>
  state === "running"
    ? toolPart("prt_live_test", "shell", "running", { command }, { metadata: { shellID: "sh_live" } })
    : toolPart("prt_live_test", "shell", "completed", { command }, { output, metadata: { shellID: "sh_live", exit: 0 } })

test("a turn shows its step in progress, folds the steps done, follows a test run and ends", async ({ page }) => {
  const output = { current: "bun test v1.4.4\n(pass) tunnel > restarts the core once\n" }
  const assistant = assistantMessage([read, search, run("running")], { completed: false })

  const timeline = await setupTimeline(page, {
    messages: [userMessage(), assistant],
    shellOutput: ({ id }) => (id === "sh_live" ? output.current : undefined),
  })

  // The step in progress is the live line: its verb, then its target.
  const live = page.locator('[data-quiet="toolGroup"] .qk-live-step')
  await expect(live).toContainText("Running")
  await expect(live).toContainText(command)

  // The steps done fold into one line by kind, without a frame.
  const summary = page.locator('[data-quiet="toolSummary"]')
  await expect(summary).toHaveText(/read 1 file/i)
  await expect(summary).toContainText("1 search")
  await expect(summary).toHaveAttribute("aria-expanded", "false")

  // The test run shows its last lines and what passed so far.
  const tail = page.locator('[data-quiet="liveTail"]')
  await expect(tail).toContainText("tunnel > restarts the core once")
  output.current += "(pass) tunnel > survives 20 network switches\n"
  await expect(tail).toContainText("survives 20 network switches")
  await expect(tail).toContainText("2")

  // Nothing over the composer: what the turn does is the live line in the conversation, and its seconds and tokens count
  // under the reply being written, in the row the last reply keeps in sight.
  await expect(page.locator('[data-quiet="composerWrap"] > :not([data-quiet="composerFrame"], [data-quiet="turnPhase"])')).toHaveCount(0)
  const stats = page.locator('[data-quiet="assistant"]').last().locator('[data-quiet="replyStats"]')
  await expect(stats).toBeInViewport()
  await expect(stats).toHaveText(/^\d+ s\s*·\s*↓ \d+(\.\d)?k/)
  // A screen reader hears the phase alone, from a live region with nothing on screen: the step and its count change every
  // moment and are only shown.
  const phase = page.locator('[data-quiet="turnPhase"]')
  await expect(phase).toHaveAttribute("role", "status")
  await expect(phase).toHaveText("Working")
  await expect(phase).toHaveClass(/qk-visually-hidden/)
  await expect(page.locator('[data-quiet="composerEdge"]')).toHaveAttribute("data-active", "")
  // With nothing written, the send button is Stop while the turn runs.
  const submit = page.locator('[data-action="composer-submit"]')
  await expect(submit).toHaveAttribute("aria-label", "Stop")

  // The summary opens the list: a check on each step done, the step in progress with its spinner and its tail.
  await summary.click()
  await expect(summary).toHaveAttribute("aria-expanded", "true")
  const rows = page.locator('[data-quiet="toolRow"]')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(2)).toHaveAttribute("data-status", "running")
  await expect(rows.nth(2).locator('[data-quiet="liveTail"]')).toBeVisible()

  // The run ends, the model writes its reply word by word, and the turn is over.
  const reply = textPart("prt_live_reply", "")
  await timeline.send(partUpdated(run("completed", " 214 pass\n 0 fail\nRan 214 tests across 30 files.\n")))
  await expect(rows.nth(2)).toHaveAttribute("data-status", "done")
  await expect(rows.nth(2)).toContainText("214/214")
  await expect(page.locator('[data-quiet="liveTail"]')).toHaveCount(0)

  await timeline.send(partUpdated(reply))
  await timeline.send(partDelta(reply.id, "Fixed. The controller "))
  const text = page.locator('[data-quiet="assistant"] [data-quiet="markdown"]').last()
  await expect(text).toContainText("Fixed. The controller")
  // The first words are the first render; the words of the next delta come into a block already on screen.
  await timeline.send(partDelta(reply.id, "waits for the old core first."))
  await expect(text).toContainText("waits for the old core first.")

  // Only the words that just came in rise from a blur, with the kit's animation.
  const entering = text.locator("[data-markdown-enter]")
  await expect(entering.first()).toBeAttached()
  expect(await entering.first().evaluate((element) => getComputedStyle(element).animationName)).toBe("qk-word-in")

  await timeline.send(messageUpdated(completedAssistantInfo(assistant)))
  await timeline.send(status("idle"))
  // The turn is over: a screen reader hears how it ended, and the numbers stay under the reply, beside the copy button.
  await expect(phase).toHaveText("Done")
  await expect(stats).toBeInViewport()
  await expect(stats).toHaveText(/^\d+ s\s*·\s*↓ \d+(\.\d)?k/)
  // The tokens are words for a screen reader, not an arrow.
  await expect(stats).toContainText("tokens written")
  await expect(page.locator('[data-quiet="assistant"]').last().locator('[data-quiet="replyCopy"]')).toBeVisible()
  await expect(page.locator('[data-quiet="composerEdge"]')).not.toHaveAttribute("data-active", "")
  await expect(summary).toContainText(/Done in \d+ s/)
  // Stop gave its place back to Send, and the icon came in anew.
  await expect(submit).toHaveAttribute("aria-label", "Send")
  await expect(submit).toHaveAttribute("data-swap", "")
})

test("a turn that failed before it wrote anything shows the reason in a card, its numbers in sight without a hover", async ({ page }) => {
  const failed = assistantMessage([], { completed: false })
  const timeline = await setupTimeline(page, { messages: [userMessage(), failed] })

  await expect(page.locator('[data-quiet="turnPhase"]')).toHaveText("Working")
  await timeline.send(
    messageUpdated({ ...completedAssistantInfo(failed), error: { type: "provider.rate-limit", message: "Rate limited" } }),
  )
  await timeline.send(status("idle"))

  await expect(page.locator('[data-quiet="turnPhase"]')).toHaveText("Failed")
  const reply = page.locator('[data-quiet="assistant"]').last()
  // In place of a reply: what went wrong in a few words, then the provider's own text.
  const card = reply.locator('[data-quiet="turnError"]')
  await expect(card).toContainText("The provider's limit is reached")
  await expect(card).toContainText("Rate limited")
  await expect(reply).toHaveAttribute("data-held", "")
  const stats = reply.locator('[data-quiet="replyStats"]')
  await expect(stats).toHaveText(/^Failed\s*·\s*\d+ s\s*·\s*↓ \d+(\.\d)?k/)
  // In sight with the pointer elsewhere: the row's opacity is full.
  await page.mouse.move(0, 0)
  expect(await reply.locator('[data-quiet="replyActions"]').evaluate((row) => getComputedStyle(row).opacity)).toBe("1")
  // There is nothing to copy.
  await expect(reply.locator('[data-quiet="replyCopy"]')).toHaveCount(0)
})

// What the server wrote when a provider refused a turn before any step: no reply, only the idle marker with the error.
const refused =
  "API Error: 400 Third-party apps now draw from your extra usage, not your plan limits. Add more at claude.ai/settings/usage and keep going."

test("a turn the provider refused shows its text as it came, with the address as a link", async ({ page }) => {
  const timeline = await setupTimeline(page, { messages: [userMessage()] })

  await timeline.send(status("busy"))
  await timeline.send(executionFailed({ type: "provider.invalid-request", message: refused }))

  const card = page.locator('[data-quiet="turnError"]')
  await expect(card).toContainText("The provider refused the request")
  await expect(card).toContainText(refused)
  // The address in the text is a link to its page, as written.
  const link = card.getByRole("link", { name: "claude.ai/settings/usage" })
  await expect(link).toHaveAttribute("href", "https://claude.ai/settings/usage")
  // No response body came with it: nothing to unfold.
  await expect(card.locator(".qk-collapse")).toHaveCount(0)
  await expect(page.locator('[data-quiet="assistant"]').last().locator('[data-quiet="replyStats"]')).toHaveText(/^Failed\s*·\s*\d+ s/)
})

test("the card of a refused turn is still there when the session opens again, the whole answer folded under it", async ({ page }) => {
  const body = JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "Third-party apps now draw from your extra usage" } })

  // The session as the server stores it: the person's message, then the idle marker that carries the failure.
  const idle = {
    id: "msg_timeline_idle",
    type: "idle" as const,
    outcome: "failed" as const,
    error: { type: "provider.invalid-request", message: refused, response: { body } },
    time: { created: 1700000001500 },
  }

  await setupTimeline(page, { sessionMessages: [userMessage(), idle] })

  const card = page.locator('[data-quiet="turnError"]')
  await expect(card).toContainText(refused)
  const more = card.getByRole("button", { name: "Full response" })
  await expect(more).toHaveAttribute("aria-expanded", "false")
  await more.click()
  await expect(more).toHaveAttribute("aria-expanded", "true")
  await expect(card.locator('[data-quiet="turnErrorDetail"]')).toContainText("invalid_request_error")
})

test("a turn that just started thinks, and the composer says it can take more", async ({ page }) => {
  await setupTimeline(page, { messages: [userMessage(), assistantMessage([], { completed: false })] })

  await expect(page.locator('[data-quiet="liveLine"]')).toContainText("Thinking")
  // The seconds count from the person's message under the turn that thinks about it.
  await expect(page.locator('[data-quiet="assistant"]').last().locator('[data-quiet="replyStats"]')).toHaveText(/^\d+ s/)
  await expect(page.locator('[data-quiet="composer"]')).toContainText("Molly is working. You can keep writing")
})

test("the composer's edge breathes while a turn runs, takes a stronger line on focus, and the turn's numbers are one type", async ({
  page,
}) => {
  const assistant = assistantMessage([read], { completed: false })
  const timeline = await setupTimeline(page, { messages: [userMessage(), assistant] })

  const frame = page.locator('[data-quiet="composerFrame"]')
  const card = frame.locator('[data-component="composer"]')
  const numbers = page.locator('[data-quiet="assistant"]').last().locator('[data-quiet="replyStats"]')

  // While the turn runs, the card's edge breathes with the kit's animation.
  await expect(frame).toHaveAttribute("data-live", "")
  expect(await card.evaluate((element) => getComputedStyle(element).animationName)).toBe("qk-breath")

  // The numbers are the interface type and keep one width, so the seconds that tick do not shake the row.
  const fonts = await numbers.evaluate((row) => [...row.querySelectorAll(".qk-reply-meta")].map((part) => getComputedStyle(part).fontFamily))

  expect(new Set(fonts).size).toBe(1)
  expect(await numbers.locator(".qk-reply-meta").first().evaluate((meta) => getComputedStyle(meta).fontVariantNumeric)).toBe("tabular-nums")

  // The tokens read in thousands, as the mockup has them ("↓ 0.3k"); a screen reader hears them as words instead.
  await expect(numbers.locator(".qk-reply-meta").last().locator('[aria-hidden="true"]')).toHaveText(/^↓ \d+(\.\d)?k$/)
  await expect(numbers.locator(".qk-reply-meta").last().locator(".qk-visually-hidden")).toHaveText(/^\d+(\.\d)?k tokens written$/)

  // The turn ends: the edge stands still.
  await timeline.send(messageUpdated(completedAssistantInfo(assistant)))
  await timeline.send(status("idle"))
  await expect(frame).not.toHaveAttribute("data-live", "")
  expect(await card.evaluate((element) => getComputedStyle(element).animationName)).toBe("none")

  // With the focus in the field the edge takes a stronger line, and gives it back when the focus leaves.
  const edge = () => card.evaluate((element) => getComputedStyle(element).borderTopColor)

  const line = await card.evaluate((element) => {
    const probe = document.createElement("span")

    probe.style.color = "var(--line)"
    element.append(probe)
    const color = getComputedStyle(probe).color

    probe.remove()

    return color
  })

  const blur = () =>
    page.evaluate(() => {
      const active = document.activeElement

      if (active instanceof HTMLElement) active.blur()
    })

  await blur()
  await expect.poll(edge).toBe(line)
  await page.locator('[data-component="composer-editor"]').click()
  await expect.poll(edge).not.toBe(line)
  await blur()
  await expect.poll(edge).toBe(line)
})

test("under reduced motion the edge stands lit while a turn runs, without the pulse", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" })
  await setupTimeline(page, { messages: [userMessage(), assistantMessage([read], { completed: false })] })

  const card = page.locator('[data-quiet="composerFrame"] [data-component="composer"]')

  await expect(page.locator('[data-quiet="composerFrame"]')).toHaveAttribute("data-live", "")

  const style = await card.evaluate((element) => {
    const computed = getComputedStyle(element)

    return { animation: computed.animationName, shadow: computed.boxShadow }
  })

  expect(style.animation).toBe("none")
  expect(style.shadow).not.toBe("none")

  // Lit without the focus; the focus line still shows on the lit edge.
  const edge = () => card.evaluate((element) => getComputedStyle(element).borderTopColor)

  const color = (token: string) =>
    card.evaluate((element, value) => {
      const probe = document.createElement("span")

      probe.style.color = value
      element.append(probe)
      const resolved = getComputedStyle(probe).color

      probe.remove()

      return resolved
    }, `var(${token})`)

  await page.evaluate(() => {
    const active = document.activeElement

    if (active instanceof HTMLElement) active.blur()
  })
  await expect.poll(edge).toBe(await color("--qk-breath-line"))
  await page.locator('[data-component="composer-editor"]').click()
  await expect.poll(edge).toBe(await color("--qk-edge-focus"))
})
