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
    // A fresh install has used no project: the window must not look like one a person has used before.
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
