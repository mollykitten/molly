// Behavior of the Quiet components in a real browser, on the Lab states (the JSX of these components does not run
// under bun test's hyperscript transform, so they are checked here): the conversation, the approval card, the
// collapsible summary and the inspector.
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6417"
const browser = await chromium.launch({ channel: "chrome" })
const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const open = async (id, theme = "dark") => {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 1080 }, reducedMotion: "reduce" })).newPage()
  await prepare(page, { theme })
  await page.goto(`${base}/?id=${id}&globals=theme:${theme}`)
  await page.waitForSelector('[data-quiet="root"]', { timeout: 60_000 })
  await page.waitForTimeout(800)

  return page
}

{
  const page = await open("quiet-shell--session")
  expect((await page.locator('[data-quiet="toolSummary"]').innerText()) === "4 actions · 9 s", "06: the group's summary reads '4 actions · 9 s'")
  expect((await page.locator(".q-row--action").count()) === 4, "06: four action rows")
  expect((await page.locator(".q-diff-line").count()) === 10, "06: ten diff lines")
  expect((await page.locator(".q-approval-actions button").allInnerTexts()).join("|") === "Allow once|Always for flutter test|Deny", "06: the approval card's three answers")
  expect((await page.locator('[data-quiet="approval"]').getAttribute("data-risky")) === null, "06: a plain command is not marked risky")
  expect((await page.locator('[data-quiet="inspectorToggle"]').getAttribute("aria-label")) === "Open inspector", "06: the inspector toggle is labelled")
}

{
  const page = await open("quiet-shell--inspector")
  expect((await page.locator('[data-quiet="toolSummary"]').getAttribute("aria-expanded")) === "false", "07: the summary starts collapsed")
  expect((await page.locator(".q-row--action").count()) === 0, "07: a collapsed group has no rows")
  expect((await page.locator('[data-quiet="replyWait"]').innerText()).includes("Waiting for your reply"), "07: waits for the reply")
  const sections = await page.locator(".q-inspector > section").count()
  expect(sections === 7, `07: seven inspector sections (${sections})`)
  expect((await page.locator('[data-quiet="inspectorToggle"]').getAttribute("aria-pressed")) === "true", "07: the toggle is pressed while the inspector is open")
}

{
  const page = await open("quiet-shell--real-edit-and-test")
  await page.locator('[data-quiet="toolSummary"]').first().click()
  expect((await page.locator(".q-row--action").count()) > 0, "real messages: clicking a summary expands its rows")
  expect((await page.locator('[data-quiet="shellCard"]').count()) === 1, "real messages: the shell run is a card")
  expect((await page.locator('[data-quiet="diffCard"]').count()) === 1, "real messages: the edit is a diff card")
}

{
  const page = await open("quiet-shell--real-permission")
  expect((await page.locator('[data-quiet="approval"] .q-approval-command').innerText()).includes("npm publish"), "real request: the command is on the approval card")
}

{
  const page = await open("quiet-settings--safety-interactive")
  const mode = page.locator('[role="group"][aria-label="Sandbox mode"] button')
  const pressed = async (group) => (await group.evaluateAll((nodes) => nodes.find((n) => n.getAttribute("aria-pressed") === "true")?.textContent))

  expect((await pressed(mode)) === "Ask", "16: the sandbox starts in Ask")
  await mode.filter({ hasText: "On" }).click()
  expect((await pressed(mode)) === "On", "16: choosing On sets the mode")
  await mode.filter({ hasText: "Off" }).click()
  expect((await page.locator('[role="alertdialog"]').count()) === 1, "16: Off asks first")
  expect((await pressed(mode)) === "On", "16: the mode is unchanged while the question is open")
  await page.locator('[role="alertdialog"] button', { hasText: "Cancel" }).click()
  expect((await page.locator('[role="alertdialog"]').count()) === 0, "16: Cancel closes the question")
  await mode.filter({ hasText: "Off" }).click()
  await page.locator('[role="alertdialog"] button', { hasText: "Turn off" }).click()
  expect((await pressed(mode)) === "Off", "16: confirming turns the sandbox off")

  const network = page.locator("#sf-net, [data-quiet='networkSwitch']").first()
  await network.click()
  expect((await network.getAttribute("aria-checked")) === "false", "16: the network switch flips")

  await page.locator('button[aria-label^="Change the sandbox mode for"]').first().click()
  await page.locator(".qs-cell-edit button", { hasText: /^Ask$/ }).click()
  expect((await page.locator("tbody tr").first().innerText()).includes("Ask"), "16: a class's mode changes from the table")

  const rows = () => page.locator('[data-quiet="decisionsTable"] tbody tr').count()
  expect((await rows()) === 6, "16: six decisions with the All filter")
  await page.locator(".qs-filters a", { hasText: "Denied" }).click()
  expect((await rows()) === 2, "16: Denied keeps two")
  await page.locator(".qs-filters a", { hasText: "Escapes" }).click()
  expect((await rows()) === 1, "16: Escapes keeps one")
  expect((await page.locator(".qs-trust").count()) === 0, "16: a trusted profile has no Trust row")
}

{
  // A window shorter than the page: the column scrolls and no block is squeezed into the next one.
  const page = await open("quiet-settings--safety")
  await page.setViewportSize({ width: 1440, height: 800 })
  await page.waitForTimeout(300)
  const squeezed = await page.evaluate(() =>
    [...document.querySelectorAll('[data-quiet="main"] .qs-page > *')].filter((el) => el.scrollHeight - el.clientHeight > 1).length,
  )
  expect(squeezed === 0, `16: no block is squeezed in an 800px window (${squeezed} are)`)
}

{
  const page = await open("quiet-settings--safety-untrusted")
  expect((await page.locator(".qs-trust").count()) === 1, "16: an unapproved profile shows the Trust row")
  await page.locator(".qs-trust button").click()
  expect((await page.locator(".qs-trust").count()) === 0, "16: Trust removes the row")
}

// Settings is at the foot of every sidebar: home, session and the focus rail.
for (const [id, key, label] of [
  ["quiet-shell--home", "navSettings", "home"],
  ["quiet-shell--session", "navSettings", "session"],
  ["quiet-shell--inspector", "railSettings", "07 rail"],
]) {
  const page = await open(id)
  const box = await page.evaluate((k) => {
    const el = document.querySelector(`[data-quiet="${k}"]`)
    const nav = el?.closest("nav")
    if (!el || !nav) return undefined
    const a = el.getBoundingClientRect()
    const b = nav.getBoundingClientRect()

    return { gap: Math.round(b.bottom - a.bottom), label: el.textContent?.trim() || el.getAttribute("aria-label") }
  }, key)
  expect(!!box && box.gap <= 20, `${label}: Settings sits at the foot of the sidebar (${box?.gap}px above its edge)`)
  expect(box?.label === "Settings", `${label}: it reads Settings`)
}

await browser.close()
process.exitCode = failures.length ? 1 : 0
console.log(failures.length ? `${failures.length} checks failed` : "all behavior checks passed")
