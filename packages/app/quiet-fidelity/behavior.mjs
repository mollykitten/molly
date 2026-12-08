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

const text2 = async (page, selector) => (await page.locator(selector).innerText()).replace(/\s+/g, " ")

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
  expect((await page.locator('[data-quiet="toolSummary"]').innerText()) === "Done in 9 s · read 1 file · 2 searches · 1 edit", "06: the group's summary counts the steps by kind")
  expect((await page.locator('[data-quiet="toolRow"]').count()) === 4, "06: four step rows")
  expect((await page.locator('[data-quiet="diffCard"] .qk-code-line').count()) === 10, "06: ten diff lines")
  expect((await page.locator('[data-quiet="approvalActions"] button').allInnerTexts()).join("|") === "Allow once|Always for flutter test|Deny", "06: the approval card's three answers")
  expect((await page.locator('[data-quiet="approval"]').getAttribute("data-risky")) === null, "06: a plain command is not marked risky")
  expect((await page.locator('[data-quiet="inspectorToggle"]').getAttribute("aria-label")) === "Open inspector", "06: the inspector toggle is labelled")
}

{
  const page = await open("quiet-shell--inspector")
  expect((await page.locator('[data-quiet="toolSummary"]').getAttribute("aria-expanded")) === "false", "07: the summary starts collapsed")
  expect((await page.locator('[data-quiet="toolRow"]').count()) === 0, "07: a collapsed group has no rows")
  expect((await page.locator('[data-quiet="replyWait"]').innerText()).includes("Waiting for your reply"), "07: waits for the reply")
  const sections = await page.locator('[data-quiet="inspector"] > section').count()
  expect(sections === 7, `07: seven inspector sections (${sections})`)
  expect((await page.locator('[data-quiet="inspectorToggle"]').getAttribute("aria-pressed")) === "true", "07: the toggle is pressed while the inspector is open")
}

{
  const page = await open("quiet-shell--real-edit-and-test")
  await page.locator('[data-quiet="toolSummary"]').first().click()
  expect((await page.locator('[data-quiet="toolRow"]').count()) > 0, "real messages: clicking a summary expands its rows")
  expect((await page.locator('[data-quiet="shellCard"]').count()) === 0, "real messages: a step's result waits under its row")

  // An opened row leaves the selector, so always open the first closed one.
  const closed = page.locator('[data-quiet="toolRow"] > button[aria-expanded="false"]')
  while ((await closed.count()) > 0) await closed.first().click()
  expect((await page.locator('[data-quiet="shellCard"]').count()) === 1, "real messages: the shell run opens as a card")
  expect((await page.locator('[data-quiet="diffCard"]').count()) === 1, "real messages: the edit opens as a diff card")
}

{
  const page = await open("quiet-shell--real-permission")
  expect((await page.locator('[data-quiet="approval"] [data-quiet="approvalCommand"]').innerText()).includes("npm publish"), "real request: the command is on the approval card")
}

{
  const page = await open("quiet-settings--safety-interactive")
  const mode = page.locator('[role="group"][aria-label="Default permission mode"] button')
  const pressed = async (group) => (await group.evaluateAll((nodes) => nodes.find((n) => n.getAttribute("aria-pressed") === "true")?.textContent))

  expect((await pressed(mode)) === "Manual", "16: new sessions start in Manual")
  await mode.filter({ hasText: "Accept edits" }).click()
  expect((await pressed(mode)) === "Accept edits", "16: choosing Accept edits sets the default mode")
  await mode.filter({ hasText: "Bypass permissions" }).click()
  expect((await page.locator('[data-quiet="bypassConfirm"]').count()) === 1, "16: Bypass asks before it becomes the default")
  await page.locator('[data-quiet="bypassConfirm"] button').first().click()
  expect((await pressed(mode)) === "Bypass permissions", "16: choosing Bypass permissions sets the default mode")

  const network = page.locator("#sf-net, [data-quiet='networkSwitch']").first()
  await network.click()
  expect((await network.getAttribute("aria-checked")) === "false", "16: the network switch flips")

  await page.locator('button[aria-label^="Change the sandbox mode for"]').first().click()
  await page.locator('[data-quiet="classEdit"] button', { hasText: /^Ask$/ }).click()
  expect((await page.locator("tbody tr").first().innerText()).includes("Ask"), "16: a class's mode changes from the table")

  const rows = () => page.locator('[data-quiet="decisionsTable"] tbody tr').count()
  expect((await rows()) === 6, "16: six decisions with the All filter")
  await page.locator('[data-quiet="decisionsFilters"] button', { hasText: "Denied" }).click()
  expect((await rows()) === 2, "16: Denied keeps two")
  await page.locator('[data-quiet="decisionsFilters"] button', { hasText: "Escapes" }).click()
  expect((await rows()) === 1, "16: Escapes keeps one")
  expect((await page.locator('[data-quiet="trustRow"]').count()) === 0, "16: a trusted profile has no Trust row")
}

{
  // A window shorter than the page: the column scrolls and no block is squeezed into the next one.
  const page = await open("quiet-settings--safety")
  await page.setViewportSize({ width: 1440, height: 800 })
  await page.waitForTimeout(300)
  const squeezed = await page.evaluate(() =>
    [...document.querySelectorAll('[data-quiet="main"] .qk-page > *')].filter((el) => el.scrollHeight - el.clientHeight > 1).length,
  )
  expect(squeezed === 0, `16: no block is squeezed in an 800px window (${squeezed} are)`)
}

{
  const page = await open("quiet-settings--safety-untrusted")
  expect((await page.locator('[data-quiet="trustRow"]').count()) === 1, "16: an unapproved profile shows the Trust row")
  await page.locator('[data-quiet="trustRow"] button').click()
  expect((await page.locator('[data-quiet="trustRow"]').count()) === 0, "16: Trust removes the row")
}

// Settings is at the foot of the one sidebar on every screen: home, session and beside the inspector.
for (const [id, key, label] of [
  ["quiet-shell--home", "navSettings", "home"],
  ["quiet-shell--session", "navSettings", "session"],
  ["quiet-shell--inspector", "navSettings", "07 inspector"],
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

{
  const page = await open("quiet-memory--memory")
  const rows = await page
    .locator('[data-quiet="sidebar"] [data-quiet]')
    .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("data-quiet")).filter((k) => /^(newSession|nav[A-Z])/.test(k ?? "")))
  expect(
    rows.join("|") === "newSession|navInbox|navAutomations|navMemory|navKanban|navSessions|navFold|navSettings",
    `10: the one sidebar, the same as on every screen (${rows.join("|")})`,
  )
  expect((await page.locator('[data-quiet="navMemory"]').getAttribute("aria-current")) === "page", "10: Memory is the current place in the sidebar")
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
  await page.locator('[data-quiet="skillRow1"]').getByRole("button", { name: "Edit" }).click()
  await page.waitForTimeout(300)
  expect((await page.getByLabel("Text of skill flutter-test-first").inputValue()).includes("Sample text of flutter-test-first"), "10 live: Edit on a skill loads its text")
  await page.getByRole("button", { name: "Cancel" }).click()
  await page.locator('[data-quiet="skillRow2"]').getByRole("button", { name: "Open" }).click()
  await page.waitForTimeout(300)
  expect((await page.getByLabel("Text of skill acme-proxy-migration").getAttribute("readonly")) !== null, "10 live: a locked skill opens read-only")
  await page.getByRole("button", { name: "Close" }).click()
  await page.locator('[data-quiet="skillRow3"]').getByRole("button", { name: "Pin" }).click()
  await page.waitForTimeout(300)
  expect((await calls()).includes("flag"), "10 live: Pin calls flag")

  // History, snapshots, settings and the Facts tab.
  await page.getByRole("button", { name: "Restore a snapshot" }).click()
  await page.getByRole("group", { name: "Snapshots" }).getByRole("button", { name: "Restore" }).first().click()
  await page.waitForTimeout(300)
  expect((await page.evaluate(() => window.__memoryCalls.find(([name]) => name === "restore")?.[1].snapshot)) === "snap_2", "10 live: a snapshot is restored by its id")
  await page.getByRole("button", { name: "Change" }).click()
  await page.getByRole("button", { name: "Save" }).click()
  await page.waitForTimeout(300)
  expect((await page.evaluate(() => window.__memoryCalls.find(([name]) => name === "configure")?.[1].dailyTokens)) === 200000, "10 live: the review settings are sent with configure")
  await page.getByRole("button", { name: "Facts" }).click()
  expect((await page.locator("main").innerText()).includes("Builds go through fvm."), "10 live: the Facts tab lists the facts")
}

// 09: fonts, zoom and reduced motion under the Quiet block of Appearance, on a memory of their own.
{
  const page = await open("quiet-appearance--appearance-with-interface")
  const motion = page.locator('[role="group"][aria-label="Reduce motion"] button')
  expect((await motion.allInnerTexts()).join("|") === "System|On|Off", "09: reduce motion offers System, On and Off")
  expect((await motion.nth(0).getAttribute("aria-pressed")) === "true", "09: reduce motion starts on System")
  await motion.nth(2).click()
  expect((await motion.nth(2).getAttribute("aria-pressed")) === "true" && (await motion.nth(0).getAttribute("aria-pressed")) === "false", "09: choosing Off presses Off only")
  const zoom = page.locator('[data-action="settings-zoom"]')
  expect((await zoom.innerText()).includes("100%"), "09: the zoom button shows the current level")
  await zoom.click()
  expect((await page.locator('[role="listbox"][aria-label="Zoom"] [role="option"]').count()) === 6, "09: the zoom list opens with its levels")
  await page.keyboard.press("Escape")
  expect((await page.locator('[role="listbox"]').count()) === 0 && (await page.locator('[data-quiet="root"]').count()) === 1, "09: Escape closes the zoom list only")
  await zoom.click()
  await page.locator('[role="listbox"][aria-label="Zoom"] [role="option"]', { hasText: "125%" }).click()
  expect((await zoom.innerText()).includes("125%"), "09: choosing a level changes the button")
  const field = page.locator('[data-action="settings-ui-font"]')
  await field.fill("Iosevka")
  expect((await field.inputValue()) === "Iosevka", "09: the UI font field keeps what is typed")
  expect((await page.locator('[data-action^="settings-"][data-action$="-font"]').count()) === 3, "09: three font fields (UI, code, terminal)")
}

// Settings, Models: the pickers, the cap cells and the keyboard, on a page that keeps its answers in memory.
{
  const page = await open("quiet-settings-models--models-interactive")
  const role = (id) => page.locator(`tr[data-role="${id}"]`)
  const cap = (scope) => page.locator(`tr[data-cap="${scope}"]`)
  const text = async (locator) => (await locator.innerText()).replace(/\s+/g, " ")

  expect((await page.locator('[data-quiet="rolesTable"] tbody tr').count()) === 7, "Models: seven roles")

  // The story starts with nothing of OpenRouter connected: the hint leads to the key, and is gone once it is connected.
  const setup = page.locator('[data-quiet="modelsSetup"]')
  expect((await setup.count()) === 1 && (await text(setup)).includes("Connect OpenRouter"), "Models: without OpenRouter a hint on top says to connect it")
  await page.locator('[data-quiet="modelsSetupAction"]').click()
  expect((await setup.count()) === 0, "Models: the hint is gone once OpenRouter is connected")
  expect((await text(role("molly"))).startsWith("brain"), "Models: the brain is listed as 'brain'")

  await role("verifier").getByRole("button", { name: "Change the model of verifier" }).click()
  expect((await page.evaluate(() => document.activeElement?.getAttribute("role"))) === "option", "Models: opening a list puts the keyboard inside it")
  await page.getByRole("option", { name: "claude-agent/opus" }).click()
  expect((await text(role("verifier"))).includes("claude-agent/opus Your config"), "Models: picking a model writes it to your config")

  await role("verifier").getByRole("button", { name: "Change the model of verifier" }).click()
  await page.keyboard.press("Escape")
  expect((await page.getByRole("listbox").count()) === 0, "Models: Escape closes the list")
  expect((await page.locator(".qk-page").count()) === 1, "Models: Escape in a list does not leave Settings")

  await page.getByRole("button", { name: "This project" }).click()
  await role("scout").getByRole("button", { name: "Change the model of scout" }).click()
  await page.getByRole("option", { name: "openrouter/z-ai/glm-5.3", exact: true }).click()
  expect((await text(role("scout"))).includes("openrouter/z-ai/glm-5.3 Project config"), "Models: with This project chosen the write goes to the project config")

  await cap("day").getByRole("button", { name: "Change the project's cap for Today" }).click()
  await page.locator('[data-quiet="capInput"]').fill("25")
  await page.keyboard.press("Enter")
  expect((await page.locator('[data-quiet="capError"]').innerText()).includes("can only lower the cap"), "Models: a project cap above yours is refused on the page")
  await page.locator('[data-quiet="capInput"]').fill("5")
  await page.keyboard.press("Enter")
  expect((await text(cap("day"))).includes("$20 $5 $5"), "Models: a lower project cap is kept and is the one in force")
  await cap("day").getByRole("button", { name: "Change the project's cap for Today" }).click()
  await page.keyboard.press("Escape")
  expect((await page.locator('[data-quiet="capInput"]').count()) === 0 && (await page.locator(".qk-page").count()) === 1, "Models: Escape in a cap cell closes it and stays in Settings")

  await page.getByRole("button", { name: "Change the standard slot" }).click()
  const slot = await text(page.getByRole("listbox", { name: "Change the standard slot" }))
  expect(slot.includes("claude-agent/sonnet Runs on your Claude subscription"), "Models: the Claude Agent model carries the billing note the server made")
  await page.keyboard.press("Escape")

  await page.getByRole("switch", { name: "Switch without asking" }).click()
  expect((await page.getByRole("switch", { name: "Switch without asking" }).getAttribute("aria-checked")) === "true", "Models: the auto-switch changes")
  expect((await page.locator('[data-quiet="trustCommand"]').innerText()).includes("/profiles trust 9f3c1a07b2d4e865"), "Models: an unapproved profile file shows the command to type")
  expect((await page.getByRole("button", { name: /approve|trust/i }).count()) === 0, "Models: there is no button that approves it")
}

{
  const page = await open("quiet-settings-models--models-api-key")
  expect((await page.locator('[data-quiet="slotsSection"]').innerText()).includes("Runs on your Claude subscription") === false, "Models: no subscription claim when billing is an API key")
  expect((await text2(page, 'tr[data-role="advisor"]')).includes("No model"), "Models: the advisor with no model says so")
}

// A reply is markdown, rendered by the shared Markdown component under Quiet's tokens.
for (const theme of ["dark", "light"]) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, reducedMotion: "reduce" })
  const page = await context.newPage()
  const outside = []
  const errors = []

  page.on("request", (request) => {
    if (!/^(http:\/\/127\.0\.0\.1|data:|blob:|about:)/.test(request.url())) outside.push(request.url())
  })
  page.on("pageerror", (error) => errors.push(error.message))
  await prepare(page, { theme })
  await page.goto(`${base}/?id=quiet-shell--replies-markdown&globals=theme:${theme}`)
  await page.waitForSelector(".q-md [data-markdown-block] h2", { timeout: 60_000 })
  await page.waitForTimeout(800)

  const md = page.locator(".q-md").first()
  const link = md.locator("a.external-link").first()
  const shown = (await md.innerText()).replace(/\s+/g, " ")

  expect((await md.locator("h2").innerText()) === "What changed", `markdown ${theme}: a heading is a heading`)
  expect((await link.getAttribute("href")) === "https://example.com/changelog", `markdown ${theme}: a link keeps its address`)
  expect((await link.innerText()) === "the changelog", `markdown ${theme}: a link shows its text, not the markup`)
  expect(
    (await link.getAttribute("target")) === "_blank" && (await link.getAttribute("rel"))?.includes("noopener") === true,
    `markdown ${theme}: a link leaves for the system browser (the window opens none itself)`,
  )
  expect(!shown.includes("](") && !shown.includes("## ") && !shown.includes("```"), `markdown ${theme}: no markup shows as text`)
  expect((await md.locator("ol > li").count()) === 3 && (await md.locator("ul > li").count()) === 2, `markdown ${theme}: numbered and bulleted lists`)
  expect((await md.locator("blockquote").count()) === 1, `markdown ${theme}: a quote`)
  expect((await md.locator("table th").count()) === 2 && (await md.locator("table td").count()) === 4, `markdown ${theme}: a table`)
  expect((await md.locator("li > code").first().innerText()) === "updater.ts", `markdown ${theme}: inline code`)

  const code = md.locator('[data-component="markdown-code"] pre')
  const font = await code.evaluate((node) => getComputedStyle(node).fontFamily)

  expect(font.includes("JetBrains Mono") && (await code.locator("code span").count()) > 10, `markdown ${theme}: a code block is mono and highlighted`)
  expect((await md.locator("a.external-link .markdown-link-favicon").first().evaluate((node) => getComputedStyle(node).display)) === "none", `markdown ${theme}: no globe or favicon beside a link`)
  expect((await md.locator("img").count()) === 0 && outside.length === 0, `markdown ${theme}: no image, and nothing asked of the network (${outside.join(" ") || "none"})`)
  expect((await md.locator('a[href="https://images.example/latency.png"]').innerText()) === "Latency chart", `markdown ${theme}: an image in a reply is a link to it`)

  // The plain reply under it lays out as before: two paragraphs, 14px apart.
  const plain = page.locator(".q-md").nth(1).locator("p")
  const [a, b] = await plain.evaluateAll((nodes) => nodes.map((node) => node.getBoundingClientRect()))

  expect((await plain.count()) === 2 && Math.round(b.top - a.bottom) === 14, `markdown ${theme}: paragraphs sit 14px apart (${Math.round(b.top - a.bottom)})`)
  expect(errors.length === 0, `markdown ${theme}: no page errors (${errors.join(" | ") || "none"})`)
  await context.close()
}

// While it streams a cut-off fence or link never breaks the layout, and the renderer survives every delta.
{
  const context = await browser.newContext({ viewport: { width: 1440, height: 1080 }, reducedMotion: "reduce" })
  const page = await context.newPage()
  const errors = []

  page.on("pageerror", (error) => errors.push(error.message))
  await prepare(page, { theme: "dark" })
  await page.goto(`${base}/?id=quiet-shell--replies-streaming&globals=theme:dark`)
  await page.waitForSelector(".q-md [data-markdown-block]", { timeout: 60_000 })
  await page.waitForTimeout(500)
  await page.evaluate(() => document.querySelector('.q-md [data-component="markdown"]').setAttribute("data-probe", "same"))

  const settle = async () => {
    await page.waitForTimeout(500)

    return (await page.locator(".q-md").innerText()).replace(/\s+/g, " ")
  }

  expect((await page.locator('.q-md [data-component="markdown-code"]').count()) === 1, "stream: an unclosed fence is already a code block")
  expect((await settle()).includes("const a"), "stream: its code shows")

  await page.evaluate(() => window.__quietStream(1))
  expect(!(await settle()).includes("```"), "stream: the fence closing leaves no backticks")

  await page.evaluate(() => window.__quietStream(2))

  const open = await settle()

  expect(open.includes("See [the notes](http") || open.includes("See the notes"), "stream: a link cut off in its address shows as text or as a link, never as nothing")
  expect((await page.locator(".q-md pre").count()) === 1 && (await page.locator(".q-md").evaluate((node) => node.scrollWidth <= node.clientWidth + 1)), "stream: the column does not overflow")

  await page.evaluate(() => window.__quietStream(3))

  const done = await settle()

  expect(done.endsWith("for why.") && !done.includes("**"), "stream: the settled reply has no markup left")
  expect((await page.locator('.q-md a.external-link[href="https://example.com/notes"]').count()) === 1, "stream: the finished link is a link")
  expect((await page.locator('.q-md [data-component="markdown"]').first().getAttribute("data-probe")) === "same", "stream: the renderer is the same element after every delta")
  expect(errors.length === 0, `stream: no page errors (${errors.join(" | ") || "none"})`)
  await context.close()
}

// Filters beside a section's title narrow a list in place: toggle buttons, one pressed, told apart by more than color.
{
  const page = await open("quiet-kit-shell--components")
  const filters = page.locator('nav.qk-linktabs[data-variant="filters"]').first()
  const items = filters.locator("button")
  const pressed = async () => (await items.evaluateAll((nodes) => nodes.filter((n) => n.getAttribute("aria-pressed") === "true").map((n) => n.textContent)))
  const cue = async (name) => items.filter({ hasText: name }).evaluate((node) => getComputedStyle(node).textDecorationLine)

  expect((await filters.locator("a").count()) === 0 && (await items.count()) === 4, "filters: four toggle buttons, no links (they never change the address)")
  expect((await pressed()).join("|") === "All", `filters: All starts pressed (${(await pressed()).join("|")})`)
  await items.filter({ hasText: "Pinned" }).click()
  expect((await pressed()).join("|") === "Pinned", `filters: a click makes Pinned the current filter (${(await pressed()).join("|")})`)
  expect((await cue("Pinned")) === "underline" && (await cue("All")) === "none", "filters: the current one is underlined, the others are not (not by color alone)")
}

// The foot line: small muted text set a little apart from what it closes; `between` puts the link at the far end.
{
  const page = await open("quiet-kit-records--records")
  const [plain, between] = [page.locator(".qk-footline").nth(0), page.locator(".qk-footline").nth(1)]
  const style = await plain.evaluate((node) => {
    const s = getComputedStyle(node)
    const probe = document.createElement("i")
    probe.style.cssText = "position:absolute;margin-left:var(--qk-foot-pad);font-size:var(--qk-text-small)"
    node.append(probe)
    const want = getComputedStyle(probe)
    const out = { pad: s.paddingTop, wantPad: want.marginLeft, size: s.fontSize, wantSize: want.fontSize }
    probe.remove()

    return out
  })
  expect(style.pad === style.wantPad && style.size === style.wantSize, `footline: --qk-foot-pad above and small text (${JSON.stringify(style)})`)

  const bottoms = await plain.locator(":scope > *").evaluateAll((nodes) => nodes.map((n) => Math.round(n.getBoundingClientRect().bottom)))
  expect(new Set(bottoms).size === 1 && bottoms.length === 3, `footline: its three parts share one line (${bottoms.join(",")})`)

  const ends = await between.evaluate((node) => ({
    line: node.getBoundingClientRect(),
    first: node.firstElementChild.getBoundingClientRect(),
    last: node.lastElementChild.getBoundingClientRect(),
  }))
  expect(Math.abs(ends.first.left - ends.line.left) < 1 && Math.abs(ends.last.right - ends.line.right) < 1, "footline between: the summary starts the line and the link ends it")
}

// The sidebar's sections are `qk-nav-section*`: none of the page Section's styles reach them, and the page Section keeps its own.
{
  const page = await open("quiet-kit-sidebar--components")
  expect((await page.locator(".qk-nav-section").count()) >= 2 && (await page.locator(".qk-section, .qk-section-head, .qk-section-title").count()) === 0, "nav section: the sidebar's sections carry no page-section class")

  const centers = await page.locator('.qk-nav-section[data-quiet="menu"]').evaluate((node) => {
    const mid = (el) => {
      const r = el.getBoundingClientRect()

      return r.top + r.height / 2
    }

    return { toggle: mid(node.querySelector(".qk-nav-section-toggle")), dots: mid(node.querySelector(".qk-nav-section-actions")) }
  })
  expect(Math.abs(centers.toggle - centers.dots) < 0.5, `nav section: the dots center on the toggle (${centers.toggle} vs ${centers.dots})`)

  const records = await open("quiet-kit-records--records")
  const section = await records.locator(".qk-section").first().evaluate((node) => ({
    gap: getComputedStyle(node).rowGap,
    ellipsis: getComputedStyle(node.querySelector(".qk-section-title") ?? node).textOverflow,
  }))
  expect(section.gap === "6px" && section.ellipsis !== "ellipsis", `page section: keeps its 6 gap and an uncut title (${JSON.stringify(section)})`)
}

await browser.close()
process.exitCode = failures.length ? 1 : 0
console.log(failures.length ? `${failures.length} checks failed` : "all behavior checks passed")
