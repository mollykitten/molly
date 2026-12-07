import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { expect, test, type Page } from "@playwright/test"
import { provider } from "../utils/app"
import { assistantMessage, shell, textPart, userMessage, userText } from "../utils/timeline"
import { openSession } from "../utils/workspace"

// Screenshots of rewinding to a message in both themes, 1440x900, for the pull request. Skipped unless DD_SHOTS names the
// directory:
//   DD_SHOTS=~/dev/molly-smoke/rewind/after CI=1 PLAYWRIGHT_CHANNEL=chrome bunx playwright test quiet-rewind-shots

const dir = process.env.DD_SHOTS

test.skip(!dir, "set DD_SHOTS to take the screenshots")

test.use({ viewport: { width: 1440, height: 900 } })

const model = { id: "quiet-model", name: "Quiet Model" }

const sessionID = "ses_rewind_shots"

const created = 1700000000000

const shot = async (page: Page, name: string, theme: string) => {
  mkdirSync(dir!, { recursive: true })
  await page.screenshot({ path: join(dir!, `${name}.${theme}.png`) })
}

const first = userMessage([userText("The parser drops the last token. Fix it.", { id: "prt_first" })], { id: "msg_first", created })

const firstReply = assistantMessage(
  [
    textPart("prt_first_reply", "The tokenizer lost the final token at the end of input. I changed `src/parser.ts` and `src/tokens.ts`."),
    shell("tool_first", "completed", "46 passed", "bun test src/parser"),
  ],
  { id: "msg_first_reply", parentID: first.id, created: created + 1000 },
)

const second = userMessage([userText("Now rename the helper to readToken everywhere.", { id: "prt_second" })], {
  id: "msg_second",
  created: created + 2000,
})

const secondReply = (files: string[]) => {
  const reply = assistantMessage([textPart("prt_second_reply", "Renamed. Three call sites changed and the tests still pass.")], {
    id: "msg_second_reply",
    parentID: second.id,
    created: created + 3000,
  })

  return files.length ? { ...reply, snapshot: { start: "snap_shots", files } } : reply
}

const files = ["src/parser.ts", "src/tokens.ts", "src/lexer.ts"]

const open = (page: Page, changed: string[]) =>
  openSession(page, {
    name: "QuietRewind",
    provider: provider(model),
    sessions: [
      {
        id: sessionID,
        title: "Parser drops the last token",
        model: { id: model.id, providerID: "opencode" },
        time: { created, updated: created },
      },
    ],
    pageMessages: () => ({ items: [first, firstReply, second, secondReply(changed)] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" } }),
    // A sub-session of the same folder also changed the last file, so the question and the line after it say it stays.
    revertPreview: () => ({ files: changed.slice(0, 2), kept: changed.slice(2) }),
    revertResult: () => ({
      files: changed.slice(0, 2).map((file) => ({ file, status: "modified", additions: 3, deletions: 1, patch: "" })),
      kept: changed.slice(2),
    }),
  })

for (const theme of ["light", "dark"] as const) {
  test(`rewind, ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    await open(page, files)

    const row = page.locator(".qk-bubble-row").filter({ hasText: "Now rename" })

    await row.hover()
    await expect(row.getByRole("button", { name: "Rewind to here" })).toBeVisible()
    await shot(page, "conversation", theme)

    await row.getByRole("button", { name: "Rewind to here" }).click()
    const dialog = page.getByRole("dialog", { name: "Rewind to this message?" })

    await expect(dialog).toBeVisible()
    await shot(page, "confirm", theme)

    await dialog.getByRole("button", { name: "Rewind" }).click()
    await expect(page.locator('[data-quiet="rewound"]')).toBeVisible()
    await expect(page.locator('[data-component="composer-editor"]')).toHaveText("Now rename the helper to readToken everywhere.")
    await shot(page, "rewound", theme)
  })

  test(`rewind of a conversation with no file changes, ${theme}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
    await open(page, [])

    await page.locator(".qk-bubble-row").filter({ hasText: "Now rename" }).getByRole("button", { name: "Rewind to here" }).click()
    await expect(page.getByRole("dialog", { name: "Rewind to this message?" })).toBeVisible()
    await shot(page, "confirm-conversation-only", theme)
  })
}
