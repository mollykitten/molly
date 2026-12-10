import { expect, test } from "../../lab/playwright/test"

// The automations screen is never silently empty: it says it is loading, shows why the list failed (with a way to try
// again), or says there are no automations. The stories are in `src/quiet/shell.lab.tsx`.

test("loading shows a loading line, not the empty state", async ({ mount, page }) => {
  await mount("quiet-shell--automations-loading")

  await expect(page.locator('[data-quiet="automationsLoading"]')).toContainText("Loading automations")
  await expect(page.locator('[data-quiet="automationsEmpty"]')).toHaveCount(0)
})

test("no connection is a calm state: no spinner, no error, no counts", async ({ mount, page }) => {
  await mount("quiet-shell--automations-offline")

  await expect(page.locator('[data-quiet="automationsOffline"]')).toContainText("No connection to the server")
  await expect(page.locator('[data-quiet="automationsLoading"]')).toHaveCount(0)
  await expect(page.locator('[data-quiet="automationsError"]')).toHaveCount(0)
  await expect(page.locator('[data-quiet="heading"]')).not.toContainText("active")
})

test("no automations shows the empty state", async ({ mount, page }) => {
  await mount("quiet-shell--automations-empty")

  await expect(page.locator('[data-quiet="automationsEmpty"]')).toContainText("No automations yet")
  // With nothing to count the heading shows no "0 active, 0 paused" line (#118).
  await expect(page.locator('[data-quiet="heading"]')).not.toContainText("active")
  await expect(page.locator('[data-quiet="automationsError"]')).toHaveCount(0)
})

test("a failed list shows the error, keeps the reason behind Details and tries again", async ({ mount, page }) => {
  await mount("quiet-shell--automations-error")

  const error = page.locator('[data-quiet="automationsError"]')
  await expect(error).toContainText("Could not load automations")
  await expect(error).not.toContainText("ConnectionRefused")
  // Counts of a list that is not there would read as zeros.
  await expect(page.locator('[data-quiet="heading"]')).not.toContainText("active")

  await error.getByRole("button", { name: "Details" }).click()
  await expect(error).toContainText("ConnectionRefused")

  await error.getByRole("button", { name: "Try again" }).click()
  await expect(page.locator('[data-quiet="automationsLoading"]')).toBeVisible()
  await expect(page.locator(`[data-quiet="list"]`).getByText("Shift ticket triage")).toBeVisible()
  await expect(error).toHaveCount(0)
})

test("a failed refresh keeps the rows and adds a notice with the same retry", async ({ mount, page }) => {
  await mount("quiet-shell--automations-stale")

  await expect(page.locator(`[data-quiet="list"]`).getByText("Shift ticket triage")).toBeVisible()
  await expect(page.locator('[data-quiet="automationsError"]')).toContainText("could not be refreshed")
  await expect(page.locator('[data-quiet="automationsEmpty"]')).toHaveCount(0)
})
