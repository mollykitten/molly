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

await browser.close()
process.exitCode = failures.length ? 1 : 0
console.log(failures.length ? `${failures.length} checks failed` : "all behavior checks passed")
