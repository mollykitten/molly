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
  "a data: image": "![x](data:image/png;base64,iVBORw0KGgo=)",
  "tags in capitals": `<IMG SRC="${ADDRESS}"><VIDEO SRC="${ADDRESS}" POSTER="${ADDRESS}"></VIDEO>`,
  "a srcset with spaces and no src": `<img srcset="  ${ADDRESS}  1x ,  ${ADDRESS} 2x ">`,
  "a picture with only a srcset": `<picture><source srcset="${ADDRESS}"></picture>`,
  "an svg image": `<svg width="10" height="10"><image href="${ADDRESS}" xlink:href="${ADDRESS}"/></svg>`,
  "an svg use": `<svg><use href="${ADDRESS}#x"/></svg>`,
  "an address written as entities": '<img src="https&#58;&#47;&#47;t.example/p.gif">',
  "an address in hex entities": '<img src="&#x68;ttps://t.example/p.gif" alt="x">',
  "an iframe": `<iframe src="${ADDRESS}"></iframe>`,
  "an embed": `<embed src="${ADDRESS}">`,
  "an object": `<object data="${ADDRESS}"></object>`,
  "a stylesheet link": `<link rel="stylesheet" href="${ADDRESS}">`,
  "a background in style": `<div style="background:url(${ADDRESS})">x</div><p style="background-image:image-set('${ADDRESS}' 1x)">y</p>`,
  "a table background": `<table background="${ADDRESS}"><tr><td>x</td></tr></table>`,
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

/** Everything in the render that makes the browser fetch, or could: an address in an attribute, a frame, a style. */
const loading = (root: ReturnType<Page["locator"]>) =>
  root.evaluate((element) =>
    Array.from(element.querySelectorAll("*")).flatMap((node) => {
      const tag = node.localName
      const found: string[] = []

      // The component's own icons are `<use href="#sprite-id">`, a reference inside the page; anything else is not.
      const inPage = tag === "use" && (node.getAttribute("href") ?? "").startsWith("#")

      if (/^(?:iframe|embed|object|link|image|use|base|script|frame|applet|input)$/.test(tag) && !inPage) found.push(`<${tag}>`)

      for (const name of ["src", "srcset", "poster", "data", "background", "xlink:href"])
        if (node.hasAttribute(name)) found.push(`${tag}[${name}]`)

      if (tag !== "a" && !inPage && node.hasAttribute("href")) found.push(`${tag}[href]`)

      if (/url\(|image-set\(/i.test(node.getAttribute("style") ?? "")) found.push(`${tag}[style=url]`)

      return found
    }),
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

test("link media: indented code that shows an image is code, not an image", async ({ page }) => {
  const { root, requests } = await mount(page, `Text.\n\n    <img src="${ADDRESS}">\n    ![x](${ADDRESS})`, "link", false)

  await expect(root.locator("pre code")).toContainText(`<img src="${ADDRESS}">`)
  await expect(root.locator("pre code")).toContainText(`![x](${ADDRESS})`)
  expect(await loading(root)).toEqual([])
  expect(requests).toEqual([])
})

test("link media: a message rendered before the switch is not served from the cache afterwards", async ({ page }) => {
  const requests: string[] = []

  await page.route("https://t.example/**", (route) => {
    requests.push(route.request().url())

    return route.fulfill({ status: 404 })
  })
  await page.evaluate(
    async ([fixture, text]) => {
      const { mountMarkdown, preloadMarkdown, setMarkdownMedia } = await import(fixture)

      // The entry is made while images are kept, as a message shown before the app set its mode would be.
      setMarkdownMedia("inline")
      await preloadMarkdown(text, "markdown-test")
      setMarkdownMedia("link")
      await mountMarkdown({ text, cached: true })
    },
    [fixture, `![chart](${ADDRESS})`] as const,
  )

  const root = page.getByTestId("markdown-fixture").locator('[data-component="markdown"]')

  await expect(root).toHaveAttribute("data-markdown-ready", "")
  await page.waitForTimeout(400)
  await expect(root.locator("a")).toHaveAttribute("href", ADDRESS)
  expect(await loading(root)).toEqual([])
  expect(requests).toEqual([])
})
