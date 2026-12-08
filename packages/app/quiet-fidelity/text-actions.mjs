// Text actions (the kit's LinkButton, `.qk-link`) carry a mark besides their color where the color alone is not enough
// (WCAG 1.4.1), measured on the Lab stories that draw them, in both themes:
//
//   muted       a muted action is nearly the color of the text beside it: it is underlined at rest
//   sentence    an action with text of its own parent around it, or marked `inline`, is part of a sentence: underlined at rest
//   standalone  any other action is not underlined at rest, is not the color of the text around it, and underlines on hover
//
//   LAB_URL=http://127.0.0.1:6418 node quiet-fidelity/text-actions.mjs     (Lab running, see README.md)
import { chromium } from "@playwright/test"
import { prepare } from "./prepare.mjs"

const base = process.env.LAB_URL ?? "http://127.0.0.1:6418"

// A story, and what to press first so the actions are on screen (a popover's trigger).
const STORIES = [
  { id: "quiet-kit-controls--controls" },
  { id: "quiet-kit-places--git-pr", click: '[data-quiet="gitTrigger"]' },
  { id: "quiet-kit-places--git-review-found", click: '[data-quiet="gitTrigger"]' },
  { id: "quiet-kit-places--place-environments", click: '[data-action="prompt-worktree"]' },
  { id: "quiet-notices--first-run-clone-form" },
  { id: "quiet-settings-environments--environments-editor" },
  { id: "quiet-shell--automations" },
  { id: "quiet-settings-usage--plenty" },
]

const failures = []
const expect = (ok, message) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${message}`)
  if (!ok) failures.push(message)
}

const browser = await chromium.launch({ channel: "chrome" })

for (const theme of ["light", "dark"]) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", deviceScaleFactor: 1 })
  const page = await context.newPage()
  await prepare(page, { theme })

  for (const story of STORIES) {
    await page.goto(`${base}/?id=${story.id}&globals=theme:${theme}`)
    await page.locator(".q-root").first().waitFor({ timeout: 30000 })
    await page.waitForTimeout(900)
    if (story.click) {
      await page.locator(story.click).first().click()
      await page.waitForTimeout(500)
    }

    const links = await page.evaluate(() =>
      [...document.querySelectorAll(".qk-link")]
        .filter((el) => el.getBoundingClientRect().width > 0 && !el.disabled)
        .map((el, index) => {
          el.setAttribute("data-text-action", String(index))
          const own = getComputedStyle(el)
          const parent = el.parentElement
          const text = [...(parent?.childNodes ?? [])].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent.trim() !== "")
          const inline = el.hasAttribute("data-inline")

          return {
            index,
            label: el.textContent.trim().slice(0, 40),
            muted: el.getAttribute("data-tone") === "muted",
            sentence: text || inline,
            underlined: own.textDecorationLine.includes("underline"),
            color: own.color,
            around: parent ? getComputedStyle(parent).color : "",
          }
        }),
    )

    expect(links.length > 0, `${theme} ${story.id}: text actions on screen (${links.length})`)

    for (const link of links) {
      const name = `${theme} ${story.id} "${link.label}"`

      if (link.muted) expect(link.underlined, `${name}: muted, underlined at rest`)
      else if (link.sentence) expect(link.underlined, `${name}: in a sentence, underlined at rest`)
      else {
        expect(!link.underlined, `${name}: stands alone, no underline at rest`)
        expect(link.color !== link.around, `${name}: not the color of the text around it (${link.color})`)
      }
    }

    // One standalone action per story: the underline comes on hover.
    const alone = links.find((link) => !link.muted && !link.sentence)
    if (alone) {
      const target = page.locator(`[data-text-action="${alone.index}"]`)
      await target.hover()
      await page.waitForTimeout(150)
      const hovered = await target.evaluate((el) => getComputedStyle(el).textDecorationLine.includes("underline"))
      expect(hovered, `${theme} ${story.id} "${alone.label}": underlined on hover`)
    }
  }

  await context.close()
}

await browser.close()

if (failures.length) {
  console.log(`\n${failures.length} failed`)
  process.exit(1)
}
console.log("\nall text actions carry a mark besides their color")
