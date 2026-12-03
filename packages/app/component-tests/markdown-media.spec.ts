import { expect, sourceURL, test } from "../../lab/playwright/test"

const fixture = sourceURL(new URL("./markdown-media.fixture.tsx", import.meta.url))

const ADDRESS = "https://t.example/p.gif"

// Markdown has one sanitizer, so the mode the app sets when it starts reaches every surface that renders it: the
// transcript, the plugin host's `ui.Markdown`, the artifact viewer and the btw panel (the last two mount the session
// UI's `Markdown` directly).

test.beforeEach(async ({ mount }) => {
  const root = await mount("components-markdown--complete-response")
  await expect(root.locator('[data-component="markdown"]')).toHaveAttribute("data-markdown-ready", "")
})

async function surfaces(page: import("@playwright/test").Page, install: boolean) {
  const requests: string[] = []

  await page.route("https://t.example/**", (route) => {
    requests.push(route.request().url())

    return route.fulfill({ status: 404 })
  })
  await page.evaluate(
    async ([fixture, text, install]) => {
      const { installMarkdownMedia, mountSurfaces } = await import(fixture)

      if (install) installMarkdownMedia()
      mountSurfaces(text)
    },
    [fixture, `See ![the chart](${ADDRESS}) and <img src="${ADDRESS}" alt="raw">.`, install] as const,
  )
  await expect(page.getByTestId("surfaces").locator('[data-component="markdown"]')).toHaveCount(2)
  await expect(page.getByTestId("surfaces").locator('[data-component="markdown"][data-markdown-ready]')).toHaveCount(2)
  await page.waitForTimeout(400)

  return requests
}

for (const surface of ["plugin", "direct"]) {
  test(`the app's media mode turns an image into a link in the ${surface} surface`, async ({ page }) => {
    const requests = await surfaces(page, true)
    const root = page.getByTestId(surface)

    await expect(root.locator("img")).toHaveCount(0)
    await expect(root.locator("a")).toHaveCount(2)
    await expect(root.locator("a").first()).toHaveAttribute("href", ADDRESS)
    await expect(root.locator("a").first()).toHaveText("the chart")
    await expect(root.locator("[src], [srcset], [poster]")).toHaveCount(0)
    expect(requests).toEqual([])
  })
}

test("without the app's startup the session UI keeps images, as its own default says", async ({ page }) => {
  const requests = await surfaces(page, false)

  await expect(page.getByTestId("plugin").locator("img")).toHaveCount(2)
  expect(requests.length).toBeGreaterThan(0)
})
