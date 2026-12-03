import { expect, test } from "@playwright/test"
import { openSession } from "../utils/workspace"
import { base64Encode } from "@opencode/util/encode"

test("new tab selection and closing stay in the focused pane", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const directory = "C:/OpenCode/PaneNewTabs"
  const key = `local\u0000${base64Encode(directory)}/ses_panenewtabs`

  await openSession(page, {
    name: "PaneNewTabs",
    fileList: () => [],
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      panes: { ses_panenewtabs: { review: true } },
      storage: {
        "opencode.global.dat:layout": {
          sessionTabs: {
            [key]: {
              all: ["file://README.md", "file://notes.md"],
              active: "file://README.md",
              panes: { "file://notes.md": "split" },
              selected: { side: "file://README.md", split: "file://notes.md" },
            },
          },
        },
      },
    },
  })

  const side = page.locator('[data-pane-content="side"]')
  const split = page.locator('[data-pane-content="split"]')
  const mod = (await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform))) ? "Meta" : "Control"
  const sideTabs = side.getByRole("tab", { name: "New tab", exact: true })
  const splitTabs = split.getByRole("tab", { name: "New tab", exact: true })
  await expect(side.getByRole("tab", { name: "README.md", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(split.getByRole("tab", { name: "notes.md", exact: true })).toHaveAttribute("aria-selected", "true")

  await side.getByRole("button", { name: "Add tab", exact: true }).click()
  await expect(sideTabs).toHaveCount(1)
  await side.getByRole("button", { name: "Add tab", exact: true }).click()
  await expect(sideTabs).toHaveCount(2)
  // Pick the older New tab, so a fallback to the newest one cannot pass unnoticed.
  await sideTabs.nth(0).click()
  await expect(sideTabs.nth(0)).toHaveAttribute("aria-selected", "true")

  await split.getByRole("button", { name: "Add tab", exact: true }).click()
  await expect(splitTabs).toHaveAttribute("aria-selected", "true")
  await expect(sideTabs.nth(0)).toHaveAttribute("aria-selected", "true")
  await expect(sideTabs.nth(1)).toHaveAttribute("aria-selected", "false")

  await splitTabs.click()
  await splitTabs.press(`${mod}+w`)
  await expect(splitTabs).toHaveCount(0)
  await expect(split.getByRole("tab", { name: "notes.md", exact: true })).toHaveAttribute("aria-selected", "true")
  await expect(sideTabs).toHaveCount(2)
  await expect(sideTabs.nth(0)).toHaveAttribute("aria-selected", "true")

  // With focus on the region itself, close falls back to the active pane, not another pane's New tab.
  await split.getByRole("tab", { name: "notes.md", exact: true }).click()
  await page.locator("#review-panel").focus()
  await page.keyboard.press(`${mod}+w`)
  await expect(split).toHaveCount(0)
  await expect(sideTabs).toHaveCount(2)
  await expect(sideTabs.nth(0)).toHaveAttribute("aria-selected", "true")
})

test("closing another pane's tab keeps the side pane's New tab", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  const directory = "C:/OpenCode/OtherPaneClose"
  const key = `local\u0000${base64Encode(directory)}/ses_otherpaneclose`

  await openSession(page, {
    name: "OtherPaneClose",
    fileList: () => [],
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      panes: { ses_otherpaneclose: { review: true } },
      storage: {
        "opencode.global.dat:layout": {
          sessionTabs: {
            // The side pane selects nothing of its own, so it shows its fallback tab while the split pane is active.
            [key]: {
              all: ["review:changes", "file://README.md", "file://notes.md"],
              active: "file://notes.md",
              panes: { "file://notes.md": "split" },
              selected: { split: "file://notes.md" },
            },
          },
        },
      },
    },
  })

  const side = page.locator('[data-pane-content="side"]')
  const split = page.locator('[data-pane-content="split"]')
  const sideNewTab = side.getByRole("tab", { name: "New tab", exact: true })
  await expect(side.getByRole("tab", { name: "README.md", exact: true })).toHaveAttribute("aria-selected", "true")

  await side.getByRole("button", { name: "Add tab", exact: true }).click()
  await expect(sideNewTab).toHaveAttribute("aria-selected", "true")

  // The selection falls back to the side pane's first tab, which is already listed there: no launcher opened it.
  await split.getByRole("tab", { name: "notes.md", exact: true }).hover()
  await split
    .locator('div[data-value="file://notes.md"]')
    .getByRole("button", { name: "Close tab", exact: true })
    .click()
  await expect(split).toHaveCount(0)
  await expect(sideNewTab).toHaveCount(1)
  await expect(sideNewTab).toHaveAttribute("aria-selected", "true")
})
