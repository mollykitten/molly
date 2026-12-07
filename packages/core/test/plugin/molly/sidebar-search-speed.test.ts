import { describe, expect } from "bun:test"
import { DateTime, Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Agent } from "@opencode/core/agent"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { Model } from "@opencode/core/model"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionSearch } from "@opencode/core/session/search"
import { SessionSearchIndex } from "@opencode/core/session/search-index"
import { SessionMessageTable, SessionTable } from "@opencode/core/session/sql"
import { findIn } from "@opencode/core/plugin/molly/sidebar"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { testEffect } from "../../lib/effect"

const it = testEffect(AppNodeBuilder.build(LayerNode.group([Database.node, SessionSearch.node])))

const encode = Schema.encodeSync(SessionMessage.Info)
const model = { id: Model.ID.make("model"), providerID: Provider.ID.make("provider") }
const ses = (value: string) => Session.ID.make(`ses_${value}`)
const NOW = Date.parse("2026-12-01T12:00:00Z")

const user = (id: string, text: string) =>
  SessionMessage.User.make({ id: SessionMessage.ID.make(`msg_${id}`), type: "user", text, time: { created: DateTime.makeUnsafe(NOW) } })
const assistant = (id: string, text: string) =>
  SessionMessage.Assistant.make({
    id: SessionMessage.ID.make(`msg_${id}`),
    type: "assistant",
    agent: Agent.defaultID,
    model,
    content: [SessionMessage.AssistantText.make({ type: "text", text })],
    time: { created: DateTime.makeUnsafe(NOW), completed: DateTime.makeUnsafe(NOW) },
  })

const setup = Effect.gen(function* () {
  yield* TestClock.setTime(NOW)
  const db = (yield* Database.Service).db
  const search = yield* SessionSearch.Service
  yield* db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .run()
    .pipe(Effect.orDie)

  const addSession = (input: { id: string; title: string; directory?: string; parentID?: string; archived?: boolean; updated?: number }) =>
    db
      .insert(SessionTable)
      .values({
        id: ses(input.id),
        project_id: Project.ID.global,
        parent_id: input.parentID ? ses(input.parentID) : null,
        slug: input.id,
        directory: input.directory ?? "/project",
        title: input.title,
        version: "test",
        time_created: NOW,
        time_updated: input.updated ?? NOW,
        time_archived: input.archived ? NOW : null,
      })
      .run()
      .pipe(Effect.orDie)

  const addMessages = (sessionID: string, messages: SessionMessage.Info[], from = 1) =>
    Effect.forEach(messages, (message, index) => {
      const { id: _, type, ...data } = encode(message)
      return db
        .insert(SessionMessageTable)
        .values({ id: message.id, session_id: ses(sessionID), type, seq: from + index, time_created: NOW, time_updated: NOW, data })
        .run()
        .pipe(Effect.orDie)
    })

  const buildIndex = Effect.gen(function* () {
    yield* SessionSearchIndex.ensure(db)
    while (!(yield* SessionSearchIndex.buildChunk(db)).done) {}
  })

  let flag = true
  const find = findIn({ search, db, enabled: () => flag })
  return { db, addSession, addMessages, buildIndex, find, flag: (on: boolean) => (flag = on) }
})


const SESSIONS = Number(process.env.SIDEBAR_PERF_SESSIONS ?? 250)
const MESSAGES = 12
const ROUNDS = 15

const words = [
  "migration", "worktree", "sidebar", "kubernetes", "payment", "latency", "refactor", "database", "scheduler", "gradient",
  "ключ", "сессия", "миграция", "сайдбар", "поиск", "проверка", "ошибка", "сборка", "релиз", "тема",
  "tokenizer", "websocket", "reducer", "pipeline", "snapshot", "compaction", "indexer", "parser", "renderer", "keyboard",
]
// A small deterministic generator, so a slow run can be reproduced.
const rng = (seed: number) => () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296)
const sentence = (next: () => number, count: number) =>
  Array.from({ length: count }, () => words[Math.floor(next() * words.length)]).join(" ")

const percentile = (values: number[], p: number) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.ceil(values.length * p) - 1)]!

describe("sidebar search speed", () => {
  it.effect(`answers over ${SESSIONS} sessions of ${MESSAGES} messages in under 100 ms`, () =>
    Effect.gen(function* () {
      const { addSession, addMessages, buildIndex, find } = yield* setup
      const next = rng(7)
      for (let i = 0; i < SESSIONS; i++) {
        yield* addSession({ id: `s${i}`, title: sentence(next, 3), updated: NOW - i })
        // Each message is about 1.5 KB: the length of a real prompt or a reply, not a one-liner.
        yield* addMessages(
          `s${i}`,
          Array.from({ length: MESSAGES }, (_, m) =>
            m % 2 === 0 ? user(`s${i}_${m}`, sentence(next, 120)) : assistant(`s${i}_${m}`, sentence(next, 200)),
          ),
        )
      }
      yield* buildIndex

      const queries = ["migration", "sidebar worktree", "сессия", "сайд", "kuber", "payment latency refactor", '"database scheduler"', "миграция ошибка", "zzzznothing"]
      const timings: Record<string, number[]> = {}
      // The first round warms SQLite's page cache and the statement cache, like the first keystroke of a session.
      for (let round = 0; round < ROUNDS; round++) {
        for (const query of queries) {
          const started = performance.now()
          const result = yield* find({ query })
          const took = performance.now() - started
          expect(result.status).toBe("ready")
          if (round > 0) (timings[query] ??= []).push(took)
        }
      }

      const all = Object.values(timings).flat()
      const report = Object.entries(timings).map(([query, values]) => `${query.padEnd(28)} p50 ${percentile(values, 0.5).toFixed(1)} ms  p95 ${percentile(values, 0.95).toFixed(1)} ms`)
      console.log(`\nsidebar search over ${SESSIONS} sessions, ${SESSIONS * MESSAGES} messages\n${report.join("\n")}\nall: p50 ${percentile(all, 0.5).toFixed(1)} ms  p95 ${percentile(all, 0.95).toFixed(1)} ms  max ${Math.max(...all).toFixed(1)} ms`)
      // 100 ms is the promise; a shared CI runner is several times slower than a laptop, so it only guards against a collapse there.
      expect(percentile(all, 0.95)).toBeLessThan(process.env.CI ? 250 : 100)
    }),
    120_000,
  )
})
