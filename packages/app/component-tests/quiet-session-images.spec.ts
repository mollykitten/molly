import { expect, test } from "../../lab/playwright/test"

// Images the person attached show in their message's bubble, and open in the image preview. The state is in
// `src/quiet/shell.lab.tsx` (SessionImages), on `imageTurns` in `src/quiet/fixture/session.ts`.

test("attached images show in the bubble, alone or in a grid, and open in the preview", async ({ mount, page }) => {
  await mount("quiet-shell--session-images")

  const bubbles = page.locator('[data-quiet="userBubble"]')
  await expect(bubbles).toHaveCount(2)
  await expect(bubbles.nth(0)).toContainText("The app crashes on this screen.")
  await expect(bubbles.nth(0).locator("img")).toHaveCount(1)
  await expect(bubbles.nth(1).locator("img")).toHaveCount(2)
  // A message with images and no text has no text of its own.
  await expect(bubbles.nth(1)).toHaveText("")

  const image = bubbles.nth(0).getByRole("button", { name: "crash.png" })
  await expect(image.locator("img")).toHaveJSProperty("complete", true)
  expect(await image.locator("img").evaluate((element: HTMLImageElement) => element.naturalWidth)).toBe(64)

  await image.click()
  const preview = page.locator('[data-component="image-preview"]')
  await expect(preview).toBeVisible()
  await expect(preview.getByRole("img", { name: "crash.png" })).toBeVisible()
  await page.keyboard.press("Escape")
  await expect(preview).toHaveCount(0)
})
