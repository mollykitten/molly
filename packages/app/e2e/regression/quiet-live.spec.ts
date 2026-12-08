import { expect, test } from "@playwright/test"
import {
  assistantMessage,
  completedAssistantInfo,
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
// summary that opens, a test run's last lines and its count, the line over the composer, and the end of the turn.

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

  // Over the composer: what the turn does now, and the key that stops it; the composer's edge runs.
  const turn = page.locator('[data-quiet="turnStatus"]')
  await expect(turn).toContainText(`Running ${command}`)
  // A screen reader hears the phase alone: the step and its count change every moment and are only shown.
  await expect(turn.getByRole("status")).toHaveText("Working")
  // Escape stops the turn from the composer's field, and the line names the key only while it does.
  await page.locator('[data-component="composer-editor"]').click()
  await expect(turn.locator("kbd")).toHaveText("Esc")
  // In shell mode Escape leaves the mode and stops nothing, so the line does not name the key; back to a message, it does.
  await page.locator('[data-component="composer-editor"]').pressSequentially("!")
  await expect(page.locator('[data-component="composer-scroll"]')).toContainText("Enter shell command")
  await expect(turn.locator("kbd")).toHaveCount(0)
  await page.keyboard.press("Backspace")
  await expect(turn.locator("kbd")).toHaveText("Esc")
  await expect(page.locator('[data-quiet="composerEdge"]')).toHaveAttribute("data-active", "")
  // With nothing written, the send button is Stop while the turn runs.
  const submit = page.locator('[data-action="composer-submit"]')
  await expect(submit).toHaveAttribute("aria-label", "Stop")

  // The summary opens the list: a check on each step done, the step in progress with its spinner and its tail.
  await summary.click()
  await expect(summary).toHaveAttribute("aria-expanded", "true")
  await expect(turn.locator("kbd")).toHaveCount(0)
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
  // The turn is over: the line leaves the composer, and a screen reader still hears how it ended.
  await expect(turn.getByRole("status")).toHaveText("Done")
  await expect(turn.locator(".qk-turn-action")).toHaveCount(0)
  await expect(turn).not.toBeVisible()
  // Its numbers are under the reply, beside the copy button, in the row the last reply keeps in sight.
  const stats = page.locator('[data-quiet="assistant"]').last().locator('[data-quiet="replyStats"]')
  await expect(stats).toBeVisible()
  // The line over the composer left, and the conversation that followed its end still shows the row.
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

test("a turn that failed before it wrote anything says so under the person's message, without a hover", async ({ page }) => {
  const failed = assistantMessage([], { completed: false })
  const timeline = await setupTimeline(page, { messages: [userMessage(), failed] })

  await expect(page.locator('[data-quiet="turnStatus"] .qk-turn-action')).toHaveCount(1)
  await timeline.send(
    messageUpdated({ ...completedAssistantInfo(failed), error: { type: "provider.rate-limit", message: "Rate limited" } }),
  )
  await timeline.send(status("idle"))

  // Nothing over the composer, and the reply's row is in sight on its own: no error card in the conversation says it failed.
  const turn = page.locator('[data-quiet="turnStatus"]')
  await expect(turn.getByRole("status")).toHaveText("Failed")
  await expect(turn.locator(".qk-turn-action")).toHaveCount(0)
  const reply = page.locator('[data-quiet="assistant"]').last()
  await expect(reply).toHaveAttribute("data-held", "")
  const stats = reply.locator('[data-quiet="replyStats"]')
  await expect(stats).toHaveText(/^Failed\s*·\s*\d+ s\s*·\s*↓ \d+(\.\d)?k/)
  // In sight with the pointer elsewhere: the row's opacity is full.
  await page.mouse.move(0, 0)
  expect(await reply.locator('[data-quiet="replyActions"]').evaluate((row) => getComputedStyle(row).opacity)).toBe("1")
  // There is nothing to copy.
  await expect(reply.locator('[data-quiet="replyCopy"]')).toHaveCount(0)
})

test("a turn that just started thinks, and the composer says it can take more", async ({ page }) => {
  await setupTimeline(page, { messages: [userMessage(), assistantMessage([], { completed: false })] })

  await expect(page.locator('[data-quiet="liveLine"]')).toContainText("Thinking")
  await expect(page.locator('[data-quiet="turnStatus"]')).toContainText("Thinking")
  await expect(page.locator('[data-quiet="composer"]')).toContainText("Molly is working. You can keep writing")
})

test("the composer's edge breathes while a turn runs, takes a stronger line on focus, and the line over it is one type", async ({
  page,
}) => {
  const assistant = assistantMessage([read], { completed: false })
  const timeline = await setupTimeline(page, { messages: [userMessage(), assistant] })

  const frame = page.locator('[data-quiet="composerFrame"]')
  const card = frame.locator('[data-component="composer"]')
  const turn = page.locator('[data-quiet="turnStatus"]')

  // While the turn runs, the card's edge breathes with the kit's animation.
  await expect(frame).toHaveAttribute("data-live", "")
  expect(await card.evaluate((element) => getComputedStyle(element).animationName)).toBe("qk-breath")

  // The whole line is the interface type: the numbers keep one width, and only code, paths and commands are mono.
  const fonts = await turn.evaluate((line) =>
    [...line.querySelectorAll(".qk-turn-action, .qk-turn-meta")].map((part) => getComputedStyle(part).fontFamily),
  )

  expect(new Set(fonts).size).toBe(1)
  expect(await turn.locator(".qk-turn-meta").first().evaluate((meta) => getComputedStyle(meta).fontVariantNumeric)).toBe(
    "tabular-nums",
  )

  // The tokens read in thousands, as the mockup has them ("↓ 0.3k"); a screen reader hears them as words instead.
  await expect(turn.locator(".qk-turn-meta").last().locator('[aria-hidden="true"]')).toHaveText(/^↓ \d+(\.\d)?k$/)
  await expect(turn.locator(".qk-turn-meta").last().locator(".qk-visually-hidden")).toHaveText(/^\d+(\.\d)?k tokens written$/)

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
