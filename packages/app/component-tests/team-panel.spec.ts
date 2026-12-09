import type { Locator, Page } from "@playwright/test"
import { expect, sourceURL, test } from "../../lab/playwright/test"

const fixture = sourceURL(new URL("../../gui-plugins/src/team/panel.fixture.tsx", import.meta.url))

async function mountTeam(page: Page, mount: (id: string) => Promise<Locator>, locale: "en" | "ru") {
  // Any page loads the app styles; the fixture mounts the panel beside it.
  await mount("ui-line-comment--editor")
  await page.evaluate(
    async (args) => {
      const { mountTeam } = await import(args.fixture)
      mountTeam({ locale: args.locale, left: 20 })
    },
    { fixture, locale },
  )

  return page.getByTestId(`team-fixture-${locale}`)
}

const row = (root: Locator, name: string) => root.locator("li").filter({ hasText: name }).first()

// A run is the innermost row, so its spend is never read from the role row around it.
const runRow = (root: Locator, title: string) => root.locator("li li").filter({ hasText: title })

test("a brain waiting between turns reads Ready, and roles never called still read Not called", async ({ page, mount }) => {
  const root = await mountTeam(page, mount, "en")
  const brain = row(root, "Molly")

  await expect(brain).toContainText("Ready")
  await expect(brain).not.toContainText("Not called")
  await expect(row(root, "Implementer")).toContainText("Not called")
})

test("spend on a plan reads in tokens with the plan's label, never $0.00", async ({ page, mount }) => {
  const root = await mountTeam(page, mount, "en")

  await expect(row(root, "Molly")).toContainText("1.8M tokens · subscription")
  await expect(row(root, "Scout")).toContainText("2 runs · 80.1k tokens · subscription")
  await expect(runRow(root, "Find the cache key")).toContainText("48.2k tokens · subscription")
  await expect(runRow(root, "Where prices are read")).toContainText("31.9k tokens · subscription")
  await expect(row(root, "Implementer")).toContainText("subscription")

  for (const name of ["Molly", "Scout", "Implementer"]) await expect(row(root, name)).not.toContainText("$0.00")

  // A model with no price and no catalog price is no plan: it keeps its money.
  await expect(row(root, "Verifier")).toContainText("$0.00")
  await expect(root).toContainText("$0.42")
  await expect(root.locator("footer")).toContainText("$0.42 · subscription · 1.9M tokens")
})

test("the Russian panel says Готова and по подписке", async ({ page, mount }) => {
  const root = await mountTeam(page, mount, "ru")

  await expect(row(root, "Molly")).toContainText("Готова")
  await expect(row(root, "Molly")).toContainText("1.8M токенов · по подписке")
  await expect(root.locator("footer")).toContainText("$0.42 · по подписке · 1.9M токенов")
})

test("a longer spend wraps below the model instead of cutting the model's name", async ({ page, mount }) => {
  const root = await mountTeam(page, mount, "ru")
  await page.evaluate(() => document.fonts.ready.then(() => undefined))
  const model = row(root, "Scout").getByText("claude-agent/haiku", { exact: true })

  await expect(model).toBeVisible()
  expect(await model.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true)
})