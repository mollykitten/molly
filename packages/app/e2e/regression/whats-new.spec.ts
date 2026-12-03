import { expect, test, type Page } from "@playwright/test"
import pkg from "../../package.json" with { type: "json" }
import { SERVER, type SeedInput } from "../utils/app"
import { expectAppVisible } from "../utils/waits"
import { mockWorkspace } from "../utils/workspace"

// The web app's version, which What's New compares with the version last seen.
const current = pkg.version

const SEEN = "opencode.global.dat:plugin.updater.seen"

// molly: What's New reads release notes bundled into the app (`updater/release-notes.json`, empty until the release
// build fills it in) and never requests opencode.ai/changelog.json. With nothing bundled it does not open. The dialog's
// own behavior is covered by its Lab page; this spec guards the privacy contract.

// A user who last saw 1.9.1, stored where the app kept it before the updater plugin owned What's New.
const upgraded = { storage: { "highlights.v1": { version: "1.9.1" } } }

// Each start ends with the current version seen, no dialog and no request to opencode.ai.
for (const row of [
  { name: "the first run only remembers the version", seed: {} },
  { name: "an upgrade shows nothing while no notes are bundled", seed: upgraded },
  {
    name: "a version seen before, stored as highlights.v1, shows nothing",
    seed: { storage: { "highlights.v1": { version: current } } },
  },
  {
    name: "release notes turned off before, in settings.v3, only remember the version",
    seed: { ...upgraded, settings: { general: { releaseNotes: false } } },
  },
]) {
  test(`What's New: ${row.name}`, async ({ page }) => {
    const requests: string[] = []
    page.on("request", (request) => {
      if (request.url().includes("opencode.ai")) requests.push(request.url())
    })
    await start(page, row.seed)
    await expect.poll(() => stored(page, SEEN)).toEqual({ version: current })
    expect(requests).toEqual([])
    await expect(page.getByRole("dialog")).toHaveCount(0)
  })
}

// FIXME(quiet): Quiet's Settings has no update check ("Check now" is gone, About lists the version only), so there is
// no way to reject a check and read its failure. Restore this once Settings gets the button back, or delete it if
// molly never checks for updates itself.
test.fixme("a rejected update check shows one failure title without repeating it as a description", async ({ page }) => {
  await mockWorkspace(page, { name: "UpdateCheck", sessions: [] })
  await page.goto(
    `/e2e/utils/settings-wsl.html?${new URLSearchParams({ server: SERVER, mode: "stopped", updater: "" })}`,
  )
  const settings = page.getByTestId("settings-screen")
  const check = settings.getByRole("button", { name: "Check now", exact: true })
  await expect(check).toBeEnabled()
  await check.click()
  await expect(page.getByText("Request failed", { exact: true })).toBeVisible()
  await expect(page.getByText("Request failed", { exact: true })).toHaveCount(1)
  await expect(page.getByText("You're up to date", { exact: true })).toHaveCount(0)
})

/** Opens Home over one empty project, with this storage, and waits until the window renders. */
async function start(page: Page, seed: SeedInput) {
  await mockWorkspace(page, { name: "Whats New", sessions: [], seed })
  await page.goto("/")
  await expectAppVisible(page.getByRole("button", { name: "Settings", exact: true }))
}

function stored(page: Page, key: string) {
  return page.evaluate((name) => localStorage.getItem(name), key).then((raw) => JSON.parse(raw ?? "null"))
}
