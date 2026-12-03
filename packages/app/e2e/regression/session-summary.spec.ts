import { expect, test } from "@playwright/test"
import { SERVER, holdRoute, seed, sessionHref } from "../utils/app"
import { mockOpenCodeServer } from "../utils/mock-server"
import { fixture, mockStressTimeline, pageMessages } from "../utils/session-fixture"
import { openSession } from "../utils/workspace"

const cors = { "access-control-allow-origin": "*" }

test("the summary always shows services under a static, icon-free heading", async ({ page }) => {
  await openSession(page, {
    name: "SummaryDisclosure",
    seed: { settings: { sessionSummary: { projectExpanded: true, serverExpanded: false } } },
  })
  const trigger = page.getByRole("button", { name: "Session details", exact: true })
  const summary = page.getByRole("dialog", { name: "Session details", exact: true })
  await trigger.click()
  const server = summary.getByRole("heading", { name: "Extensions", exact: true })
  await expect(server).toBeVisible()
  await expect(server.locator("svg")).toHaveCount(0)
  await expect(summary.getByRole("button", { name: "Extensions", exact: true })).toHaveCount(0)
  await expect(summary).not.toContainText("SummaryDisclosure")
  await expect(summary.getByRole("button", { name: "MCP", exact: true })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(summary).toBeHidden()
  await page.reload()
  await trigger.click()
  await expect(server).toBeVisible()
  await expect(summary.getByRole("button", { name: "MCP", exact: true })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath("summary-static-heading.png"), animations: "disabled" })
})

test("MCP rows toggle once per action and keep sign-in, errors, and management available", async ({ page }) => {
  await mockStressTimeline(page, {
    mcp: [
      { name: "figma", status: { status: "connected" } },
      { name: "linear", status: { status: "needs_auth" }, integrationID: "linear-oauth" },
      { name: "playwright", status: { status: "failed", error: "Connection refused" } },
      { name: "waiting", status: { status: "pending" } },
      { name: "off", status: { status: "disabled" } },
    ],
  })
  const writes: string[] = []
  page.on("request", (request) => {
    const url = new URL(request.url())

    if (request.method() === "POST" && url.pathname.startsWith("/api/experimental/mcp/")) writes.push(url.pathname)
  })
  await page.goto(sessionHref(fixture.targetID))
  await page.getByRole("button", { name: "Session details", exact: true }).click()
  const item = page.getByRole("button", { name: "MCP", exact: true })
  await item.click()
  const submenu = page.getByRole("group", { name: "MCP", exact: true })
  await expect(submenu).toBeVisible()

  const row = (name: string) =>
    submenu.locator(".session-mcp-row").filter({ has: page.getByText(name, { exact: true }) })

  const connected = submenu.getByRole("switch", { name: "figma", exact: true })
  const disabled = submenu.getByRole("switch", { name: "off", exact: true })
  await expect(submenu.getByRole("switch")).toHaveCount(4)
  await expect(submenu.locator(".session-service-dot")).toHaveCount(5)
  await expect(connected).toBeChecked()
  await expect(disabled).not.toBeChecked()
  await expect(submenu.getByRole("switch", { name: "waiting", exact: true })).toBeDisabled()
  await expect(submenu.getByRole("switch", { name: "waiting", exact: true })).toHaveAccessibleDescription("Connecting…")
  // The dot is the status; the words are for assistive technology only.
  await expect(connected).toHaveAccessibleDescription("Connected")
  await expect(disabled).toHaveAccessibleDescription("Disabled")
  await expect(submenu.getByRole("switch", { name: "playwright", exact: true })).toHaveAccessibleDescription("Failed")
  await expect(submenu.getByRole("button", { name: "Sign in to linear", exact: true })).toBeVisible()
  await expect(submenu.getByRole("button", { name: "Details for playwright", exact: true })).toBeVisible()
  await expect
    .poll(async () => {
      const [inset, dot, label] = await Promise.all([
        row("figma").evaluate((element) => {
          const bounds = element.getBoundingClientRect()
          const style = getComputedStyle(element)

          return {
            rtl: style.direction === "rtl",
            start:
              style.direction === "rtl"
                ? bounds.right - parseFloat(style.paddingRight)
                : bounds.left + parseFloat(style.paddingLeft),
          }
        }),
        row("figma").locator(".session-service-dot").boundingBox(),
        row("figma").locator('[data-slot="truncated-text-label"]').boundingBox(),
      ])

      if (!dot || !label) return

      return {
        width: dot.width,
        height: dot.height,
        alignment: inset.rtl ? inset.start - dot.x - dot.width : dot.x - inset.start,
        gap: inset.rtl ? dot.x - label.x - label.width : label.x - dot.x - dot.width,
      }
    })
    .toEqual({ width: 6, height: 6, alignment: 0, gap: 8 })
  // Like every other control in the menu, a row that toggles its server keeps the default cursor.
  await expect(row("figma")).not.toHaveCSS("cursor", "pointer")
  await page.screenshot({ path: test.info().outputPath("mcp-toggles.png"), animations: "disabled" })

  for (const [index, target] of ["label", "dot", "padding", "control", "keyboard"].entries()) {
    await expect(connected).toBeEnabled()

    const pending =
      index === 0
        ? await holdRoute(page, /\/api\/experimental\/mcp\/figma\/disconnect(?:\?|$)/, { method: "POST" })
        : undefined

    if (target === "label") {
      await row("figma").locator('[data-slot="truncated-text-label"]').click()
      // A name that fits has nothing to reveal, so a click on it leaves no focus ring of its own.
      await expect(row("figma").locator('[data-component="tooltip-v2-trigger"]')).not.toBeFocused()
    }

    if (target === "dot") await row("figma").locator(".session-service-dot").click()

    if (target === "padding") await row("figma").click({ position: { x: 3, y: 3 } })

    if (target === "control") await row("figma").locator('[data-slot="switch-control"]').click()

    if (target === "keyboard") await connected.press("Space")

    if (pending) {
      await pending.arrived
      await expect(connected).toBeDisabled()
      // Each row toggles its own server: the others stay free meanwhile.
      await expect(disabled).toBeEnabled()
      pending.release()
    }

    await expect(connected).toBeChecked({ checked: index % 2 !== 0 })
    await expect(connected).toBeEnabled()
    await expect(connected).toHaveAccessibleDescription(index % 2 !== 0 ? "Connected" : "Disabled")
    await expect(submenu).toBeVisible()
    expect(writes).toEqual(
      Array.from(
        { length: index + 1 },
        (_, index) => `/api/experimental/mcp/figma/${index % 2 !== 0 ? "connect" : "disconnect"}`,
      ),
    )
  }

  await expect(connected).toBeFocused()
  await disabled.press("Space")
  await expect(disabled).toBeChecked()
  await expect(disabled).toBeEnabled()
  expect(writes.at(-1)).toBe("/api/experimental/mcp/off/connect")
  expect(writes).toHaveLength(6)

  await submenu.getByRole("button", { name: "Manage MCP servers", exact: true }).click()
  await expect(page.getByRole("dialog", { name: "MCPs", exact: true })).toBeVisible()
  await expect(submenu).toBeHidden()
})

test("Extensions lists open on hover, hold course into the open list, and follow the keyboard", async ({ page }) => {
  await mockStressTimeline(page, {
    mcp: [{ name: "figma", status: { status: "connected" } }],
    plugins: [
      {
        id: "supermemory",
        source: { type: "package", target: "opencode-supermemory" },
        features: {},
        state: { status: "active" },
      },
    ],
  })
  await page.goto(sessionHref(fixture.targetID))
  await page.getByRole("button", { name: "Session details", exact: true }).click()
  const summary = page.getByRole("dialog", { name: "Session details", exact: true })
  const row = (name: string) => summary.getByRole("button", { name, exact: true })
  const list = (name: string) => page.getByRole("group", { name, exact: true })

  // Hovering opens a list without a click, and moving down the rows switches lists.
  await row("MCP").hover()
  await expect(row("MCP")).toHaveAttribute("aria-expanded", "true")
  await expect(list("MCP").getByRole("switch", { name: "figma", exact: true })).toBeVisible()
  await row("Plugins").hover()
  await expect(list("Plugins").getByText("supermemory", { exact: true })).toBeVisible()
  await expect(list("MCP")).toBeHidden()
  await row("MCP").hover()
  await expect(list("MCP")).toBeVisible()

  // A diagonal move from MCP into its list crosses the Plugins row without switching to it.
  const from = (await row("MCP").boundingBox())!
  const into = (await list("MCP").boundingBox())!
  await page.mouse.move(into.x + into.width - 24, from.y + from.height * 3, { steps: 12 })
  await expect(row("MCP")).toHaveAttribute("aria-expanded", "true")
  await expect(row("Plugins")).toHaveAttribute("aria-expanded", "false")
  await expect(list("MCP")).toBeVisible()

  // A pointer that comes to rest on Plugins while still heading for the list switches to Plugins.
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  const plugins = (await row("Plugins").boundingBox())!
  await page.mouse.move(plugins.x + 12, plugins.y + plugins.height / 2, { steps: 6 })
  await expect(list("Plugins")).toBeVisible()

  // The keyboard opens a list into its first control and closes it back to its row; Escape closes only the list.
  await page.mouse.move(0, 0)
  await page.keyboard.press("Escape")
  await expect(list("Plugins")).toBeHidden()
  await expect(summary).toBeVisible()
  await row("MCP").focus()
  await page.keyboard.press("ArrowRight")
  await expect(list("MCP").getByRole("switch", { name: "figma", exact: true })).toBeFocused()
  await page.keyboard.press("ArrowLeft")
  await expect(list("MCP")).toBeHidden()
  await expect(row("MCP")).toBeFocused()
  await page.keyboard.press("Enter")
  await expect(list("MCP").getByRole("switch", { name: "figma", exact: true })).toBeFocused()
  await page.keyboard.press("Escape")
  await expect(list("MCP")).toBeHidden()
  await expect(row("MCP")).toBeFocused()
  await expect(summary).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(summary).toBeHidden()
})

test("Extensions lists open config files and skills in a side tab and start setup sessions", async ({ page }) => {
  const global = "C:/Users/kit/.config/opencode/opencode.jsonc"
  const skill = `${fixture.directory}/.opencode/skills/release-notes/SKILL.md`
  let builtinReads = 0

  await mockStressTimeline(page, {
    mcp: [{ name: "atlas-search", status: { status: "connected" } }],
    plugins: [],
    skills: [
      { id: "opencode", name: "OpenCode", path: "skill://opencode/SKILL.md", content: "# Built-in OpenCode guide" },
      { id: "release-notes", name: "release-notes", path: skill, content: "Release notes" },
    ],
    configEntries: [
      {
        type: "document",
        path: global,
        info: { mcp: { servers: { "atlas-search": { type: "remote", url: "https://atlas.example" } } } },
      },
      // An empty project override used to win, so the servers' own file never opened.
      { type: "document", path: `${fixture.directory}/.opencode/opencode.jsonc`, info: { mcp: {} } },
    ],
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
  })

  await page.route(/\/api\/fs\/read\/SKILL\.md(\?|$)/, (route) => {
    builtinReads += 1

    return route.fulfill({
      status: 404,
      json: { message: "Location not found: skill://opencode" },
      headers: cors,
    })
  })
  await page.goto(sessionHref(fixture.targetID))
  const trigger = page.getByRole("button", { name: "Session details", exact: true })
  const summary = page.getByRole("dialog", { name: "Session details", exact: true })
  const row = (name: string) => summary.getByRole("button", { name, exact: true })
  const list = (name: string) => page.getByRole("group", { name, exact: true })

  await trigger.click()
  await row("MCP").hover()
  // A file outside the workspace is read by name from its own directory.
  const read = page.waitForRequest((request) => new URL(request.url()).pathname.endsWith("/api/fs/read/opencode.jsonc"))
  await list("MCP").getByRole("button", { name: "Configuration file", exact: true }).click()
  expect(new URL((await read).url()).searchParams.get("location[directory]")).toBe("C:/Users/kit/.config/opencode/")
  await expect(summary).toBeHidden()
  await expect(page.getByRole("tab", { name: "opencode.jsonc", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByText("contents:opencode.jsonc", { exact: true })).toBeVisible()

  await trigger.click()
  await row("Skills").hover()
  await list("Skills").getByRole("button", { name: "OpenCode", exact: true }).click()
  await expect(summary).toBeHidden()
  await expect(page.getByRole("tab", { name: "SKILL.md", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(page.getByRole("heading", { name: "Built-in OpenCode guide", exact: true })).toBeVisible()
  await expect(page.getByText("Failed to load file", { exact: true })).toHaveCount(0)
  expect(builtinReads).toBe(0)

  await trigger.click()
  await row("Skills").hover()
  await list("Skills").getByRole("button", { name: "release-notes", exact: true }).click()
  await expect(summary).toBeHidden()
  await expect(page.getByRole("tab", { name: "SKILL.md", selected: true, exact: true })).toBeVisible()
  await expect(page.getByText("contents:.opencode/skills/release-notes/SKILL.md", { exact: true })).toBeVisible()

  // An empty list offers a draft session in the global configuration's directory, its prompt filled in.
  await trigger.click()
  await row("Plugins").hover()
  await list("Plugins").getByRole("button", { name: "Add a plugin with OpenCode", exact: true }).click()
  await expect(page).toHaveURL(/\/new-session\?/)
  await expect(page.locator('[data-component="composer-editor"]')).toContainText(
    "Help me add a plugin to my global OpenCode config.",
  )
})

test("multiple desktop connections show the session's server name", async ({ page }) => {
  await mockStressTimeline(page)
  await page.route("http://secondary.test/**", (route) =>
    route.fulfill({
      json: { version: "2.0.0", pid: 1, urls: ["http://secondary.test"], paths: { tmp: "/tmp/opencode" } },
    }),
  )
  await seed(page, {
    servers: [
      { url: SERVER, name: "Design server" },
      { url: "http://secondary.test", name: "Other server" },
    ],
  })
  await page.goto(sessionHref(fixture.targetID))
  await page.getByRole("button", { name: "Session details", exact: true }).click()
  const summary = page.getByRole("dialog", { name: "Session details", exact: true })
  await expect(summary.getByText("Design server", { exact: true })).toBeVisible()
  await expect(summary.getByRole("button", { name: "MCP", exact: true })).toBeVisible()
})

test.describe("remote configuration", () => {
  test.use({ serviceWorkers: "block", permissions: ["clipboard-read", "clipboard-write"] })

  test("remote servers copy each service's configuration path", async ({ page }) => {
    const remote = "http://summary-remote.test:4096"
    const home = "/home/remote/.config/opencode"

    const entries = [
      { type: "document", path: `${home}/mcp.jsonc`, info: { mcp: { servers: {} } } },
      { type: "document", path: `${home}/plugins.json`, info: { plugins: [] } },
      { type: "document", path: `${home}/skills.jsonc`, info: { skills: [] } },
      { type: "document", path: `${fixture.directory}/opencode.json`, info: {} },
      { type: "document", path: `${fixture.directory}/.opencode/agents/review.md`, info: {} },
    ]

    await mockOpenCodeServer(page, {
      server: remote,
      sessions: fixture.sessions,
      provider: fixture.provider,
      directory: fixture.directory,
      project: fixture.project,
      pageMessages,
      configEntries: entries,
    })
    await seed(page, { servers: [{ url: remote, name: "Remote server" }] })
    await page.goto(sessionHref(fixture.targetID, remote))
    const trigger = page.getByRole("button", { name: "Session details", exact: true })
    const summary = page.getByRole("dialog", { name: "Session details", exact: true })
    const tooltip = page.getByRole("tooltip")

    // Each service opens from a fresh summary: after a copy, the next submenu closes itself (reported defect).
    for (const [index, service] of [
      { name: "MCP", path: `${home}/mcp.jsonc` },
      { name: "Plugins", path: `${home}/plugins.json` },
      { name: "Skills", path: `${home}/skills.jsonc` },
    ].entries()) {
      await trigger.click()
      const item = summary.getByRole("button", { name: service.name, exact: true })
      await item.click()
      const menu = page.getByRole("group", { name: service.name, exact: true })
      await expect(menu).toBeVisible()
      const copy = menu.getByRole("button", { name: "Copy configuration file path", exact: true })
      await expect(tooltip).toHaveCount(0)
      await copy.hover()
      await expect(tooltip).toHaveText("Copy")

      if (index === 0) {
        await expect
          .poll(async () => {
            const icon = (await copy.locator("svg").boundingBox())!
            const tip = (await tooltip.boundingBox())!

            return Math.abs(tip.x + tip.width / 2 - icon.x - icon.width / 2)
          })
          .toBeLessThanOrEqual(1)
      }

      await copy.click()
      await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(service.path)
      await expect(tooltip).toHaveText("Copied")
      await expect(menu).toBeVisible()
      await trigger.click()
      await expect(summary).toBeHidden()
    }

    entries.length = 0
    await page.evaluate(() => navigator.clipboard.writeText("original clipboard"))
    await trigger.click()
    const skills = summary.getByRole("button", { name: "Skills", exact: true })
    await skills.click()
    await expect(page.getByRole("group", { name: "Skills", exact: true })).toBeVisible()

    const copy = page
      .getByRole("group", { name: "Skills", exact: true })
      .getByRole("button", { name: "Copy configuration file path", exact: true })

    await copy.click()
    await expect(page.getByText("No configuration file found", { exact: true })).toBeVisible()
    await expect(copy).toBeEnabled()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("original clipboard")
  })
})

test("long MCP lists stay in the viewport in a real RTL locale", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 600 })
  await mockStressTimeline(page, {
    mcp: Array.from({ length: 30 }, (_, index) => ({
      name: `server-${String(index).padStart(2, "0")}-בדיקה-${"long-name-".repeat(6)}`,
      status: { status: "connected" },
    })),
  })
  await seed(page, { locale: "he", theme: { id: "oc-2", scheme: "dark" } })
  await page.goto(sessionHref(fixture.targetID))
  await page.getByRole("button", { name: "פרטי ההפעלה", exact: true }).click()
  const summary = page.getByRole("dialog", { name: "פרטי ההפעלה", exact: true })
  await summary.getByRole("button", { name: "MCP", exact: true }).click()
  const menu = page.getByRole("group", { name: "MCP", exact: true })
  await expect(menu.locator(".session-mcp-row")).toHaveCount(30)
  const list = menu.locator("[data-scrollable]")
  await expect.poll(() => list.evaluate((element) => element.scrollHeight > element.clientHeight)).toBe(true)
  // Long names truncate; the list only scrolls vertically.
  expect(await list.evaluate((element) => element.scrollWidth - element.clientWidth)).toBe(0)
  // The submenu shows and moves without motion unless its Knobs toggle is on.
  expect(
    await page.locator(".session-service-flyout").evaluate((element) => getComputedStyle(element).transitionDuration),
  ).toBe("0s")
  await expect
    .poll(async () => {
      const bounds = (await menu.boundingBox())!

      return bounds.x >= 15 && bounds.y >= 15 && bounds.x + bounds.width <= 785 && bounds.y + bounds.height <= 585
    })
    .toBe(true)
  await page.keyboard.press("Escape")
  await expect(menu).toBeHidden()
})
