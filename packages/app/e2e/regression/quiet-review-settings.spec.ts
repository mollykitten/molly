import { mkdirSync } from "node:fs"
import { expect, test, type Page } from "@playwright/test"
import { Option, Schema } from "effect"
import { MollyReview } from "@opencode/schema/molly-review"
import { modelsView } from "../../src/quiet/fixture/models"
import { provider } from "../utils/app"
import { mockWorkspace } from "../utils/workspace"

// Settings, Models, pull request review: off until the person picks a model and turns it on, a switch that waits for the pick,
// and a picker that lists only models the review uses. The server's own rule (it refuses the same picks and an "on" without a
// model) is `packages/core/test/plugin/molly/pr-review.test.ts` and `git-rpc.test.ts`; here a small RPC plays it.
// `MOLLY_REVIEW_SHOTS=<dir>` also saves the three states in both themes.

test.use({ serviceWorkers: "block", viewport: { width: 1440, height: 900 } })

const SHOTS = process.env.MOLLY_REVIEW_SHOTS

const section = (page: Page) => page.locator('[data-quiet="reviewSection"]')

const Patch = Schema.Struct({ enabled: Schema.optionalKey(Schema.Boolean), model: Schema.optionalKey(Schema.NullOr(Schema.String)) })

const decodePatch = Schema.decodeUnknownOption(Patch)

/** What the server does with a write: the switch is on only with a model, and taking the model away turns it off. */
function apply(view: MollyReview.SettingsView, patch: typeof Patch.Type): MollyReview.SettingsView {
  const model = patch.model === null ? undefined : (patch.model ?? view.settings.model)

  if (model === undefined) return { settings: { enabled: false, maxCost: view.settings.maxCost } }

  return { settings: { enabled: patch.enabled ?? view.settings.enabled, model, maxCost: view.settings.maxCost } }
}

async function shoot(page: Page, name: string) {
  if (!SHOTS) return

  mkdirSync(SHOTS, { recursive: true })

  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.evaluate((value) => localStorage.setItem("opencode-color-scheme", value), scheme)
    await page.reload()
    await section(page).scrollIntoViewIfNeeded()
    await section(page).screenshot({ path: `${SHOTS}/settings-${name}-${scheme}.png` })
  }
}

test("the review is off until a model is picked, the switch waits for the pick, and the picker lists only models the review uses", async ({ page }) => {
  let view: MollyReview.SettingsView = { settings: { ...MollyReview.DEFAULTS } }
  const writes: unknown[] = []

  const rpc = ({ rpcID, method, input }: { rpcID: string; method: string; input: unknown }) => {
    // The rest of the Models page reads its roles from `molly.models`: the Lab's sample stands in.
    if (rpcID === "molly.models" && method === "read") return modelsView

    if (rpcID !== "molly.git") return undefined

    if (method === "reviewSettings") return view

    if (method !== "setReviewSettings") return undefined

    writes.push(input)
    view = apply(view, Option.getOrElse(decodePatch(input), () => ({})))

    return view
  }

  await mockWorkspace(page, {
    name: "QuietReviewSettings",
    sessions: [],
    provider: provider({ id: "glm-quiet", name: "GLM Quiet" }, { id: "deepseek-reasoner", name: "DeepSeek Reasoner" }),
    rpc,
  })
  await page.goto("/")
  await page.locator('[data-quiet="navSettings"]').click()
  await page.locator('[data-quiet="settingsNav"]').getByRole("link", { name: "Models", exact: true }).click()

  // Nothing picked: off, the switch cannot be turned on, and the row says what it waits for.
  const toggle = section(page).locator('[data-quiet="reviewSwitch"]')
  await expect(section(page)).toContainText("Not picked")
  await expect(section(page)).toContainText("Pick a model above to turn the review on.")
  await expect(toggle).toBeDisabled()
  await shoot(page, "no-model")

  // The picker offers the model the review can use, and not one that thinks before it answers.
  await section(page).locator(`[data-quiet="reviewPicker"]`).click()
  const options = page.getByRole("option")
  await expect(options.filter({ hasText: "glm-quiet" })).toHaveCount(1)
  await expect(options.filter({ hasText: "deepseek-reasoner" })).toHaveCount(0)
  await options.filter({ hasText: "glm-quiet" }).click()
  await expect.poll(() => writes).toEqual([{ model: "opencode/glm-quiet" }])

  // Picked, and still off until the person turns it on.
  await expect(toggle).toBeEnabled()
  await expect(toggle).not.toBeChecked()
  await shoot(page, "off")

  await toggle.click()
  await expect.poll(() => writes.at(-1)).toEqual({ enabled: true })
  await expect(toggle).toBeChecked()
  await shoot(page, "on")
})
