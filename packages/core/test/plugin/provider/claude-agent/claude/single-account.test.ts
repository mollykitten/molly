import { describe, expect, test } from "bun:test"
import path from "node:path"
import { Effect } from "effect"
import { ClaudeAgentLanguageModel } from "@opencode/core/plugin/provider/claude-agent/language-model/claude-agent-language-model"
import { ClaudeQueryOptions } from "@opencode/core/plugin/provider/claude-agent/claude/query-options"
import { it } from "../../../../lib/effect"
import { FakeClaude } from "../lib/fake-claude"
import { limitTurn } from "../lib/limit-turn"
import { TestSessions } from "../lib/sessions"

// molly runs on one Claude account. Upstream can rotate a refused chat through several `configDir` folders, which would
// be a way around a usage limit, so molly's call sites use `accountDirs`, which never returns more than one folder.
const a = path.resolve("/accounts/a")
const b = path.resolve("/accounts/b")
const pool = { configDir: [a, b] }

const first = TestSessions.prompt("Remember the marker COPPER-OTTER. Reply only with that marker.")

describe("single Claude account", () => {
  test("accountDirs keeps the first folder only, and the default login when none is set", () => {
    expect(ClaudeQueryOptions.accountDirs([a, b])).toEqual([a])
    expect(ClaudeQueryOptions.accountDirs(a)).toEqual([a])
    expect(ClaudeQueryOptions.accountDirs(undefined)).toEqual([])
    // The login check and the model list already use the first folder, so they agree with the chat.
    expect(ClaudeQueryOptions.connectionEnv({ settings: pool })).toEqual({ CLAUDE_CONFIG_DIR: a })
  })

  it.effect("a refused chat shows the limit and does not move to a second account", () =>
    Effect.gen(function* () {
      const claude = FakeClaude.make([FakeClaude.expectStartup(), limitTurn(), FakeClaude.expectInterrupt()])
      const test = yield* TestSessions.start(claude, TestSessions.storage(), pool)
      // Molly's wiring: the pool in the settings is cut to one folder before the accounts layer sees it.
      const dirs = ClaudeQueryOptions.accountDirs(pool.configDir)
      const context = yield* Effect.context<never>()
      const model = new ClaudeAgentLanguageModel.Model(
        "haiku",
        { run: (request, signal) => Effect.runPromiseWith(context)(test.accounts.run(request, dirs), { signal }) },
        ClaudeQueryOptions.connectionEnv({ settings: pool }),
      )
      const parts = yield* TestSessions.reply(model, first)
      expect(parts.at(-1)?.type).toBe("error")
      expect(claude.runs.map((run) => run.env.CLAUDE_CONFIG_DIR)).toEqual([a])
      // Nothing is remembered for rotation either.
      expect(test.storage.data.has("accounts/session-a")).toBe(false)
      expect(test.storage.data.has("last-account")).toBe(false)
      yield* test.registry.close()
      claude.check()
    }),
  )
})
