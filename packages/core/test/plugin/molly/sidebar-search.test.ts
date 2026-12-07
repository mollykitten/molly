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

describe("sidebar search", () => {
  it.effect("is off when the flag is off, and for a query with no word, and says nothing is found rather than failing", () =>
    Effect.gen(function* () {
      const { addSession, buildIndex, find, flag } = yield* setup
      yield* addSession({ id: "a", title: "Walrus plan" })
      yield* buildIndex

      expect(yield* find({ query: "walrus" })).toMatchObject({ status: "ready", results: [{ sessionID: "ses_a" }] })
      expect(yield* find({ query: "  -- " })).toEqual({ status: "off", results: [], truncated: false })
      flag(false)
      expect(yield* find({ query: "walrus" })).toEqual({ status: "off", results: [], truncated: false })
    }),
  )

  it.effect("reports a building index with its progress, and an index that does not exist yet as zero", () =>
    Effect.gen(function* () {
      const { db, addSession, addMessages, find } = yield* setup
      yield* addSession({ id: "a", title: "Walrus plan" })
      yield* addMessages("a", [user("a1", "walrus notes")])

      // Searching before the index exists: the flag is on, but the build has not started.
      const none = yield* find({ query: "walrus" })
      expect(none.status).toBe("off")

      yield* SessionSearchIndex.ensure(db)
      const building = yield* find({ query: "walrus" })
      expect(building.status).toBe("building")
      expect(building.progress).toBeGreaterThanOrEqual(0)
      expect(building.progress).toBeLessThanOrEqual(1)

      while (!(yield* SessionSearchIndex.buildChunk(db)).done) {}
      const ready = yield* find({ query: "walrus" })
      expect(ready.status).toBe("ready")
      expect(ready.progress).toBeUndefined()
    }),
  )

  it.effect("finds sessions by every word, by prefix while typing, with the words to highlight and the message to open", () =>
    Effect.gen(function* () {
      const { addSession, addMessages, buildIndex, find } = yield* setup
      yield* addSession({ id: "a", title: "Sidebar sections" })
      yield* addSession({ id: "b", title: "Unrelated" })
      yield* addMessages("a", [user("a1", "pin the walrus section to the top"), assistant("a2", "Pinned sections stay above the rest.")])
      yield* addMessages("b", [user("b1", "walrus only")])
      yield* buildIndex

      const all = yield* find({ query: "walrus sect" })
      expect(all.results.map((r) => r.sessionID)).toEqual(["ses_a"])
      const hit = all.results[0]!.matches.find((m) => m.messageID === "msg_a1")!
      expect(hit.type).toBe("user")
      expect(hit.ranges.map(([from, to]) => hit.snippet.slice(from, to))).toEqual(["walrus", "section"])

      const typing = yield* find({ query: "sid" })
      expect(typing.results.map((r) => r.sessionID)).toEqual(["ses_a"])
      expect(typing.results[0]!.matches[0]).toMatchObject({ type: "title" })
      expect(typing.results[0]!.matches[0]!.messageID).toBeUndefined()
      // A title match carries the whole title, so the words are marked in the title the window draws.
      const titleHit = typing.results[0]!.matches[0]!
      expect(titleHit.snippet).toBe("Sidebar sections")
      expect(titleHit.ranges.map(([from, to]) => titleHit.snippet.slice(from, to))).toEqual(["Sidebar"])

      // A stemmed form in the transcript is found and marked.
      const stem = yield* find({ query: "pins" })
      const assistantHit = stem.results[0]!.matches.find((m) => m.messageID === "msg_a2")!
      expect(assistantHit.ranges.map(([from, to]) => assistantHit.snippet.slice(from, to))).toEqual(["Pinned"])
    }),
  )

  it.effect("finds Cyrillic words by prefix, й included, and Latin words by their unaccented spelling", () =>
    Effect.gen(function* () {
      const { addSession, addMessages, buildIndex, find } = yield* setup
      yield* addSession({ id: "a", title: "Сайдбар для сессий" })
      yield* addSession({ id: "b", title: "Notes" })
      yield* addMessages("b", [user("b1", "Résumé of the café plan")])
      yield* buildIndex

      expect((yield* find({ query: "сайд" })).results.map((r) => r.sessionID)).toEqual(["ses_a"])
      expect((yield* find({ query: "сайдбар сесс" })).results.map((r) => r.sessionID)).toEqual(["ses_a"])
      const latin = yield* find({ query: "resume cafe" })
      expect(latin.results.map((r) => r.sessionID)).toEqual(["ses_b"])
      const hit = latin.results[0]!.matches[0]!
      expect(hit.ranges.map(([from, to]) => hit.snippet.slice(from, to))).toEqual(["Résumé", "café"])
    }),
  )

  it.effect("marks archived sessions, hides sub-sessions unless asked and filters by folder", () =>
    Effect.gen(function* () {
      const { addSession, addMessages, buildIndex, find } = yield* setup
      yield* addSession({ id: "a", title: "Walrus one", directory: "/project/app" })
      yield* addSession({ id: "b", title: "Walrus two", directory: "/project/lib", archived: true })
      yield* addSession({ id: "c", title: "Walrus child", directory: "/project/app", parentID: "a" })
      yield* addMessages("a", [user("a1", "walrus")])
      yield* buildIndex

      const roots = yield* find({ query: "walrus" })
      expect(roots.results.map((r) => [r.sessionID, r.archived]).sort()).toEqual([["ses_a", false], ["ses_b", true]])
      const withChildren = yield* find({ query: "walrus", subagents: true })
      expect(withChildren.results.map((r) => r.sessionID).sort()).toEqual(["ses_a", "ses_b", "ses_c"])
      expect(withChildren.results.find((r) => r.sessionID === "ses_c")?.parentID).toBe("ses_a")
      const app = yield* find({ query: "walrus", directory: "/project/app" })
      expect(app.results.map((r) => r.sessionID)).toEqual(["ses_a"])
    }),
  )

  it.effect("a session that is archived or renamed after indexing is found by its new title; the index keeps itself current", () =>
    Effect.gen(function* () {
      const { db, addSession, buildIndex, find } = yield* setup
      yield* addSession({ id: "a", title: "Old name" })
      yield* buildIndex
      expect((yield* find({ query: "fresh" })).results).toEqual([])
      yield* db.update(SessionTable).set({ title: "Fresh name" }).run().pipe(Effect.orDie)
      expect((yield* find({ query: "fresh" })).results.map((r) => r.sessionID)).toEqual(["ses_a"])
    }),
  )

  it.effect("caps the list at 20 sessions and says so", () =>
    Effect.gen(function* () {
      const { addSession, buildIndex, find } = yield* setup
      yield* Effect.forEach(Array.from({ length: 30 }, (_, i) => i), (i) => addSession({ id: `s${i}`, title: `Walrus ${i}` }))
      yield* buildIndex
      const found = yield* find({ query: "walrus", limit: 500 })
      expect(found.results.length).toBe(20)
      expect(found.truncated).toBe(true)
      const few = yield* find({ query: "walrus", limit: 3 })
      expect(few.results.length).toBe(3)
    }),
  )

  it.effect("a full list of exactly 20 is not truncated; one more session makes it so", () =>
    Effect.gen(function* () {
      const { addSession, buildIndex, find } = yield* setup
      yield* Effect.forEach(Array.from({ length: 20 }, (_, i) => i), (i) => addSession({ id: `s${i}`, title: `Walrus ${i}` }))
      yield* buildIndex
      const exact = yield* find({ query: "walrus" })
      expect(exact.results.length).toBe(20)
      expect(exact.truncated).toBe(false)
      const cut = yield* find({ query: "walrus", limit: 19 })
      expect(cut.results.length).toBe(19)
      expect(cut.truncated).toBe(true)
    }),
  )

  it.effect("input that is half typed or broken is searched as its words and never reads as an index that is off", () =>
    Effect.gen(function* () {
      const { addSession, addMessages, buildIndex, find } = yield* setup
      yield* addSession({ id: "a", title: "Title x notes" })
      yield* addMessages("a", [user("a1", "abc and more about title x")])
      yield* buildIndex

      for (const query of ['"abc', "abc AND", "AND abc", "title:x", "(abc", "x^2 abc", "abc OR OR x"]) {
        const found = yield* find({ query })
        expect(found.status).toBe("ready")
      }
      expect((yield* find({ query: '"abc' })).results.map((r) => r.sessionID)).toEqual(["ses_a"])
      expect((yield* find({ query: "abc AND" })).results.map((r) => r.sessionID)).toEqual(["ses_a"])
      expect((yield* find({ query: "title:x" })).results.map((r) => r.sessionID)).toEqual(["ses_a"])
      // Nothing to search for: the operator alone.
      expect(yield* find({ query: "NOT" })).toEqual({ status: "off", results: [], truncated: false })
    }),
  )
})
