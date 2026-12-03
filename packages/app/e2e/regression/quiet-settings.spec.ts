import { expect, test, type Page } from "@playwright/test"
import pkg from "../../package.json" with { type: "json" }
import { provider } from "../utils/app"
import { mockWorkspace, type WorkspaceInput } from "../utils/workspace"

// Settings in molly's Quiet shell: Providers connects and disconnects a key, Appearance changes the theme, About says
// what the app is.

const integrations = [
  { id: "openai", name: "OpenAI", methods: [{ type: "key" }], connections: [] },
  {
    id: "anthropic",
    name: "Anthropic",
    methods: [{ type: "key" }],
    connections: [{ type: "credential", id: "crd_work", label: "Work key", method: "key" }],
  },
]

async function openPage(page: Page, name: string, input: Partial<WorkspaceInput> = {}) {
  await mockWorkspace(page, { name: "QuietSettings", sessions: [], provider: provider(), ...input })
  await page.goto("/")
  await page.locator('[data-quiet="navSettings"]').click()
  await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name, exact: true }).click()
  await expect(page.locator('[data-quiet="navActive"]')).toHaveText(name)
}

test("Providers lists what is connected and what can be", async ({ page }) => {
  await openPage(page, "Providers", { integrations })

  const connected = page.locator('[data-quiet="providerRow"]')
  await expect(connected).toHaveCount(1)
  await expect(connected).toContainText("Anthropic")
  await expect(connected).toContainText("Work key")

  const available = page.locator('[data-quiet="availableRow"]')
  await expect(available).toHaveCount(1)
  await expect(available).toContainText("OpenAI")
})

test("Providers sends a pasted key to the provider it belongs to, once", async ({ page }) => {
  const keys: { integrationID: string; body: unknown }[] = []
  await openPage(page, "Providers", { integrations, onConnectKey: (input) => void keys.push(input) })

  await page.getByRole("button", { name: "Connect OpenAI", exact: true }).click()
  await page.getByLabel("OpenAI API key", { exact: true }).fill("sk-test-0000")
  await page.getByRole("button", { name: "Save key", exact: true }).click()

  await expect.poll(() => keys).toHaveLength(1)
  expect(keys[0]?.integrationID).toBe("openai")
  expect(JSON.stringify(keys[0]?.body)).toContain("sk-test-0000")
})

test("Providers rejects a key the server refuses and shows its message", async ({ page }) => {
  await openPage(page, "Providers", { integrations, onConnectKey: () => ({ error: "That key is not valid." }) })

  await page.getByRole("button", { name: "Connect OpenAI", exact: true }).click()
  await page.getByLabel("OpenAI API key", { exact: true }).fill("sk-wrong")
  await page.getByRole("button", { name: "Save key", exact: true }).click()

  await expect(page.getByText("That key is not valid.")).toBeVisible()
})

test("Providers disconnects a saved key from its row", async ({ page }) => {
  const removed: string[] = []
  page.on("request", (request) => {
    if (request.method() === "DELETE" && new URL(request.url()).pathname === "/api/credential/crd_work")
      removed.push(request.url())
  })
  await openPage(page, "Providers", { integrations })

  await page.getByRole("button", { name: "Disconnect Anthropic (Work key)", exact: true }).click()
  await expect.poll(() => removed).toHaveLength(1)
})

test("Appearance keeps the theme that was chosen", async ({ page }) => {
  await openPage(page, "Appearance")

  const stored = () => page.evaluate(() => localStorage.getItem("opencode-color-scheme"))
  await page.getByRole("button", { name: "Light", exact: true }).click()
  await expect.poll(stored).toBe("light")
  await page.getByRole("button", { name: "Dark", exact: true }).click()
  await expect.poll(stored).toBe("dark")

  await page.reload()
  await expect.poll(stored).toBe("dark")
})

test("About names the app, its version and what it is based on", async ({ page }) => {
  await openPage(page, "About")

  const about = page.locator('[data-quiet="main"]')
  await expect(about).toContainText("Molly by kitten.software")
  await expect(about).toContainText(`Version ${pkg.version}`)
  await expect(about.getByRole("button", { name: "Based on OpenCode (MIT license)", exact: true })).toBeVisible()
  await expect(about.getByRole("button", { name: "Third-party notices", exact: true })).toBeVisible()
})
