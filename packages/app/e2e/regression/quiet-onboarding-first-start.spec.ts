import { expect, test } from "@playwright/test"
import { provider } from "../utils/app"
import { claudeFixture, fakeClaudeImport } from "../utils/claude-import"
import { fakeExtensions } from "../utils/extensions"
import { mockWorkspace } from "../utils/workspace"

// A fresh install: the window and the server's background service start together, so the setup's first questions to the server
// fail (the mock answers an RPC it does not know with an error that is not `rpc.unavailable`). The setup must still open by
// itself, without a reload of the window; it used to give up on the first failure and wait for a reload.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

test("a fresh Molly opens the setup by itself when the server fails the first questions, with no reload", async ({ page }) => {
  const imports = fakeClaudeImport(claudeFixture())
  const extensions = fakeExtensions()
  let asked = 0

  await mockWorkspace(page, {
    name: "First start",
    sessions: [],
    seed: { usedProjects: {}, tabs: [] },
    provider: provider(),
    onRpc: (call) => {
      if (call.rpcID === "molly.onboarding" && call.method === "get" && asked++ < 2) return undefined

      return imports.rpc(call) ?? extensions.rpc(call)
    },
  })

  // A reload fires `load` again; the app's own route changes do not.
  let loads = 0
  page.on("load", () => loads++)

  await page.goto("/")
  await expect(page.locator('[data-quiet="onboarding"]')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-quiet="onboarding"] [data-step="welcome"]')).toBeVisible()
  expect(asked).toBeGreaterThan(2)
  expect(loads).toBe(1)
})

test("a person who has used Molly before still gets the card and not the setup after a failed first question", async ({ page }) => {
  const imports = fakeClaudeImport(claudeFixture(), { existing: true })
  const extensions = fakeExtensions()
  let asked = 0

  await mockWorkspace(page, {
    name: "Returning",
    sessions: [],
    provider: provider(),
    onRpc: (call) => {
      if (call.rpcID === "molly.onboarding" && call.method === "get" && asked++ < 1) return undefined

      return imports.rpc(call) ?? extensions.rpc(call)
    },
  })

  await page.goto("/")
  await expect(page.locator('[data-quiet="importHint"]')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-quiet="onboarding"]')).toHaveCount(0)
})

test("a fresh Molly whose window already has a project of its own still opens the setup, and no card stands beside it", async ({ page }) => {
  const imports = fakeClaudeImport(claudeFixture())
  const extensions = fakeExtensions()
  let asked = 0

  // On a first start the desktop app creates and opens a default project at once, so the window has a used project and the
  // server has no session: that is a person who has never used Molly, not one who has. The mock's default seed has such a project.
  await mockWorkspace(page, {
    name: "Default project",
    sessions: [],
    provider: provider(),
    // The server answers after the window's project list has loaded, as it does on a first start.
    onRpc: (call) => {
      if (call.rpcID === "molly.onboarding" && call.method === "get" && asked++ < 2) return undefined

      return imports.rpc(call) ?? extensions.rpc(call)
    },
  })

  await page.goto("/")
  await expect(page.locator('[data-quiet="onboarding"]')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('[data-quiet="onboarding"] [data-step="welcome"]')).toBeVisible()
  await expect(page.locator('[data-quiet="importHint"]')).toHaveCount(0)
  expect(imports.state.done).toBe(false)

  // Skipping ends it: the server is told, and the card does not take its place.
  await page.locator('[data-quiet="onboarding"]').getByRole("button", { name: "Skip setup" }).click()
  await expect(page.locator('[data-quiet="onboarding"]')).toHaveCount(0)
  await expect(page.locator('[data-quiet="importHint"]')).toHaveCount(0)
  expect(imports.state.done).toBe(true)
})
