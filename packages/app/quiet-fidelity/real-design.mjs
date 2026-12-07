// Drives Design mode in the REAL app (a beta-channel build, which opens a debugging port) with the scripted model of
// packages/plugin-design/script/demo-model.ts, in both schemes: chooses the Design agent, lets the panel open, comments on
// the canvas, turns the comment into a chip, sends it, waits for the agent's reply in the thread, and takes screenshots.
// Then it compares the sizes that do not depend on content with the artboard (the app's tab strip sits above the panel,
// so positions are not compared).
//
//   CDP=http://127.0.0.1:19466 OUT=<dir> node real-design.mjs
//
// Start the model and the app as packages/plugin-design/script/demo-model.ts and README.md say (isolated directories).
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "@playwright/test"

const here = dirname(fileURLToPath(import.meta.url))
const out = process.env.OUT ?? join(here, "out", "real-design")
mkdirSync(out, { recursive: true })

const browser = await chromium.connectOverCDP(process.env.CDP ?? "http://127.0.0.1:19466")
const page = browser.contexts()[0].pages()[0]
const cdp = await page.context().newCDPSession(page)
const resize = () => cdp.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
await resize()

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const shot = (name) => page.screenshot({ path: join(out, `${name}.png`) })
const viewer = () => page.frames().find((frame) => frame.url().includes("/c/"))
const until = async (check, what, ms = 20000) => {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const value = await Promise.resolve().then(check).catch(() => undefined)
    if (value) return value
    await page.waitForTimeout(250)
  }
  throw new Error(`timed out: ${what}`)
}

const boxes = () =>
  page.evaluate(() => {
    const result = {}
    for (const el of document.querySelectorAll("[data-quiet]")) {
      const r = el.getBoundingClientRect()
      result[el.dataset.quiet] = { x: r.x, y: r.y, w: r.width, h: r.height }
    }
    return result
  })

async function start(scheme) {
  await page.evaluate((scheme) => {
    localStorage.setItem("opencode-theme-id", "quiet")
    localStorage.setItem("opencode-color-scheme", scheme)
  }, scheme)
  await page.reload()
  await resize()
  await page.waitForTimeout(5000)
  // The app restores the open session after a reload; from the start screen, open the session the script made.
  if (!(await page.getByRole("button", { name: "Kanban" }).count())) {
    await page.getByText(/Untitled|Landing hero/).first().click({ timeout: 15000 })
    await page.waitForTimeout(2500)
  }
}

const rows = []
const reference = (scheme) => JSON.parse(readFileSync(join(here, "reference", `design.${scheme}.json`), "utf8")).boxes

for (const scheme of ["dark", "light"]) {
  console.log(`-- real app, Quiet ${scheme}`)
  await start(scheme)

  // 1. Choosing the Design agent opens the panel.
  const already = await page.locator('[data-quiet="designPanel"]').count()
  if (!already) {
    await page.getByRole("button", { name: "Choose agent" }).click()
    await page.waitForTimeout(500)
    await page.locator("text=Design").last().click()
  }
  await until(() => page.locator('[data-quiet="designPanel"]').count(), "the Design panel opens")
  expect(true, `${scheme}: choosing the Design agent opened the panel`)

  // 2. The viewer loads and reports its boards to the panel.
  await until(() => viewer() && viewer().evaluate(() => !!window.DesignViewer?.state?.data), "the viewer shows the canvas")
  // The board picker is the kit's Select: its list opens under the trigger.
  await until(() => page.locator('[data-quiet="designBoard"]').count(), "the panel has a board picker")
  await page.locator('[data-quiet="designBoard"]').click()
  await until(() => page.locator('[role="listbox"] [role="option"]').count(), "the panel lists the boards")
  const options = await page.locator('[role="listbox"] [role="option"]').allTextContents()
  await page.keyboard.press("Escape")
  expect(options.length >= 1, `${scheme}: the board picker lists the canvas's boards (${options.join(", ")})`)
  await page.waitForTimeout(800)
  await shot(`${scheme}-1-panel`)

  // 3. A comment: comment mode, a click on the artboard, the text, Enter.
  if (scheme === "dark") {
    const frame = viewer()
    await frame.evaluate(() => window.DesignViewer.fitAll())
    await page.waitForTimeout(600)
    await frame.click("#kc-comment-toggle")
    const box = await frame.evaluate(() => {
      const board = document.querySelector(".kc-board, [data-board], .kc-section")
      const r = (board ?? document.querySelector("#kc-stage")).getBoundingClientRect()
      return { x: r.x + r.width / 2, y: r.y + r.height / 3 }
    })
    const at = await page.evaluate(([x, y]) => {
      const iframe = document.querySelector('iframe[title="Design canvas"]').getBoundingClientRect()
      return [iframe.x + x, iframe.y + y]
    }, [box.x, box.y])
    await page.mouse.click(at[0], at[1])
    await until(() => frame.locator("#kc-composer-text").isVisible(), "the comment box opens")
    await frame.fill("#kc-composer-text", "Make the title bigger")
    await frame.press("#kc-composer-text", "Enter")
    await until(() => page.locator('[data-quiet="designComment1"]').count(), "the comment shows in the column")
    expect(true, "dark: the comment appears in the column as not sent")
    await shot("dark-2-comment")

    // 4. "Send to agent" puts a chip in the composer; nothing is sent yet.
    const before = await page.evaluate(() => document.querySelectorAll('[data-component="session-turn"], [data-slot="session-turn"]').length)
    await page.locator('[data-quiet="designSend"]').click()
    await until(() => page.locator('[data-component="attachment-card"]').count(), "the chip appears in the composer")
    const chip = (await page.locator('[data-component="attachment-card"]').first().innerText()).replace(/\s+/g, " ")
    expect(/Main|Spring|menu/i.test(chip) || chip.length > 0, `dark: the composer holds a chip for the comment (${chip})`)
    await page.waitForTimeout(1200)
    const status = await page.locator(".qk-comment-head .qk-comment-status").first().innerText()
    expect(/not sent/i.test(status), `dark: the comment is still "Not sent" until the user sends (${status})`)
    await shot("dark-3-chip")
    void before

    // 5. The user presses send; the scripted model answers with design_resolve; the thread shows the reply.
    await page.locator('[data-action="composer-submit"]').click()
    await until(() => page.locator(".qk-comment-reply").count(), "the agent's reply shows in the thread", 60000)
    const reply = await page.locator(".qk-comment-reply").first().innerText()
    expect(/Raised the contrast/.test(reply), `dark: the agent's reply is in the comment thread (${reply})`)
    expect(/resolved/i.test(await page.locator(".qk-comment-head .qk-comment-status").first().innerText()), "dark: the thread is resolved")
    await shot("dark-4-reply")
  }

  // 6. Sizes that do not depend on content, against the artboard.
  const real = await boxes()
  const ref = reference(scheme)
  for (const [key, axes] of Object.entries({ designHeader: ["h"], designTitle: ["w", "h"], designBoard: ["h"], designSide: ["w"], designTweaksTitle: ["h"], designCommentsTitle: ["h"], composer: ["w"] })) {
    if (!real[key]) {
      expect(false, `${scheme}: ${key} exists`)
      continue
    }
    const delta = Math.max(...axes.map((axis) => Math.abs(real[key][axis] - ref[key][axis])))
    rows.push({ scheme, key, real: real[key], ref: ref[key], delta })
    expect(delta <= 4, `${scheme}: ${key} within 4px of the artboard (${axes.map((axis) => `${axis} ${real[key][axis].toFixed(1)} vs ${ref[key][axis].toFixed(1)}`).join(", ")})`)
  }
  await shot(`${scheme}-5-final`)
}

writeFileSync(
  join(out, "real-deltas.md"),
  [
    "| scheme | box | app w,h | mockup w,h | max delta |",
    "| --- | --- | --- | --- | --- |",
    ...rows.map((row) => `| ${row.scheme} | ${row.key} | ${row.real.w.toFixed(1)}, ${row.real.h.toFixed(1)} | ${row.ref.w.toFixed(1)}, ${row.ref.h.toFixed(1)} | ${row.delta.toFixed(1)} |`),
  ].join("\n") + "\n",
)
await browser.close()
console.log(failures.length ? `${failures.length} checks failed` : "all checks passed")
process.exitCode = failures.length ? 1 : 0
