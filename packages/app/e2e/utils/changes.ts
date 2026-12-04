import type { Page } from "@playwright/test"
import { provider } from "./app"
import type { MockServerConfig } from "./mock-server"
import { assistantMessage, textPart, userMessage, userText } from "./timeline"
import { openSession } from "./workspace"

/** A full-file patch the way snapshots and `git diff` give it: one hunk spanning the file (equal line counts). */
export function fullPatch(file: string, before: string, after: string) {
  const old = before.split("\n").slice(0, -1)
  const next = after.split("\n").slice(0, -1)
  const body = old.flatMap((line, index) => (line === next[index] ? [` ${line}`] : [`-${line}`, `+${next[index]}`]))

  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -1,${old.length} +1,${next.length} @@`,
    ...body,
    "",
  ].join("\n")
}

export type MockChange = { file: string; before: string; after: string }

export const diffOf = (change: MockChange) => {
  const patch = fullPatch(change.file, change.before, change.after)

  return {
    file: change.file,
    patch,
    status: "modified" as const,
    additions: patch.split("\n").filter((line) => line.startsWith("+") && !line.startsWith("+++")).length,
    deletions: patch.split("\n").filter((line) => line.startsWith("-") && !line.startsWith("---")).length,
  }
}

const lines = (count: number, edit: Record<number, string> = {}) =>
  `${Array.from({ length: count }, (_, index) => edit[index + 1] ?? `line ${index + 1} of the file`).join("\n")}\n`

/** Two files with edits far enough apart to be separate changes, so a file has more than one to revert. */
export const CHANGES: MockChange[] = [
  {
    file: "src/server.ts",
    before: lines(30),
    after: lines(30, { 3: "const port = 4096", 24: "const host = '127.0.0.1'" }),
  },
  { file: "README.md", before: lines(6), after: lines(6, { 2: "Molly runs agents in parallel." }) },
]

export const sessionID = "ses_quiet_changes"

/**
 * A session whose agent changed two files; the side panel is open on the Inspector. The mock keeps the files in
 * `files`: a restore puts a file back to its `before`, a write replaces its `after`, and the diffs follow.
 */
export async function openChanges(
  page: Page,
  input: {
    changes?: MockChange[]
    onRestore?: (input: { from?: string; scope?: string; files: string[] }) => void
    /** Throwing answers the restore with an error, as a busy session does. */
    failRestore?: Error
    onWrite?: (input: { path: string; body: string }) => void
    onPrompt?: NonNullable<MockServerConfig["onPrompt"]>
    name?: string
  } = {},
) {
  const model = { id: "quiet-model", name: "Quiet Model" }
  const ask = userMessage([userText("Change the server", { id: "prt_changes_user" })], { id: "msg_changes_user" })
  const reply = assistantMessage([textPart("prt_changes_reply", "Done.")], { id: "msg_changes_reply", parentID: ask.id })
  const files = (input.changes ?? CHANGES).map((change) => ({ ...change }))
  const requests: string[] = []
  const restores: { from?: string; scope?: string; files: string[] }[] = []
  const current = () => files.filter((change) => change.before !== change.after).map(diffOf)

  const workspace = await openSession(page, {
    name: input.name ?? "QuietChanges",
    sessions: [{ id: sessionID, title: "Change the server", model: { id: model.id, providerID: "opencode" } }],
    provider: provider(model),
    pageMessages: () => ({ items: [ask, reply] }),
    sessionStatus: () => ({ [sessionID]: { type: "idle" } }),
    sessionDiff: ({ scope }) => {
      requests.push(`session:${scope ?? "turn"}`)

      return current()
    },
    vcsDiff: () => current(),
    onRestore: (restore) => {
      if (input.failRestore) throw input.failRestore
      restores.push(restore)
      input.onRestore?.(restore)

      for (const change of files) if (restore.files.includes(change.file)) change.after = change.before
    },
    // What a file holds now is what the agent left in it.
    fileContent: (path) => ({ type: "text", content: files.find((change) => change.file === path)?.after ?? "" }),
    onFileWrite: (write) => {
      input.onWrite?.({ path: write.path, body: write.body })
      const change = files.find((item) => item.file === write.path)

      if (change) change.after = write.body
    },
    onPrompt: input.onPrompt,
    seed: { panes: { [sessionID]: { review: true } } },
  })

  return { ...workspace, files, requests, restores }
}
