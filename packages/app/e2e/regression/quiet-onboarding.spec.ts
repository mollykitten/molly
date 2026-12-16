import { expect, test, type Page } from "@playwright/test"
import { provider } from "../utils/app"
import { claudeFixture, fakeClaudeImport, type ClaudeFixture } from "../utils/claude-import"
import { fakeExtensions } from "../utils/extensions"
import { mockWorkspace, openDraft } from "../utils/workspace"

// The first-run setup and the import from Claude Code, in molly's Quiet shell, on a made-up home with a Claude Code setup in
// it (CLAUDE.md, three agents, a skill, a server with a secret in its environment). The harness answers the API; the
// `molly.onboarding` and `molly.claude-import` stand-ins run the real core code on that home (`utils/claude-import.ts`), so
// what is imported is what the server would import. The real server end to end is `quiet-fidelity/real-onboarding.mjs`.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const overlay = (page: Page) => page.locator('[data-quiet="onboarding"]')

const step = (page: Page, name: string) => page.locator(`[data-quiet="onboarding"] [data-step="${name}"]`)

const next = (page: Page) => page.locator('[data-quiet="onboardingNext"]')

const openrouter = { id: "openrouter", name: "OpenRouter", methods: [{ type: "key" }], connections: [] }

const openai = { id: "openai", name: "OpenAI", methods: [{ type: "key" }], connections: [] }

async function open(
  page: Page,
  fixture: ClaudeFixture,
  options: { done?: boolean; integrations?: unknown[]; onConnectKey?: (input: { integrationID: string; body: unknown }) => void } = {},
) {
  const imports = fakeClaudeImport(fixture, options)
  const extensions = fakeExtensions()
  await mockWorkspace(page, {
    name: "Onboarding",
    sessions: [],
    // A fresh install has used no project, so the answer cannot be taken for a returning person's whenever it arrives.
    seed: { usedProjects: {}, tabs: [] },
    provider: provider(),
    integrations: options.integrations,
    onConnectKey: options.onConnectKey,
    onRpc: (call) => imports.rpc(call) ?? extensions.rpc(call),
  })
  await page.goto("/")

  return { imports, extensions }
}

test("a fresh Molly opens the setup, and a server that says it is done does not", async ({ page }) => {
  const fixture = claudeFixture()
  await open(page, fixture, { done: true })
  await expect(page.locator('[data-quiet="navSettings"]')).toBeVisible()
  await expect(overlay(page)).toHaveCount(0)
})

test("the setup goes through seven steps, every one can be skipped or gone back from, and Skip setup ends it", async ({ page }) => {
  const fixture = claudeFixture()
  const { imports } = await open(page, fixture)

  await expect(overlay(page)).toBeVisible()
  await expect(step(page, "welcome")).toContainText("Molly")
  await expect(step(page, "welcome")).toContainText("kitten.software")
  const progress = page.locator('[data-quiet="onboardingProgress"]')
  await expect(progress).toHaveAttribute("data-position", "1")
  await expect(progress).toHaveAttribute("data-total", "7")

  await next(page).click()
  await expect(step(page, "models")).toBeVisible()
  await expect(step(page, "models")).toContainText("claude auth login")
  await expect(page.locator('[data-quiet="onboardingCheckAgain"]')).toBeVisible()
  await expect(progress).toHaveAttribute("data-position", "2")

  await page.locator('[data-quiet="onboardingSkip"]').click()
  await expect(step(page, "folders")).toBeVisible()
  await page.locator('[data-quiet="onboardingBack"]').click()
  await expect(step(page, "models")).toBeVisible()

  await page.locator('[data-quiet="onboardingSkip"]').click()
  await page.locator('[data-quiet="onboardingSkip"]').click()
  await expect(step(page, "permissions")).toBeVisible()
  const modes = page.locator('[data-quiet="onboardingMode"]')
  await expect(modes).toHaveCount(5)
  await expect(modes.nth(0)).toHaveAttribute("data-mode", "manual")
  await expect(modes.nth(0)).toHaveAttribute("aria-checked", "true")
  await modes.locator("xpath=..").locator('[data-mode="plan"]').click()
  await expect(page.locator('[data-quiet="onboardingMode"][data-mode="plan"]')).toHaveAttribute("aria-checked", "true")

  await page.locator('[data-quiet="onboardingSkipAll"]').click()
  await expect(overlay(page)).toHaveCount(0)
  expect(imports.state.done).toBe(true)
  expect(imports.calls.filter((call) => call.method === "onboarding.finish")).toHaveLength(1)
  // nothing of Claude's was read: the import screen was never opened
  expect(imports.calls.some((call) => call.method === "scan")).toBe(false)
})

test("the models step puts OpenRouter first with its key field open, and the key goes to OpenRouter and nowhere else", async ({ page }) => {
  const keys: { integrationID: string; body: unknown }[] = []
  await open(page, claudeFixture(), { integrations: [openai, openrouter], onConnectKey: (input) => void keys.push(input) })

  await next(page).click()
  const models = step(page, "models")
  await expect(models).toBeVisible()

  // The first block is OpenRouter's, before the other providers and before the Claude subscription.
  await expect(models.locator('[data-quiet="onboardingOpenRouter"]')).toHaveCount(1)

  const order = await models.evaluate((root) =>
    ["onboardingOpenRouter", "onboardingKeys", "onboardingClaude"].map((key) => {
      const block = root.querySelector(`[data-quiet="${key}"]`)

      return block ? Array.from(root.querySelectorAll("[data-quiet]")).indexOf(block) : -1
    }),
  )

  expect(order.every((index) => index >= 0)).toBe(true)
  expect(order).toEqual([...order].sort((a, b) => a - b))

  // No second OpenRouter in the list below; OpenAI is there.
  await expect(models.locator('[data-quiet="onboardingKeys"] [data-provider="openrouter"]')).toHaveCount(0)
  await expect(models.locator('[data-quiet="onboardingKeys"] [data-provider="openai"]')).toHaveCount(1)

  await expect(page.locator('[data-quiet="onboardingOpenRouterSave"]')).toBeDisabled()
  await page.locator('[data-quiet="onboardingOpenRouterKey"]').fill("sk-or-test-0000")
  await page.locator('[data-quiet="onboardingOpenRouterSave"]').click()

  await expect.poll(() => keys).toHaveLength(1)
  expect(keys[0]?.integrationID).toBe("openrouter")
  expect(JSON.stringify(keys[0]?.body)).toContain("sk-or-test-0000")
})

test("no step draws a horizontal scrollbar, and each step has one scroll area, at a wide and a narrow window", async ({ page }) => {
  await open(page, claudeFixture(), { integrations: [openai, openrouter] })
  await expect(overlay(page)).toBeVisible()

  const names = ["welcome", "models", "folders", "permissions", "learning", "theme", "import"]

  for (const [width, height] of [
    [1440, 900],
    [640, 560],
  ] as const) {
    await page.setViewportSize({ width, height })

    // back to the first step, then through all seven
    while (await page.locator('[data-quiet="onboardingBack"]').count()) await page.locator('[data-quiet="onboardingBack"]').click()

    for (const [index, name] of names.entries()) {
      await expect(step(page, name)).toBeVisible()
      await page.waitForTimeout(300)

      const report = await page.locator('[data-quiet="onboarding"]').evaluate((root) => {
        const scrollers = [root, ...Array.from(root.querySelectorAll("*"))].filter((el) => {
          const style = getComputedStyle(el)

          return (style.overflowX === "auto" || style.overflowX === "scroll") && el.scrollWidth > el.clientWidth
        })

        const area = root.querySelector(".qob-scroll")
        // a box that reaches past the right edge of the scroll area, even by a pixel, is what draws the bar when overflow is on
        const limit = area ? area.getBoundingClientRect().right : 0
        const past = area ? Array.from(area.querySelectorAll("*")).filter((el) => el.getBoundingClientRect().right > limit + 0.5 && el.getBoundingClientRect().width > 0) : []

        return {
          wide: scrollers.map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}`),
          past: past.map((el) => `${el.tagName.toLowerCase()}.${String(el.className).split(" ")[0]}`),
          areas: root.querySelectorAll(".qob-scroll").length,
        }
      })

      expect(report, `${width}x${height} ${name}`).toEqual({ wide: [], past: [], areas: 1 })

      if (index < names.length - 1) await next(page).click()
    }
  }
})

test("scrolled to the end, the last line of the models step sits clear of the footer bar", async ({ page }) => {
  await page.setViewportSize({ width: 1000, height: 560 })
  await open(page, claudeFixture(), { integrations: [openai, openrouter] })

  await next(page).click()
  await expect(step(page, "models")).toBeVisible()

  const gap = await page.locator('[data-quiet="onboarding"] .qob-scroll').evaluate((scroll) => {
    scroll.scrollTop = scroll.scrollHeight

    const foot = document.querySelector('[data-quiet="onboarding"] .qob-foot')
    const last = scroll.querySelector('[data-step="models"]')?.lastElementChild

    if (!foot || !last) return undefined

    return Math.round(foot.getBoundingClientRect().top - last.getBoundingClientRect().bottom)
  })

  // The last block ends above the footer with room to spare (the scroll area's padding), not underneath it.
  expect(gap).toBeGreaterThanOrEqual(16)
})

test("a key OpenRouter refuses shows the server's reason in the block", async ({ page }) => {
  await open(page, claudeFixture(), { integrations: [openrouter], onConnectKey: () => ({ error: "That key is not valid." }) })

  await next(page).click()
  await page.locator('[data-quiet="onboardingOpenRouterKey"]').fill("sk-or-wrong")
  await page.locator('[data-quiet="onboardingOpenRouterSave"]').click()

  await expect(page.locator('[data-quiet="onboardingOpenRouterError"]')).toContainText("That key is not valid.")
})

test("the import step brings two agents, a skill and a server over; they are in Molly, and Settings lists them", async ({ page }) => {
  const fixture = claudeFixture()
  const { imports, extensions } = await open(page, fixture)

  for (let n = 0; n < 6; n++) await next(page).click()
  await expect(step(page, "import")).toBeVisible()
  const panel = step(page, "import").locator('[data-quiet="claudeImport"]')
  await expect(panel).toBeVisible()
  await expect(panel.locator('[data-quiet="importLoading"]')).toHaveCount(0)

  // nothing is ticked at first
  await expect(panel.locator('[data-quiet="importGo"]')).toBeDisabled()

  await panel.getByRole("tab", { name: /Agents/ }).click()
  const agents = panel.locator('[data-quiet="importRow"]')
  await expect(agents).toHaveCount(3)
  // an agent called like a built-in role says so
  await expect(agents.filter({ hasText: "scout" }).locator('[data-quiet="importState"]')).toContainText("Built in")
  await panel.getByLabel("finder", { exact: true }).check()
  await panel.getByLabel("checker", { exact: true }).check()
  await expect(agents.filter({ hasText: "finder" }).locator('[data-quiet="importModel"]')).toContainText("haiku")

  await panel.getByRole("tab", { name: /Skills/ }).click()
  await panel.getByLabel("deploy", { exact: true }).check()

  await panel.getByRole("tab", { name: /MCP servers/ }).click()
  const server = panel.locator('[data-quiet="importRow"]').filter({ hasText: "files" })
  // the secret is named and hidden, never shown
  await expect(server.locator('[data-quiet="importSecrets"]')).toContainText("API_KEY")
  await expect(panel).not.toContainText("E2E-ENV-SECRET")
  await panel.getByLabel("files", { exact: true }).check()

  await expect(panel.locator('[data-quiet="importGo"]')).toContainText("Import 4 selected")
  await panel.locator('[data-quiet="importGo"]').click()

  const done = panel.locator('[data-quiet="importDoneRow"]')
  await expect(done).toHaveCount(4)
  await expect(panel.locator('[data-quiet="importDoneLine"]')).toContainText("Imported 4")

  // the secret reached the server's file as a secret and nothing else of ~/.claude.json did
  const servers = JSON.parse((await import("node:fs")).readFileSync(`${fixture.mollyHome}/mcp/servers.json`, "utf8"))
  expect(servers.servers.files).toMatchObject({ type: "local", environment: { API_KEY: "E2E-ENV-SECRET" } })
  const everything = JSON.stringify(imports.calls)

  for (const secret of fixture.secrets) expect(everything).not.toContain(secret)

  await next(page).click()
  await expect(overlay(page)).toHaveCount(0)
  expect(imports.state.done).toBe(true)

  // Settings: the skill and the server are listed
  imports.syncExtensions(extensions.state)
  await page.locator('[data-quiet="navSettings"]').click()
  await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name: "Extensions", exact: true }).click()
  await expect(page.locator('[data-quiet="mcpSection"]')).toContainText("files")
  await expect(page.getByText("deploy", { exact: true }).first()).toBeVisible()

  // and the import screen, opened again, shows the agents as already in Molly (it remembers where they came from)
  await page.getByRole("button", { name: "Import from Claude Code" }).click()
  const again = page.locator('[data-quiet="claudeImport"]')
  await again.getByRole("tab", { name: /Agents/ }).click()
  await expect(again.locator('[data-quiet="importRow"]').filter({ hasText: "finder" }).locator('[data-quiet="importState"]')).toContainText("Already in Molly")
  await expect(again.locator('[data-quiet="importRow"]').filter({ hasText: "checker" }).locator('[data-quiet="importState"]')).toContainText("Already in Molly")
})

test("About runs the setup again", async ({ page }) => {
  const fixture = claudeFixture()
  const { imports } = await open(page, fixture, { done: true })
  await expect(overlay(page)).toHaveCount(0)

  await page.locator('[data-quiet="navSettings"]').click()
  await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name: "About", exact: true }).click()
  await page.locator('[data-quiet="runSetupAgain"]').click()

  await expect(overlay(page)).toBeVisible()
  await expect(step(page, "welcome")).toBeVisible()
  expect(imports.calls.some((call) => call.method === "onboarding.reset")).toBe(true)
})

test("a person who has used Molly before is not held up by the setup: the server is told it is done, and a card offers the import once", async ({ page }) => {
  const fixture = claudeFixture()
  const imports = fakeClaudeImport(fixture, { existing: true })
  const extensions = fakeExtensions()
  await openDraft(page, { name: "Used", directory: "C:/OpenCode/Used", rpc: (call) => imports.rpc(call) ?? extensions.rpc(call) })

  const card = page.locator('[data-quiet="importHint"]')
  await expect(card).toBeVisible()
  await expect(card).toContainText("Bring your setup from Claude Code")
  await expect(overlay(page)).toHaveCount(0)
  expect(imports.state.done).toBe(true)
  // nothing was read for the card
  expect(imports.calls.some((call) => call.method === "scan")).toBe(false)

  // "Not now" closes it; "Run setup again" is still there for them
  await page.locator('[data-quiet="importHintDismiss"]').click()
  await expect(card).toHaveCount(0)
})

test("the card opens the import screen in Settings", async ({ page }) => {
  const fixture = claudeFixture()
  const imports = fakeClaudeImport(fixture, { existing: true })
  const extensions = fakeExtensions()
  await openDraft(page, { name: "Used", directory: "C:/OpenCode/Used", rpc: (call) => imports.rpc(call) ?? extensions.rpc(call) })

  await page.locator('[data-quiet="importHintOpen"]').click()
  const panel = page.locator('[data-quiet="claudeImport"]')
  await expect(panel).toBeVisible()
  await expect(panel.locator('[data-quiet="importNotCarried"]')).toContainText("custom commands")
  await expect(page.locator('[data-quiet="importHint"]')).toHaveCount(0)
  expect(imports.calls.some((call) => call.method === "scan")).toBe(true)
})
