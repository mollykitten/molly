import { describe, expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"

// The terminal of the Terminal tab is the user's own: no agent tool reads it, and what it shows reaches the model only
// when the user sends a selection to the chat from the tab. The one way to read a terminal's screen on the server is
// `PersistentPty.read` (served as `persistentPty.read` and offered to server plugins as `experimental.terminal.read`).
// This test fails when something that runs for the agent starts using it, so adding such a use is a decision, not a drift.

const packages = path.resolve(import.meta.dir, "../..")

const AGENT_SIDE = [
  "core/src/tool",
  "core/src/session",
  "core/src/codemode",
  "core/src/agent.ts",
  "core/src/command.ts",
  "plugin-browser/src",
  "plugin-design/src",
  "plugin-molly-learn/src",
  "plugin-team/src",
  "plugins",
]

const READS_A_TERMINAL = /terminal\.read\b|persistentPty\.read\b|PersistentPty\.read\b|persistentPty\.snapshot\b/

function* sources(target: string): Generator<string> {
  const stat = fs.statSync(target, { throwIfNoEntry: false })

  if (!stat) return

  if (stat.isFile()) {
    if (/\.(ts|tsx)$/.test(target) && !/\.test\./.test(target)) yield target

    return
  }

  for (const entry of fs.readdirSync(target)) {
    if (entry === "node_modules") continue
    yield* sources(path.join(target, entry))
  }
}

describe("the user's terminal", () => {
  test("is not read by anything that runs for the agent", () => {
    const readers = AGENT_SIDE.flatMap((entry) => [...sources(path.join(packages, entry))]).filter((file) =>
      READS_A_TERMINAL.test(fs.readFileSync(file, "utf8")),
    )

    expect(readers.map((file) => path.relative(packages, file))).toEqual([])
  })

  test("the guard looks where the agent's code lives", () => {
    const files = AGENT_SIDE.flatMap((entry) => [...sources(path.join(packages, entry))])

    expect(files.length).toBeGreaterThan(50)
    expect(files.some((file) => file.endsWith(path.join("core", "src", "session", "runner", "llm.ts")))).toBe(true)
  })
})
