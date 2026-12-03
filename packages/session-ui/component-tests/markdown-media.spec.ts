import type { Page } from "@playwright/test"
import { expect, sourceURL, test } from "../../lab/playwright/test"

const fixture = sourceURL(new URL("./markdown.fixture.tsx", import.meta.url))

const ADDRESS = "https://t.example/p.gif"

// Each of these loaded a live image in `marked`'s output when the text was filtered with regexes instead: the parser
// and the filter read the same text two ways. Here the DOM the page holds is what is checked, and the network.
const hostile = {
  "a markdown image": `![chart](${ADDRESS})`,
  "a raw img": `<img src="${ADDRESS}" alt="chart">`,
  "backticks across a blank line": `\`a\n\n<img src="${ADDRESS}">\n\nb\``,
  "a backtick in a fence's info string": `\`\`\` x\`y\n<img src="${ADDRESS}">`,
  "a fence inside an HTML block": `<div>\n\`\`\`\n<img src="${ADDRESS}">\n</div>`,
  "an escaped backslash before the bang": `\\\\![x](${ADDRESS})`,
  "an indented image": `- item\n\n    ![x](${ADDRESS})`,
  "a reference image": `![x][r]\n\n[r]: ${ADDRESS}`,
  "a raw video": `<video src="${ADDRESS}" poster="${ADDRESS}" controls></video>`,
  "a raw audio with a source": `<audio controls><source src="${ADDRESS}"></audio>`,
  "a picture": `<picture><source srcset="${ADDRESS} 2x"><img src="${ADDRESS}"></picture>`,
  "an image inside a link": `[![x](${ADDRESS})](https://example.com)`,
  "a protocol-relative image": "![x](//t.example/p.gif)",
} satisfies Record<string, string>

async function mount(page: Page, text: string, media: "link" | "inline", streaming: boolean) {
  const requests: string[] = []

  await page.route("https://t.example/**", (route) => {
    requests.push(route.request().url())

    return route.fulfill({ status: 404 })
  })
  await page.evaluate(
    async ([fixture, text, media, streaming]) => {
      const { mountMarkdown, setMarkdownMedia } = await import(fixture)

      setMarkdownMedia(media)
      await mountMarkdown({ text, streaming })
    },
    [fixture, text, media, streaming] as const,
  )

  const root = page.getByTestId("markdown-fixture").locator('[data-component="markdown"]')

  await expect(root).toHaveAttribute("data-markdown-ready", "")
  // A load starts when the element is inserted; give it the time it needs to show up in `requests`.
  await page.waitForTimeout(400)

  return { root, requests }
}

/** Every element of the render that holds an address the browser would load. */
const loading = (root: ReturnType<Page["locator"]>) =>
  root.evaluate((element) =>
    Array.from(element.querySelectorAll("*")).flatMap((node) =>
      ["src", "srcset", "poster", "data", "background"].flatMap((name) =>
        node.hasAttribute(name) ? [`${node.localName}[${name}]`] : [],
      ),
    ),
  )

test.beforeEach(async ({ mount }) => {
  const root = await mount("components-markdown--complete-response")
  await expect(root.locator('[data-component="markdown"]')).toHaveAttribute("data-markdown-ready", "")
})

for (const streaming of [false, true]) {
  for (const [name, text] of Object.entries(hostile)) {
    test(`link media: ${name} loads nothing${streaming ? " while streaming" : ""}`, async ({ page }) => {
      const { root, requests } = await mount(page, text, "link", streaming)

      expect(await loading(root)).toEqual([])
      expect(requests).toEqual([])
    })
  }
}

test("link media: an image becomes a link to the same address, labelled by its alt", async ({ page }) => {
  const { root } = await mount(page, `See ![the chart](${ADDRESS}) above`, "link", false)
  const link = root.locator("a")

  await expect(link).toHaveCount(1)
  await expect(link).toHaveText("the chart")
  await expect(link).toHaveAttribute("href", ADDRESS)
  await expect(link).toHaveAttribute("target", "_blank")
})

test("link media: raw image and media tags are links too, not silence", async ({ page }) => {
  const image = await mount(page, `<img src="${ADDRESS}">`, "link", false)

  await expect(image.root.locator("a")).toHaveAttribute("href", ADDRESS)
})

test("link media: an image inside a link leaves one link, with the alt as its text", async ({ page }) => {
  const { root } = await mount(page, `[![logo](${ADDRESS})](https://example.com)`, "link", false)

  await expect(root.locator("a")).toHaveCount(1)
  await expect(root.locator("a")).toHaveAttribute("href", "https://example.com")
  await expect(root.locator("a")).toHaveText("logo")
})

test("link media: code that shows an image stays code", async ({ page }) => {
  const { root, requests } = await mount(
    page,
    `\`\`\`html\n<img src="${ADDRESS}">\n\`\`\`\n\nand \`![x](${ADDRESS})\``,
    "link",
    false,
  )

  await expect(root.locator("pre code")).toContainText(`<img src="${ADDRESS}">`)
  await expect(root.locator("p code")).toHaveText(`![x](${ADDRESS})`)
  expect(await loading(root)).toEqual([])
  expect(requests).toEqual([])
})

test("inline media (the default) keeps a remote image browser-owned", async ({ page }) => {
  const { root, requests } = await mount(page, `![chart](${ADDRESS})`, "inline", false)

  await expect(root.locator("img")).toHaveAttribute("src", ADDRESS)
  expect(requests).toEqual([ADDRESS])
})
