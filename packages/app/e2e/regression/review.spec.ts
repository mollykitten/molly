
import { expect, test, type Locator } from "@playwright/test"
import { SERVER, project } from "../utils/app"
import { openFileLauncher, reviewTabs } from "../utils/side-panel"
import { fileNode, openSession } from "../utils/workspace"

test.use({ viewport: { width: 1440, height: 900 } })

test("a created Git repository whose project refresh fails still refreshes the session without an error", async ({
  page,
}) => {
  await openSession(page, {
    name: "ReviewInitRefresh",
    project: { vcs: undefined },
    onVcsInit: () => undefined,
    sessions: [{ id: "ses_init_refresh", title: "Initialize Refresh" }],
    seed: {
      panes: { ses_init_refresh: { review: true } },
      storage: reviewTabs("C:/OpenCode/ReviewInitRefresh", "ses_init_refresh"),
    },
  })
  const panel = page.locator("#review-panel")
  const init = panel.getByRole("button", { name: "Create Git repository", exact: true })
  await expect(init).toBeEnabled()

  // The repository is created; the project list refresh after it fails.
  await page.route(/\/api\/project(\?|$)/, (route) =>
    route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: {} }),
  )
  const created = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/vcs/init")
  const project = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/project")
  const session = page.waitForResponse((item) => new URL(item.url()).pathname === "/api/session/ses_init_refresh")
  await init.click()
  expect((await created).status()).toBe(204)
  expect((await project).status()).toBe(500)
  expect((await session).status()).toBe(200)
  await expect(panel.getByRole("button", { name: "Creating Git repository…", exact: true })).toHaveCount(0)
  await expect(page.getByText("Request failed", { exact: true })).toHaveCount(0)
})

test("opens file picker launchers when randomUUID is unavailable on insecure HTTP origins", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(globalThis, "isSecureContext", { configurable: true, value: false })
    Object.defineProperty(globalThis.crypto, "randomUUID", { configurable: true, value: undefined })
  })

  await openSession(page, {
    name: "ReviewOpenFileInsecure",
    seed: { panes: { ses_reviewopenfileinsecure: { review: true } } },
  })

  const panel = page.locator("#review-panel")
  const tab = panel.getByRole("tab", { name: "Open file", exact: true })
  await openFileLauncher(panel)
  await expect(tab).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByRole("combobox", { name: "Filter files" })).toBeFocused()

  await openFileLauncher(panel)
  await expect(tab).toHaveCount(2)
})

for (const listed of [false, true]) {
  test(`the open file heading names a subfolder session ${listed ? "after its sidebar project" : "after its folder"}`, async ({
    page,
  }) => {
    const root = "C:/OpenCode/BrowserRepo"
    const directory = `${root}/packages/app`
    await openSession(page, {
      name: "BrowserRepo",
      sessions: [{ id: "ses_browserrepo", title: "BrowserRepo", directory }],
      fileList: (path) => (path ? [] : [fileNode(directory, "README.md")]),
      // The server also lists the subfolder as its own project, renamed.
      ...(listed && {
        projects: [
          project({ id: "proj_browserrepo", directory: root, name: "BrowserRepo" }),
          project({ id: "proj_browserrepo_app", directory, name: "Custom app" }),
        ],
      }),
      seed: { panes: { ses_browserrepo: { review: true } } },
    })
    const panel = page.locator("#review-panel")
    await openFileLauncher(panel)
    await expect(panel.getByRole("treeitem", { name: "README.md" })).toBeVisible()
    await expect(panel.locator('[data-slot="session-review-v2-sidebar-title"]')).toHaveText(
      listed ? "Custom app" : "app",
    )
  })
}

test("file tree expands Windows paths and scrolls long names in both directions", async ({ page }) => {
  const directory = "C:/OpenCode/OpenFileExpand"
  const longFilename = "a-very-long-file-name-that-must-overflow-the-file-sidebar-instead-of-being-truncated.ts"
  const longPath = `frontend/${longFilename}`
  await openSession(page, {
    name: "OpenFileExpand",
    vcsDiff: [
      {
        file: longPath,
        additions: 1,
        deletions: 0,
        status: "added",
        patch: "@@ -0,0 +1 @@\n+export const added = true\n",
      },
    ],
    fileList: (path) => {
      if (path === "frontend\\" || path === "frontend") {
        return [
          fileNode(directory, "frontend/nested", "directory"),
          { ...fileNode(directory, "frontend/app.ts"), path: "frontend\\app.ts" },
          { ...fileNode(directory, longPath), path: `frontend\\${longFilename}` },
          // Short rows below the long one, so it can scroll out of view.
          ...Array.from({ length: 80 }, (_, index) => {
            const name = `file-${String(index).padStart(2, "0")}.ts`

            return { ...fileNode(directory, `frontend/${name}`), path: `frontend\\${name}` }
          }),
        ]
      }

      if (path === "frontend/nested") return [fileNode(directory, "frontend/nested/child.ts")]

      if (path) return []

      return [
        { ...fileNode(directory, "frontend", "directory"), name: "", path: "frontend\\" },
        fileNode(directory, "README.md"),
      ]
    },
    findFiles: ({ query }) => (longPath.includes(query) ? [fileNode(directory, longPath)] : []),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      panes: { ses_openfileexpand: { review: true } },
      storage: { "opencode.global.dat:review-panel-v2": { sidebarOpened: true } },
    },
  })

  const panel = page.locator("#review-panel")
  await openFileLauncher(panel)
  await expect(panel.getByRole("tab", { name: "Open file" })).toHaveAttribute("aria-selected", "true")
  const sidebar = panel.locator('[data-component="session-review-v2-sidebar-root"]')
  const frontend = panel.locator('[data-type="item"][data-item-path="frontend/"]')
  await expect(frontend.getByText("frontend", { exact: true })).toBeVisible()
  await expect(frontend).toHaveAttribute("aria-expanded", "false")
  await frontend.click()
  await expect(frontend).toHaveAttribute("aria-expanded", "true")

  const nested = panel.locator('[data-type="item"][data-item-path="frontend/nested/"]')
  await nested.click()
  const child = panel.locator('[data-type="item"][data-item-path="frontend/nested/child.ts"]')
  await expect(child).toBeVisible()
  await expect(child.locator('[data-item-section="spacing-item"]')).toHaveCount(2)

  // Every ancestor guide runs through its folder's chevron, not just the first indentation level.
  const guideOffset = () =>
    child.evaluate((element) => {
      const root = element.getRootNode()

      if (!(root instanceof ShadowRoot)) throw new Error("Expected the file tree's shadow root")

      return Math.max(
        ...Array.from(element.querySelectorAll<HTMLElement>('[data-item-section="spacing-item"]'), (guide) => {
          const folder = Array.from(root.querySelectorAll<HTMLElement>('[data-type="item"]')).find(
            (row) => row.dataset.itemPath === guide.dataset.ancestorPath,
          )!

          const icon = folder.querySelector('[data-item-section="icon"]')!.getBoundingClientRect()
          const line = guide.getBoundingClientRect()
          const center = getComputedStyle(guide).direction === "rtl" ? line.right - 0.5 : line.left + 0.5

          return Math.abs(center - (icon.left + icon.width / 2))
        }),
      )
    })

  await expect.poll(guideOffset).toBeLessThanOrEqual(0.5)

  const viewport = sidebar.locator('[data-slot="session-review-v2-sidebar-viewport"]')
  const longRow = panel.locator(`[data-type="item"][data-item-path="${longPath}"]`)
  const content = longRow.locator('[data-item-section="content"]')
  const status = longRow.locator('[data-item-section="git"]')
  await expect(longRow).toBeVisible()
  await expect(content).toHaveAttribute("title", longFilename)
  // The name is never clipped: the tree scrolls sideways and the change letter sticks to the pane's edge.
  await expect
    .poll(() => content.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBeLessThanOrEqual(0)
  await expect
    .poll(() =>
      longRow.evaluate((element) => {
        const scroll = element.closest("[data-file-tree-virtualized-scroll]")!

        return scroll.scrollWidth - scroll.clientWidth
      }),
    )
    .toBeGreaterThan(0)
  await expect(status).toHaveText("A")
  await expect.poll(() => statusInset(status, "right")).toBeLessThanOrEqual(24)
  const treeScroll = panel.locator(".opencode-pierre-file-tree")

  const scrollTree = (position: { left?: number; top?: number }) =>
    treeScroll.evaluate((element, position) => {
      const scroll = element.shadowRoot!.querySelector<HTMLElement>("[data-file-tree-virtualized-scroll]")!

      if (position.left !== undefined) scroll.scrollLeft = position.left

      if (position.top !== undefined) scroll.scrollTop = position.top

      return { left: scroll.scrollLeft, overflow: scroll.scrollWidth - scroll.clientWidth }
    }, position)

  await scrollTree({ left: 1_000_000 })
  await expect.poll(() => statusInset(status, "right")).toBeLessThanOrEqual(24)
  // The tree keeps the long row's width after it scrolls out of view, so the sideways position holds.
  await scrollTree({ top: 1_000_000 })
  await expect(longRow).toHaveCount(0)
  await expect.poll(async () => (await scrollTree({})).overflow).toBeGreaterThan(0)
  await expect.poll(async () => (await scrollTree({})).left).toBeGreaterThan(0)
  await scrollTree({ left: 0, top: 0 })
  await viewport.evaluate((element) => element.setAttribute("dir", "rtl"))
  await expect.poll(guideOffset).toBeLessThanOrEqual(0.5)
  await expect.poll(() => statusInset(status, "left")).toBeLessThanOrEqual(24)
  await frontend.focus()
  await page.keyboard.press("ArrowRight")
  await expect(frontend).toHaveAttribute("aria-expanded", "false")
  await page.keyboard.press("ArrowLeft")
  await expect(frontend).toHaveAttribute("aria-expanded", "true")
  await viewport.evaluate((element) => element.removeAttribute("dir"))

  const filter = panel.getByRole("combobox", { name: "Filter files" })
  await filter.fill(longFilename)
  const filteredOption = panel.getByRole("option", { name: longFilename })
  await expect(filteredOption.locator('svg[data-icon-token="typescript"]')).toBeVisible()
  const filteredStatus = filteredOption.locator('[data-slot="file-tree-v2-change"]')
  await expect(filteredStatus).toHaveText("A")
  await expect.poll(() => viewport.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeGreaterThan(0)
  await expect.poll(() => statusInset(filteredStatus, "right")).toBeLessThanOrEqual(24)
  await viewport.hover()
  await page.mouse.wheel(1_000, 0)
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0)
  await expect.poll(() => statusInset(filteredStatus, "right")).toBeLessThanOrEqual(24)
  await viewport.evaluate((element) => {
    element.setAttribute("dir", "rtl")
    element.scrollLeft = -1_000_000
  })
  await expect.poll(() => viewport.evaluate((element) => element.scrollLeft)).toBeLessThan(0)
  await expect.poll(() => statusInset(filteredStatus, "left")).toBeLessThanOrEqual(24)
  await viewport.evaluate((element) => {
    element.removeAttribute("dir")
    element.scrollLeft = 0
  })

  await filter.fill("")
  await panel.locator('[data-type="item"][data-item-path="frontend/app.ts"]').click()
  await expect(panel.getByRole("tab", { name: "app.ts" })).toHaveAttribute("aria-selected", "true")
  await expect(panel.getByText("contents:frontend/app.ts", { exact: true })).toBeVisible()
})

test("video files stream into the viewer behind a loading state, open into the preview, and come back on Escape without remounting", async ({
  page,
}) => {
  const directory = "C:/OpenCode/ReviewVideo"
  const file = "arcade-update-draft.mp4"

  const head = Buffer.from(
    "AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAAAhmcmVlAAAAMm1kYXSCSYNCAAPwAjYAOCQcGEIAADBgAABYS///mpmB/////7FMC////+OkgAAAAAL+bW9vdgAAAGxtdmhkAAAAAAAAAAAAAAAAAAAD6AAAA+gAAQAAAQAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAgAAAil0cmFrAAAAXHRraGQAAAADAAAAAAAAAAAAAAABAAAAAAAAA+gAAAAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAABAAAAAAAAAAAAAAAAAABAAAAAAEAAAAAkAAAAAAAkZWR0cwAAABxlbHN0AAAAAAAAAAEAAAPoAAAAAAABAAAAAAGhbWRpYQAAACBtZGhkAAAAAAAAAAAAAAAAAABAAAAAQABVxAAAAAAALWhkbHIAAAAAAAAAAHZpZGUAAAAAAAAAAAAAAABWaWRlb0hhbmRsZXIAAAABTG1pbmYAAAAUdm1oZAAAAAEAAAAAAAAAAAAAACRkaW5mAAAAHGRyZWYAAAAAAAAAAQAAAAx1cmwgAAAAAQAAAQxzdGJsAAAAqHN0c2QAAAAAAAAAAQAAAJh2cDA5AAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAEAAJABIAAAASAAAAAAAAAABF0xhdmM2My4xLjEwMiBsaWJ2cHgtdnA5AAAAAAAAAAAAGP//AAAAFHZwY0MBAAAAAAqCAgICAAAAAAAKZmllbAEAAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAAAJxAAAAAAAAAAGHN0dHMAAAAAAAAAAQAAAAEAAEAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAABRzdHN6AAAAAAAAACoAAAABAAAAFHN0Y28AAAAAAAAAAQAAACwAAABhdWR0YQAAAFltZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAACxpbHN0AAAAJKl0b28AAAAcZGF0YQAAAAEAAAAATGF2ZjYzLjEuMTAy",
    "base64",
  )

  const mp4 = Buffer.alloc(38_400_000)

  head.copy(mp4)
  mp4.writeUInt32BE(mp4.length - head.length, head.length)
  mp4.write("free", head.length + 4, "ascii")

  await openSession(page, {
    name: "ReviewVideo",
    fileList: (path) => (path ? [] : [fileNode(directory, file)]),
    seed: {
      panes: { ses_reviewvideo: { review: true } },
    },
  })
  // The app only checks the file with a HEAD; the video element streams it with range requests, held until released.
  const ranged = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  await page.route(`**/api/fs/read/${file}*`, async (route) => {
    const headers = {
      "access-control-allow-origin": "*",
      "accept-ranges": "bytes",
      "content-type": "video/mp4",
      "content-disposition": `attachment; filename="${file}"`,
      "content-security-policy": "default-src 'none'; img-src 'self'; media-src 'self'; sandbox",
      "x-content-type-options": "nosniff",
    }

    if (route.request().method() === "HEAD")
      return route.fulfill({ status: 200, headers: { ...headers, "content-length": String(mp4.length) } })

    const range = /^bytes=(\d+)-(\d*)$/.exec((await route.request().headerValue("range")) ?? "")

    if (!range) return route.fulfill({ status: 200, headers, body: mp4 })
    ranged.resolve()
    await release.promise
    const start = Number(range[1])
    const end = Math.min(range[2] ? Number(range[2]) : mp4.length - 1, start + 4_000_000, mp4.length - 1)

    return route.fulfill({
      status: 206,
      headers: { ...headers, "content-range": `bytes ${start}-${end}/${mp4.length}` },
      body: mp4.subarray(start, end + 1),
    })
  })

  const panel = page.locator("#review-panel")
  await openFileLauncher(panel)
  await panel.getByRole("treeitem", { name: file }).click()
  await expect(panel.getByRole("tab", { name: file, exact: true })).toHaveAttribute("aria-selected", "true")

  const toolbar = panel.locator('[data-slot="artifact-toolbar"]')
  const stage = panel.locator('[data-slot="artifact-stage"]')
  const video = stage.locator('video[data-slot="artifact-media"]')
  const fullscreen = stage.getByRole("button", { name: "Enter full screen", exact: true })
  const preview = page.locator('[data-component="image-preview"]')
  const loading = stage.getByRole("status", { name: "Loading", exact: true })

  await ranged.promise
  await expect(loading).toBeVisible()
  expect(await video.getAttribute("src")).toMatch(new RegExp(`^${SERVER}/api/fs/read/${file}\\?`))
  release.resolve()
  await expect(loading).toHaveCount(0)
  await expect(video).toBeVisible()
  await expect(toolbar).toContainText("64 × 36")
  await expect(toolbar).toContainText("0:01")
  await expect(toolbar).toContainText("38.4 MB")
  await expect(panel.getByText(/Binary file/)).toHaveCount(0)
  const inlineBounds = (await stage.boundingBox())!
  expect(inlineBounds.width).toBeLessThan(1000)

  await video.evaluate((element) => {
    element.dataset.e2eProbe = "retained"
  })

  // The preview borrows the same element, so playback never restarts.
  await fullscreen.click()
  await expect(preview).toHaveAttribute("data-stage", "rest")
  await expect(preview.locator('video[data-e2e-probe="retained"]')).toBeVisible()
  await expect(video).toHaveCount(0)
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull()

  await page.keyboard.press("Escape")
  await expect(preview).toHaveCount(0)
  await expect(video).toHaveAttribute("data-e2e-probe", "retained")
  await expect.poll(() => stage.boundingBox()).toEqual(inlineBounds)

  await video.dblclick()
  await expect(preview).toHaveAttribute("data-stage", "rest")
  await page.mouse.click(8, 8)
  await expect(preview).toHaveCount(0)
  await expect(video).toHaveAttribute("data-e2e-probe", "retained")

  // Chromium's controls also answer a double click with native fullscreen, which covers the backdrop. Opting out with
  // controlslist="nofullscreen" would end their click-to-play as well.
  await video.click()
  await expect.poll(() => video.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0)
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull()
})

// A failed search used to read "No results found", as if the workspace had no such file.
test("a failed file search offers a retry instead of no results", async ({ page }) => {
  const directory = "C:/OpenCode/ReviewSearchFailure"
  await openSession(page, {
    name: "ReviewSearchFailure",
    fileList: () => [fileNode(directory, "README.md")],
    findFiles: (input) => (input.query === "nested" ? [fileNode(directory, "src/nested.ts")] : []),
    seed: { panes: { ses_reviewsearchfailure: { review: true } } },
  })
  const search = { failing: true }
  await page.route(/\/api\/fs\/find\?/, (route) => {
    if (!search.failing) return route.fallback()

    return route.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, json: {} })
  })
  const panel = page.locator("#review-panel")
  const filter = panel.getByRole("combobox", { name: "Filter files" })
  const failure = panel.getByRole("alert")

  await openFileLauncher(panel)
  await filter.fill("nested")
  await expect(failure.getByText("Couldn't search files", { exact: true })).toBeVisible()
  await expect(panel.getByText("No results found", { exact: true })).toHaveCount(0)
  await page.screenshot({ path: test.info().outputPath("file-search-failed.png"), animations: "disabled" })
  search.failing = false
  await failure.getByRole("button", { name: "Try again", exact: true }).click()
  await expect(panel.getByRole("option", { name: /nested\.ts/ })).toBeVisible()
  await expect(failure).toHaveCount(0)
})

test("Changes from a new tab keeps the file browser and preview open", async ({ page }) => {
  const directory = "C:/OpenCode/ReviewNewTabFile"
  await openSession(page, {
    name: "ReviewNewTabFile",
    fileList: (path) => (path ? [] : [fileNode(directory, "README.md")]),
    fileContent: (path) => ({ type: "text", content: `contents:${path}` }),
    seed: {
      panes: { ses_reviewnewtabfile: { review: true } },
      storage: { "opencode.global.dat:review-panel-v2": { sidebarOpened: false } },
    },
  })
  const panel = page.locator("#review-panel")
  const tab = (name: string) => panel.getByRole("tab", { name, exact: true })

  await openFileLauncher(panel)
  await expect(tab("Open file")).toHaveAttribute("aria-selected", "true")
  // The empty panel's own New tab stays beside the one the file browser replaced, so the added one is the last.
  await panel.getByRole("button", { name: "Add tab", exact: true }).click()
  await expect(tab("New tab").last()).toHaveAttribute("aria-selected", "true")
  await panel.getByRole("button", { name: /^Changes/ }).click()
  await expect(tab("Changes")).toHaveAttribute("aria-selected", "true")
  await expect(tab("Open file")).toHaveAttribute("aria-selected", "false")
  await tab("Changes").hover()
  await panel
    .locator('div[data-value="review:changes"]')
    .getByRole("button", { name: "Close tab", exact: true })
    .click()
  await tab("Open file").click()
  await panel.getByRole("treeitem", { name: "README.md" }).click()
  await expect(tab("README.md")).toHaveAttribute("aria-selected", "true")

  // Choosing Changes also leaves a single-click file preview open beside it.
  await panel.getByRole("button", { name: "Add tab", exact: true }).click()
  await expect(tab("New tab").last()).toHaveAttribute("aria-selected", "true")
  await panel.getByRole("button", { name: /^Changes/ }).click()
  await expect(panel.locator("#session-side-panel-review-tab")).toHaveAttribute("aria-selected", "true")
  await expect(tab("README.md")).toHaveCount(1)
})

async function statusInset(status: Locator, side: "left" | "right") {
  return status.evaluate((element, side) => {
    const root = element.getRootNode()
    const host = root instanceof ShadowRoot ? root.host : element
    const viewport = host.closest<HTMLElement>("[data-scrollable]")!.getBoundingClientRect()
    const box = element.getBoundingClientRect()

    return side === "right" ? viewport.right - box.right : box.left - viewport.left
  }, side)
}
