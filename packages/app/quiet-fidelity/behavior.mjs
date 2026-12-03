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
  const page = await open("quiet-memory--memory")
  const rail = await page.locator('nav[aria-label="Navigation"] button').evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label")))
  expect(rail.join("|") === "New session|Sessions|Memory|Inbox|Automations", `10: the rail has the mockup's five buttons (${rail.join("|")})`)
  expect((await page.locator('nav button[aria-current="page"]').getAttribute("aria-label")) === "Memory", "10: Memory is the current page in the rail")
  expect((await page.locator('[role="group"] button[aria-pressed="true"]').innerText()) === "Skills", "10: the Skills tab is pressed")
  expect((await page.locator("article").count()) === 2, "10: two waiting cards")
  expect((await page.locator('[data-quiet^="skillRow"]').count()) === 5, "10: five skill rows")
  expect((await page.locator('[data-quiet^="historyRow"]').count()) === 5, "10: five history rows")
  await page.keyboard.press("Tab")
  const focused = await page.evaluate(() => document.activeElement?.tagName)
  expect(focused === "BUTTON" || focused === "A", "10: Tab reaches a button or a link")
}

{
  const page = await open("quiet-memory--live")
  const calls = () => page.evaluate(() => window.__memoryCalls.map(([name]) => name).join(","))
  const count = (selector) => page.locator(selector).count()
  expect((await count("article")) === 2, "10 live: the learner's two waiting candidates are cards")
  expect((await count('[data-quiet^="skillRow"]')) === 4, "10 live: four skills, one rolled back")
  expect(!(await page.locator("main").innerText()).includes("fewer tokens"), "10 live: no token saving is invented")

  // Edit on a card is a textarea that survives a change event and saves without approving.
  await page.locator("article").first().getByRole("button", { name: "Edit" }).click()
  const field = page.getByLabel("Text of android-netswitch-race")
  await field.fill("A new lesson.")
  await field.focus()
  await page.evaluate(() => window.__memoryEmit())
  await page.waitForTimeout(450)
  expect((await field.inputValue()) === "A new lesson." && (await page.evaluate(() => document.activeElement?.tagName)) === "TEXTAREA", "10 live: a change event keeps the open editor, its text and its focus")
  await page.locator("article").first().getByRole("button", { name: "Save" }).click()
  await page.waitForTimeout(300)
  expect((await calls()).includes("edit") && !(await calls()).includes("decide"), "10 live: Save calls edit and does not decide")

  // Remember approves; a refusal is one warning line and the card stays.
  await page.locator("article").first().getByRole("button", { name: "Remember" }).click()
  await page.waitForTimeout(400)
  expect((await count("article")) === 1, "10 live: Remember approves the card away")
  await page.locator("article").first().getByRole("button", { name: "Forget" }).click()
  await page.waitForTimeout(400)
  expect((await page.locator("article").first().innerText()).includes("The candidate changed since it was staged."), "10 live: a refusal shows as one line on its card")
  expect((await count("article")) === 1 && (await page.locator('[role="alert"]').count()) === 0, "10 live: the card stays and no alert box opens")

  // Skills: Edit loads the text, Open on a locked one is read-only, Pin calls flag.
  await page.locator('[data-quiet="skillRow1"]').getByRole("link", { name: "Edit" }).click()
  await page.waitForTimeout(300)
  expect((await page.getByLabel("Text of skill flutter-test-first").inputValue()).includes("Sample text of flutter-test-first"), "10 live: Edit on a skill loads its text")
  await page.getByRole("button", { name: "Cancel" }).click()
  await page.locator('[data-quiet="skillRow2"]').getByRole("link", { name: "Open" }).click()
  await page.waitForTimeout(300)
  expect((await page.getByLabel("Text of skill sing-box-migration").getAttribute("readonly")) !== null, "10 live: a locked skill opens read-only")
  await page.getByRole("button", { name: "Close" }).click()
  await page.locator('[data-quiet="skillRow3"]').getByRole("link", { name: "Pin" }).click()
  await page.waitForTimeout(300)
  expect((await calls()).includes("flag"), "10 live: Pin calls flag")

  // History, snapshots, settings and the Facts tab.
  await page.getByRole("link", { name: "Restore a snapshot" }).click()
  await page.getByRole("group", { name: "Snapshots" }).getByRole("link", { name: "Restore" }).first().click()
  await page.waitForTimeout(300)
  expect((await page.evaluate(() => window.__memoryCalls.find(([name]) => name === "restore")?.[1].snapshot)) === "snap_2", "10 live: a snapshot is restored by its id")
  await page.getByRole("link", { name: "Change" }).click()
  await page.getByRole("button", { name: "Save" }).click()
  await page.waitForTimeout(300)
  expect((await page.evaluate(() => window.__memoryCalls.find(([name]) => name === "configure")?.[1].dailyTokens)) === 200000, "10 live: the review settings are sent with configure")
  await page.getByRole("button", { name: "Facts" }).click()
  expect((await page.locator("main").innerText()).includes("Builds go through fvm."), "10 live: the Facts tab lists the facts")
}

await browser.close()
process.exitCode = failures.length ? 1 : 0
console.log(failures.length ? `${failures.length} checks failed` : "all behavior checks passed")
