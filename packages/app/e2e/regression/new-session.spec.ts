import { expect, test } from "@playwright/test"
import {
  openDraft,
} from "../utils/workspace"

test.use({
  serviceWorkers: "block",
  viewport: { width: 1280, height: 900 },
  permissions: ["clipboard-read", "clipboard-write"],
})

test("the new session screen does not show session details", async ({ page }) => {
  await openDraft(page, { name: "Summary" })
  await expect(page.getByRole("button", { name: "Session details", exact: true })).toHaveCount(0)
})
