import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { provider } from "../utils/app"
import { assistantMessage, shell, textPart, toolPart, userMessage, userText } from "../utils/timeline"
import { openSession } from "../utils/workspace"

// Screenshots of the plan in both themes, 1440x900, for the pull request. Skipped unless DD_SHOTS names the directory:
//   DD_SHOTS=~/dev/molly-smoke/dd-plan CI=1 PLAYWRIGHT_CHANNEL=chrome bunx playwright test quiet-plan-shots

const dir = process.env.DD_SHOTS

test.skip(!dir, "set DD_SHOTS to take the screenshots")

test.use({ viewport: { width: 1440, height: 900 } })

const model = { id: "quiet-model", name: "Quiet Model" }

const sessionID = "ses_plan_shots"

const childID = `ses_shots${"0".repeat(21)}`

const created = 1700000000000

const steps = [
  { content: "Read the parser and its tests", status: "completed" },
  { content: "Reproduce the failing case", status: "completed" },
  { content: "Fix the tokenizer", status: "completed" },
  { content: "Run the parser tests", status: "in_progress" },
  { content: "Write the notes", status: "pending", session: childID },
  { content: "Open the pull request", status: "skipped" },
] as const

const shot = async (page: Page, name: string, theme: string) => {
  mkdirSync(dir!, { recursive: true })
  await page.waitForTimeout(400)
  await page.screenshot({ path: join(dir!, `${name}.${theme}.png`) })
}

for (const theme of ["light", "dark"] as const) {
  test(`plan, ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })

    const ask = userMessage([userText("The parser drops the last token. Fix it and write the notes.", { id: "prt_ask" })], { id: "msg_ask", created })

    const reply = assistantMessage(
      [
        textPart("prt_reply", "The tokenizer lost the final token at the end of input. It is fixed; running the tests now."),
        toolPart("tool_plan", "update_plan", "completed", { advance: true }, { metadata: { plan: steps.map((item) => ({ ...item })) }, output: "Plan updated" }),
        shell("tool_tests", "completed", "46 passed", "bun test src/parser"),
      ],
      { id: "msg_reply", parentID: ask.id, created: created + 1000 },
    )

    await openSession(page, {
      name: "QuietPlan",
      provider: provider(model),
      sessions: [
        {
          id: sessionID,
          title: "Parser drops the last token",
          model: { id: model.id, providerID: "opencode" },
          time: { created, updated: created },
          ...{ metadata: { "molly.plan": { sessionID, steps } } },
        },
        { id: childID, title: "Write the notes", time: { created: created + 500, updated: created + 500 } },
      ],
      pageMessages: (id) => ({ items: id === sessionID ? [ask, reply] : [] }),
      sessionStatus: () => ({ [childID]: { type: "running" } }),
    })

    const card = page.locator('[data-quiet="plan"]')
    await expect(card).toBeVisible()
    await expect(page.locator('[data-quiet="planProgress"]')).toHaveText("3/6")
    await shot(page, "plan-collapsed", theme)

    await card.getByRole("button").click()
    await expect(card.getByRole("listitem")).toHaveCount(6)
    await expect(card.getByRole("img", { name: "Working" })).toBeVisible()
    await shot(page, "plan-open", theme)
  })
}
