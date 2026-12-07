import { $ } from "bun"
import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { eq } from "drizzle-orm"
import { Effect, Fiber, Layer, Stream } from "effect"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { Plugin } from "@opencode/core/plugin"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath, RelativePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionTable } from "@opencode/core/session/sql"
import { ProjectTable } from "@opencode/core/project/sql"
import { Snapshot } from "@opencode/core/snapshot"
import { Money } from "@opencode/schema/money"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

/** The sessions whose background jobs (shell, codemode script) a test pretends are still running. */
const background = new Set<string>()
const execution = Layer.succeed(
  SessionExecution.Service,
  SessionExecution.Service.of({
    active: Effect.succeed(new Set()),
    isActive: () => Effect.succeed(false),
    hasBackground: (sessionID) => Effect.sync(() => background.has(sessionID)),
    resume: () => Effect.void,
    wake: () => Effect.void,
    interrupt: () => Effect.succeed(false),
    awaitIdle: () => Effect.void,
  }),
)

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, SessionProjector.node, SessionInbox.node, Session.node, LocationServiceMap.node]),
    [
      Bus.node.replace(Bus.configured({ persist: true })),
      Global.node.replace(tempGlobalLayer),
      SessionExecution.node.replace(execution),
      offlineModels,
    ],
  ),
)

describe("Session.revert files", () => {
  it.live(
    "undoes and restores a file rename without losing either path",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const directory = path.join(tmp.path, "project")
        const original = path.join(directory, "old name.txt")
        const renamed = path.join(directory, "new name.txt")
        yield* Effect.promise(async () => {
          await fs.mkdir(directory)
          await Bun.write(original, "Preserve this content.\n")
          await Bun.write(path.join(directory, "unrelated.txt"), "Unrelated content.\n")
          await $`git init -q`.cwd(directory).quiet()
          await $`git -c core.fsmonitor=false add .`.cwd(directory).quiet()
        })

        const session = yield* Session.Service
        const database = yield* Database.Service
        const bus = yield* Bus.Service
        const created = yield* session.create({ location: { directory: AbsolutePath.make(directory) } })
        const prompt = yield* session.prompt({ sessionID: created.id, text: "Rename the file", resume: false })
        yield* SessionInbox.promote(database.db, bus, created.id, "steer")

        yield* Effect.gen(function* () {
          const plugins = yield* Plugin.Service
          yield* plugins.awaitActivation
          const snapshot = yield* Snapshot.Service
          const before = yield* snapshot.capture()
          if (!before) throw new Error("Initial snapshot missing")
          const assistantMessageID = SessionMessage.ID.create()
          yield* bus.publish(SessionEvent.Step.Started, {
            sessionID: created.id,
            assistantMessageID,
            agent: Agent.defaultID,
            model: { id: Model.ID.make("test-model"), providerID: Provider.ID.make("test-provider") },
            snapshot: before,
            started: 0,
          })
          yield* Effect.promise(() => fs.rename(original, renamed))
          const after = yield* snapshot.capture()
          if (!after) throw new Error("Renamed snapshot missing")
          yield* bus.publish(SessionEvent.Step.Ended, {
            sessionID: created.id,
            assistantMessageID,
            finish: "stop",
            cost: Money.USD.zero,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            snapshot: after,
            files: yield* snapshot.files({ from: before, to: after }),
          })

          yield* Effect.promise(() => Bun.write(path.join(directory, "unrelated.txt"), "Keep this later edit.\n"))
          const reverted = yield* session.revert.stage({ sessionID: created.id, messageID: prompt.id })
          expect({
            original: yield* Effect.promise(() => Bun.file(original).exists()),
            renamed: yield* Effect.promise(() => Bun.file(renamed).exists()),
          }).toEqual({ original: true, renamed: false })
          expect(yield* Effect.promise(() => Bun.file(original).text())).toBe("Preserve this content.\n")
          expect(reverted.files?.map((file) => [file.file, file.status])).toEqual([
            ["new name.txt", "deleted"],
            ["old name.txt", "added"],
          ])
          expect(yield* Effect.promise(() => Bun.file(path.join(directory, "unrelated.txt")).text())).toBe(
            "Keep this later edit.\n",
          )

          yield* session.revert.clear(created.id)
          expect(yield* Effect.promise(() => Bun.file(original).exists())).toBe(false)
          expect(yield* Effect.promise(() => Bun.file(renamed).text())).toBe("Preserve this content.\n")
          expect(yield* Effect.promise(() => Bun.file(path.join(directory, "unrelated.txt")).text())).toBe(
            "Keep this later edit.\n",
          )
          expect((yield* session.get(created.id)).revert).toBeUndefined()
        }).pipe(Effect.provide(LocationServiceMap.Service.get(created.location)))
      }),
    // Real Location/plugin startup and Git snapshots can exceed five seconds under CI load.
    { timeout: 15_000 },
  )

  it.live(
    "keeps the files a sub-session of the same folder changed, and puts back the ones only the session changed",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const directory = path.join(tmp.path, "project")
        const text = (name: string) => Bun.file(path.join(directory, name)).text()
        yield* Effect.promise(async () => {
          await fs.mkdir(directory)
          for (const name of ["mine.txt", "shared.txt", "theirs.txt"]) await Bun.write(path.join(directory, name), `${name} before\n`)
          await $`git init -q`.cwd(directory).quiet()
          await $`git -c core.fsmonitor=false add .`.cwd(directory).quiet()
        })

        const session = yield* Session.Service
        const database = yield* Database.Service
        const bus = yield* Bus.Service
        const created = yield* session.create({ location: { directory: AbsolutePath.make(directory) } })
        const prompt = yield* session.prompt({ sessionID: created.id, text: "Change things", resume: false })
        yield* SessionInbox.promote(database.db, bus, created.id, "steer")
        // One child works in the same folder, another in a worktree of its own (a different directory, so its relative paths
        // mean other files). Both list `mine.txt`; only the first one's list can keep a file from being put back.
        const sameFolder = yield* session.create({ parentID: created.id })
        const elsewhere = yield* session.create({ parentID: created.id })
        yield* database.db
          .update(SessionTable)
          .set({ directory: path.join(tmp.path, "worktree") })
          .where(eq(SessionTable.id, elsewhere.id))
          .run()
          .pipe(Effect.orDie)

        yield* Effect.gen(function* () {
          const plugins = yield* Plugin.Service
          yield* plugins.awaitActivation
          const snapshot = yield* Snapshot.Service
          const rel = (...names: string[]) => names.map((name) => RelativePath.make(name))
          const step = (sessionID: typeof created.id, before: Snapshot.ID, after: Snapshot.ID, files: readonly string[]) =>
            Effect.gen(function* () {
              const assistantMessageID = SessionMessage.ID.create()
              yield* bus.publish(SessionEvent.Step.Started, {
                sessionID,
                assistantMessageID,
                agent: Agent.defaultID,
                model: { id: Model.ID.make("test-model"), providerID: Provider.ID.make("test-provider") },
                snapshot: before,
                started: 0,
              })
              yield* bus.publish(SessionEvent.Step.Ended, {
                sessionID,
                assistantMessageID,
                finish: "stop",
                cost: Money.USD.zero,
                tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                snapshot: after,
                files: files as never,
              })
            })

          const before = yield* snapshot.capture()
          if (!before) throw new Error("Initial snapshot missing")
          // While the parent's step runs, its own edits and the child's land in the same tree.
          yield* Effect.promise(async () => {
            await Bun.write(path.join(directory, "mine.txt"), "mine after\n")
            await Bun.write(path.join(directory, "shared.txt"), "shared after\n")
            await Bun.write(path.join(directory, "theirs.txt"), "theirs after\n")
          })
          const after = yield* snapshot.capture()
          if (!after) throw new Error("Edited snapshot missing")
          const changed = yield* snapshot.files({ from: before, to: after })
          expect([...changed].sort()).toEqual(rel("mine.txt", "shared.txt", "theirs.txt"))
          yield* step(created.id, before, after, changed)
          yield* step(sameFolder.id, before, after, ["shared.txt", "theirs.txt"])
          yield* step(elsewhere.id, before, after, ["mine.txt"])

          // The preview says what the rewind will do and changes nothing.
          const preview = yield* session.revert.preview({ sessionID: created.id, messageID: prompt.id })
          expect(preview).toEqual({ files: rel("mine.txt"), kept: rel("shared.txt", "theirs.txt"), edited: [] })
          expect(yield* Effect.promise(() => text("mine.txt"))).toBe("mine after\n")
          expect((yield* session.get(created.id)).revert).toBeUndefined()

          const reverted = yield* session.revert.stage({ sessionID: created.id, messageID: prompt.id })
          expect(yield* Effect.promise(() => text("mine.txt"))).toBe("mine.txt before\n")
          expect(yield* Effect.promise(() => text("shared.txt"))).toBe("shared after\n")
          expect(yield* Effect.promise(() => text("theirs.txt"))).toBe("theirs after\n")
          expect(reverted.files?.map((file) => file.file)).toEqual(rel("mine.txt"))
          expect([...(reverted.kept ?? [])].sort()).toEqual(rel("shared.txt", "theirs.txt"))
          expect([...((yield* session.get(created.id)).revert?.kept ?? [])].sort()).toEqual(rel("shared.txt", "theirs.txt"))

          // Undo puts the session's own edit back and leaves the child's files alone.
          yield* session.revert.clear(created.id)
          expect(yield* Effect.promise(() => text("mine.txt"))).toBe("mine after\n")
          expect(yield* Effect.promise(() => text("shared.txt"))).toBe("shared after\n")
          expect(yield* Effect.promise(() => text("theirs.txt"))).toBe("theirs after\n")
          expect((yield* session.get(created.id)).revert).toBeUndefined()
        }).pipe(Effect.provide(LocationServiceMap.Service.get(created.location)))
      }),
    { timeout: 15_000 },
  )

  it.live(
    "does not keep a file for a sub-session that finished before the rewound message",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const directory = path.join(tmp.path, "project")
        const text = (name: string) => Bun.file(path.join(directory, name)).text()
        yield* Effect.promise(async () => {
          await fs.mkdir(directory)
          await Bun.write(path.join(directory, "a.txt"), "a before\n")
          await $`git init -q`.cwd(directory).quiet()
          await $`git -c core.fsmonitor=false add .`.cwd(directory).quiet()
        })

        const session = yield* Session.Service
        const database = yield* Database.Service
        const bus = yield* Bus.Service
        const created = yield* session.create({ location: { directory: AbsolutePath.make(directory) } })
        const child = yield* session.create({ parentID: created.id })

        yield* Effect.gen(function* () {
          const plugins = yield* Plugin.Service
          yield* plugins.awaitActivation
          const snapshot = yield* Snapshot.Service
          const step = (sessionID: typeof created.id, before: Snapshot.ID, after: Snapshot.ID, files: readonly string[]) =>
            Effect.gen(function* () {
              const assistantMessageID = SessionMessage.ID.create()
              yield* bus.publish(SessionEvent.Step.Started, {
                sessionID,
                assistantMessageID,
                agent: Agent.defaultID,
                model: { id: Model.ID.make("test-model"), providerID: Provider.ID.make("test-provider") },
                snapshot: before,
                started: 0,
              })
              yield* bus.publish(SessionEvent.Step.Ended, {
                sessionID,
                assistantMessageID,
                finish: "stop",
                cost: Money.USD.zero,
                tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                snapshot: after,
                files: files as never,
              })
            })

          // The child edits a.txt and finishes before the person sends the message that is rewound to.
          const first = yield* snapshot.capture()
          if (!first) throw new Error("Initial snapshot missing")
          yield* Effect.promise(() => Bun.write(path.join(directory, "a.txt"), "a by the child\n"))
          const second = yield* snapshot.capture()
          if (!second) throw new Error("Child snapshot missing")
          yield* step(child.id, first, second, ["a.txt"])
          yield* Effect.sleep("100 millis")

          const prompt = yield* session.prompt({ sessionID: created.id, text: "Edit a.txt", resume: false })
          yield* SessionInbox.promote(database.db, bus, created.id, "steer")
          yield* Effect.promise(() => Bun.write(path.join(directory, "a.txt"), "a by the session\n"))
          const third = yield* snapshot.capture()
          if (!third) throw new Error("Session snapshot missing")
          yield* step(created.id, second, third, ["a.txt"])

          const reverted = yield* session.revert.stage({ sessionID: created.id, messageID: prompt.id })
          expect(yield* Effect.promise(() => text("a.txt"))).toBe("a by the child\n")
          expect(reverted.kept ?? []).toEqual([])
        }).pipe(Effect.provide(LocationServiceMap.Service.get(created.location)))
      }),
    { timeout: 15_000 },
  )

  /** A repository with `files`, a session in it, and helpers to run agent steps against it. */
  const project = (files: Record<string, string>) =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      const directory = path.join(tmp.path, "project")
      yield* Effect.promise(async () => {
        await fs.mkdir(directory)
        for (const [name, content] of Object.entries(files)) await Bun.write(path.join(directory, name), content)
        await $`git init -q`.cwd(directory).quiet()
        await $`git -c core.fsmonitor=false add .`.cwd(directory).quiet()
      })
      const session = yield* Session.Service
      const database = yield* Database.Service
      const bus = yield* Bus.Service
      const created = yield* session.create({ location: { directory: AbsolutePath.make(directory) } })
      const rel = (...names: string[]) => names.map((name) => RelativePath.make(name))
      const text = (name: string) => Effect.promise(() => Bun.file(path.join(directory, name)).text())
      const write = (name: string, content: string) => Effect.promise(() => Bun.write(path.join(directory, name), content))
      const prompt = (sessionID: typeof created.id, content: string) =>
        Effect.gen(function* () {
          const message = yield* session.prompt({ sessionID, text: content, resume: false })
          yield* SessionInbox.promote(database.db, bus, sessionID, "steer")
          return message
        })
      const started = (sessionID: typeof created.id, before: Snapshot.ID, at = Date.now()) =>
        Effect.gen(function* () {
          const assistantMessageID = SessionMessage.ID.create()
          yield* bus.publish(SessionEvent.Step.Started, {
            sessionID,
            assistantMessageID,
            agent: Agent.defaultID,
            model: { id: Model.ID.make("test-model"), providerID: Provider.ID.make("test-provider") },
            snapshot: before,
            started: at,
          })
          return assistantMessageID
        })
      const ended = (
        sessionID: typeof created.id,
        assistantMessageID: SessionMessage.ID,
        after: Snapshot.ID,
        files: readonly string[],
      ) =>
        bus.publish(SessionEvent.Step.Ended, {
          sessionID,
          assistantMessageID,
          finish: "stop",
          cost: Money.USD.zero,
          tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          snapshot: after,
          files: files as never,
        })
      const capture = Effect.gen(function* () {
        const tree = yield* (yield* Snapshot.Service).capture()
        if (!tree) throw new Error("Snapshot missing")
        return tree
      })
      return { directory, session, database, bus, created, rel, text, write, prompt, started, ended, capture }
    })

  it.live(
    "waits while a sub-session in the folder, at any depth, is still working",
    () =>
      Effect.gen(function* () {
        const h = yield* project({ "mine.txt": "mine before\n" })
        const child = yield* h.session.create({ parentID: h.created.id })
        const grandchild = yield* h.session.create({ parentID: child.id })
        const prompt = yield* h.prompt(h.created.id, "Change mine.txt")

        yield* Effect.gen(function* () {
          yield* (yield* Plugin.Service).awaitActivation
          const before = yield* h.capture
          const own = yield* h.started(h.created.id, before)
          // The grandchild started a step in the same folder and has not ended it.
          const working = yield* h.started(grandchild.id, before)
          yield* h.write("mine.txt", "mine after\n")
          const after = yield* h.capture
          yield* h.ended(h.created.id, own, after, ["mine.txt"])

          const preview = yield* h.session.revert.preview({ sessionID: h.created.id, messageID: prompt.id })
          expect(preview).toEqual({ files: [], kept: [], edited: [], blocked: { sessionID: grandchild.id } })
          const refused = yield* h.session.revert.stage({ sessionID: h.created.id, messageID: prompt.id }).pipe(Effect.flip)
          expect(refused).toMatchObject({ _tag: "Session.BusyError", sessionID: grandchild.id })
          expect(yield* h.text("mine.txt")).toBe("mine after\n")
          expect((yield* h.session.get(h.created.id)).revert).toBeUndefined()

          // Once the grandchild's step ends, the rewind goes ahead and keeps what the grandchild changed.
          yield* h.ended(grandchild.id, working, after, ["mine.txt"])
          const later = yield* h.session.revert.preview({ sessionID: h.created.id, messageID: prompt.id })
          expect(later).toEqual({ files: [], kept: h.rel("mine.txt"), edited: [] })
        }).pipe(Effect.provide(LocationServiceMap.Service.get(h.created.location)))
      }),
    { timeout: 15_000 },
  )

  it.live(
    "waits for a background job of a sub-session whose step is over, and goes ahead when the job ends",
    () =>
      Effect.gen(function* () {
        const h = yield* project({ "mine.txt": "mine before\n" })
        const child = yield* h.session.create({ parentID: h.created.id })
        const prompt = yield* h.prompt(h.created.id, "Change mine.txt")

        yield* Effect.gen(function* () {
          yield* (yield* Plugin.Service).awaitActivation
          const before = yield* h.capture
          const own = yield* h.started(h.created.id, before)
          const step = yield* h.started(child.id, before)
          yield* h.write("mine.txt", "mine after\n")
          const after = yield* h.capture
          yield* h.ended(h.created.id, own, after, ["mine.txt"])
          // The child's step and execution are over, but a shell it started in the background still runs.
          yield* h.ended(child.id, step, after, [])
          background.add(child.id)

          expect(yield* h.session.revert.preview({ sessionID: h.created.id, messageID: prompt.id })).toEqual({
            files: [],
            kept: [],
            edited: [],
            blocked: { sessionID: child.id, background: true },
          })
          const refused = yield* h.session.revert.stage({ sessionID: h.created.id, messageID: prompt.id }).pipe(Effect.flip)
          expect(refused).toMatchObject({ _tag: "Session.BusyError", sessionID: child.id })
          expect(yield* h.text("mine.txt")).toBe("mine after\n")

          background.delete(child.id)
          expect(yield* h.session.revert.preview({ sessionID: h.created.id, messageID: prompt.id })).toEqual({
            files: h.rel("mine.txt"),
            kept: [],
            edited: [],
          })
        }).pipe(Effect.ensuring(Effect.sync(() => background.clear())), Effect.provide(LocationServiceMap.Service.get(h.created.location)))
      }),
    { timeout: 15_000 },
  )

  it.live(
    "does not wait for a sub-session whose step a crash left open long ago, or whose step recorded no file list",
    () =>
      Effect.gen(function* () {
        const h = yield* project({ "mine.txt": "mine before\n" })
        const dead = yield* h.session.create({ parentID: h.created.id })
        const blind = yield* h.session.create({ parentID: h.created.id })
        const prompt = yield* h.prompt(h.created.id, "Change mine.txt")

        yield* Effect.gen(function* () {
          yield* (yield* Plugin.Service).awaitActivation
          const before = yield* h.capture
          const own = yield* h.started(h.created.id, before)
          yield* h.write("mine.txt", "mine after\n")
          const after = yield* h.capture
          yield* h.ended(h.created.id, own, after, ["mine.txt"])
          // One child's step never ended and is old; the other's ended with no list of files.
          yield* h.started(dead.id, before, 1)
          const unlisted = yield* h.started(blind.id, before)
          yield* h.bus.publish(SessionEvent.Step.Ended, {
            sessionID: blind.id,
            assistantMessageID: unlisted,
            finish: "stop",
            cost: Money.USD.zero,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          })

          expect(yield* h.session.revert.preview({ sessionID: h.created.id, messageID: prompt.id })).toEqual({
            files: h.rel("mine.txt"),
            kept: [],
            edited: [],
          })
        }).pipe(Effect.provide(LocationServiceMap.Service.get(h.created.location)))
      }),
    { timeout: 15_000 },
  )

  it.live(
    "keeps a file the person edited by hand after the agent's turn",
    () =>
      Effect.gen(function* () {
        const h = yield* project({ "mine.txt": "mine before\n", "other.txt": "other before\n" })
        const prompt = yield* h.prompt(h.created.id, "Change both")

        yield* Effect.gen(function* () {
          yield* (yield* Plugin.Service).awaitActivation
          const before = yield* h.capture
          const own = yield* h.started(h.created.id, before)
          yield* h.write("mine.txt", "mine by the agent\n")
          yield* h.write("other.txt", "other by the agent\n")
          const after = yield* h.capture
          yield* h.ended(h.created.id, own, after, ["mine.txt", "other.txt"])
          // The person fixes one of them by hand once the turn is over.
          yield* h.write("mine.txt", "mine by hand\n")

          const preview = yield* h.session.revert.preview({ sessionID: h.created.id, messageID: prompt.id })
          expect(preview).toEqual({ files: h.rel("other.txt"), kept: [], edited: h.rel("mine.txt") })

          const reverted = yield* h.session.revert.stage({ sessionID: h.created.id, messageID: prompt.id })
          expect(yield* h.text("mine.txt")).toBe("mine by hand\n")
          expect(yield* h.text("other.txt")).toBe("other before\n")
          expect(reverted.files?.map((file) => file.file)).toEqual(h.rel("other.txt"))
          expect(reverted.edited).toEqual(h.rel("mine.txt"))

          // Rewinding again to the same message neither loses the hand edit nor mistakes the restored file for one.
          const again = yield* h.session.revert.stage({ sessionID: h.created.id, messageID: prompt.id })
          expect(yield* h.text("mine.txt")).toBe("mine by hand\n")
          expect(yield* h.text("other.txt")).toBe("other before\n")
          expect(again.edited).toEqual(h.rel("mine.txt"))
          expect(again.files?.map((file) => file.file)).toEqual(h.rel("other.txt"))
        }).pipe(Effect.provide(LocationServiceMap.Service.get(h.created.location)))
      }),
    { timeout: 15_000 },
  )

  it.live(
    "keeps a file the person edited by hand between two steps of the agent",
    () =>
      Effect.gen(function* () {
        const h = yield* project({ "a.txt": "a before\n", "b.txt": "b before\n", "c.txt": "c before\n" })
        const prompt = yield* h.prompt(h.created.id, "Change a few files in two steps")

        yield* Effect.gen(function* () {
          yield* (yield* Plugin.Service).awaitActivation
          const first = yield* h.started(h.created.id, yield* h.capture)
          yield* h.write("a.txt", "a by step 1\n")
          yield* h.write("b.txt", "b by step 1\n")
          yield* h.write("c.txt", "c by step 1\n")
          yield* h.ended(h.created.id, first, yield* h.capture, ["a.txt", "b.txt", "c.txt"])
          // The person edits two of them between the steps; the second step starts from those edits.
          yield* h.write("a.txt", "a by hand\n")
          yield* h.write("b.txt", "b by hand\n")
          const second = yield* h.started(h.created.id, yield* h.capture)
          yield* h.write("a.txt", "a by hand, then step 2\n")
          yield* h.write("c.txt", "c by step 2\n")
          yield* h.ended(h.created.id, second, yield* h.capture, ["a.txt", "c.txt"])

          // `a` was edited by hand between the steps and touched again, `b` only edited; `c` is the agent's alone.
          expect(yield* h.session.revert.preview({ sessionID: h.created.id, messageID: prompt.id })).toEqual({
            files: h.rel("c.txt"),
            kept: [],
            edited: h.rel("a.txt", "b.txt"),
          })
          yield* h.session.revert.stage({ sessionID: h.created.id, messageID: prompt.id })
          expect(yield* h.text("a.txt")).toBe("a by hand, then step 2\n")
          expect(yield* h.text("b.txt")).toBe("b by hand\n")
          expect(yield* h.text("c.txt")).toBe("c before\n")
        }).pipe(Effect.provide(LocationServiceMap.Service.get(h.created.location)))
      }),
    { timeout: 15_000 },
  )

  it.live(
    "keeps an edit made between two steps when a rewind to the earlier message follows a rewind to the later one",
    () =>
      Effect.gen(function* () {
        const h = yield* project({ "x.txt": "x before\n" })
        const first = yield* h.prompt(h.created.id, "Change x")

        yield* Effect.gen(function* () {
          yield* (yield* Plugin.Service).awaitActivation
          const one = yield* h.started(h.created.id, yield* h.capture)
          yield* h.write("x.txt", "x by step 1\n")
          yield* h.ended(h.created.id, one, yield* h.capture, ["x.txt"])
          yield* h.write("x.txt", "x by hand\n")
          const second = yield* h.prompt(h.created.id, "Change x again")
          const two = yield* h.started(h.created.id, yield* h.capture)
          yield* h.write("x.txt", "x by step 2\n")
          yield* h.ended(h.created.id, two, yield* h.capture, ["x.txt"])

          // Rewinding to the second message puts x back to what the hand edit left; going on to the first must not undo that edit.
          yield* h.session.revert.stage({ sessionID: h.created.id, messageID: second.id })
          expect(yield* h.text("x.txt")).toBe("x by hand\n")
          const deeper = yield* h.session.revert.stage({ sessionID: h.created.id, messageID: first.id })
          expect(yield* h.text("x.txt")).toBe("x by hand\n")
          expect(deeper.edited).toEqual(h.rel("x.txt"))
          // The file stays as the person left it, but Undo still owes the agent's last write back.
          expect((deeper.files ?? []).map((file) => file.file)).toEqual(h.rel("x.txt"))
          yield* h.session.revert.clear(h.created.id)
          expect(yield* h.text("x.txt")).toBe("x by step 2\n")
        }).pipe(Effect.provide(LocationServiceMap.Service.get(h.created.location)))
      }),
    { timeout: 15_000 },
  )

  it.live(
    "leaves a file as it is when a step between its first step and the end has no recorded end",
    () =>
      Effect.gen(function* () {
        const h = yield* project({ "x.txt": "x before\n", "y.txt": "y before\n" })
        const prompt = yield* h.prompt(h.created.id, "Change x and y")

        yield* Effect.gen(function* () {
          yield* (yield* Plugin.Service).awaitActivation
          const one = yield* h.started(h.created.id, yield* h.capture)
          yield* h.write("x.txt", "x by step 1\n")
          yield* h.ended(h.created.id, one, yield* h.capture, ["x.txt"])
          // The second step crashed: it has a start and nothing else, so what happened to x after it cannot be compared.
          yield* h.started(h.created.id, yield* h.capture)
          yield* h.write("x.txt", "x by hand\n")
          const three = yield* h.started(h.created.id, yield* h.capture)
          yield* h.write("y.txt", "y by step 3\n")
          yield* h.ended(h.created.id, three, yield* h.capture, ["y.txt"])

          expect(yield* h.session.revert.preview({ sessionID: h.created.id, messageID: prompt.id })).toEqual({
            files: h.rel("y.txt"),
            kept: [],
            edited: h.rel("x.txt"),
          })
          yield* h.session.revert.stage({ sessionID: h.created.id, messageID: prompt.id })
          expect(yield* h.text("x.txt")).toBe("x by hand\n")
          expect(yield* h.text("y.txt")).toBe("y before\n")
        }).pipe(Effect.provide(LocationServiceMap.Service.get(h.created.location)))
      }),
    { timeout: 15_000 },
  )

  it.live(
    "Undo leaves a file the person changed after the rewind, and says which",
    () =>
      Effect.gen(function* () {
        const h = yield* project({ "a.txt": "a before\n", "b.txt": "b before\n" })
        const prompt = yield* h.prompt(h.created.id, "Change both")

        yield* Effect.gen(function* () {
          yield* (yield* Plugin.Service).awaitActivation
          const before = yield* h.capture
          const own = yield* h.started(h.created.id, before)
          yield* h.write("a.txt", "a by the agent\n")
          yield* h.write("b.txt", "b by the agent\n")
          const after = yield* h.capture
          yield* h.ended(h.created.id, own, after, ["a.txt", "b.txt"])

          yield* h.session.revert.stage({ sessionID: h.created.id, messageID: prompt.id })
          expect(yield* h.text("a.txt")).toBe("a before\n")
          // The person keeps working on the rewound file, then changes their mind about the rewind.
          yield* h.write("a.txt", "a before, and then some\n")

          const cleared = yield* h.bus
            .subscribe(SessionEvent.RevertEvent.Cleared)
            .pipe(Stream.take(1), Stream.runCollect, Effect.forkScoped)
          yield* h.session.revert.clear(h.created.id)
          const events = yield* Fiber.join(cleared)
          expect(yield* h.text("a.txt")).toBe("a before, and then some\n")
          expect(yield* h.text("b.txt")).toBe("b by the agent\n")
          expect(Array.from(events).map((event) => event.data.kept)).toEqual([h.rel("a.txt")])
          expect((yield* h.session.get(h.created.id)).revert).toBeUndefined()
        }).pipe(Effect.provide(LocationServiceMap.Service.get(h.created.location)))
      }),
    { timeout: 15_000 },
  )

  it.live(
    "keeps a file for a sub-session working in a subfolder of the same project, but not for one in a worktree",
    () =>
      Effect.gen(function* () {
        const h = yield* project({ "mine.txt": "mine before\n" })
        const nested = yield* h.session.create({ parentID: h.created.id })
        const sandboxed = yield* h.session.create({ parentID: h.created.id })
        // The project's root is the session's folder and the child works one level in; the other child sits in a
        // worktree that the project lists as a sandbox, so nesting does not make it the same tree.
        const worktree = path.join(h.directory, ".worktrees", "child")
        yield* h.database.db
          .update(SessionTable)
          .set({ directory: path.join(h.directory, "pkg") })
          .where(eq(SessionTable.id, nested.id))
          .run()
          .pipe(Effect.orDie)
        yield* h.database.db
          .update(SessionTable)
          .set({ directory: worktree })
          .where(eq(SessionTable.id, sandboxed.id))
          .run()
          .pipe(Effect.orDie)
        yield* h.database.db
          .update(ProjectTable)
          .set({ sandboxes: [AbsolutePath.make(worktree)] })
          .where(eq(ProjectTable.id, h.created.projectID))
          .run()
          .pipe(Effect.orDie)
        const prompt = yield* h.prompt(h.created.id, "Change mine.txt")

        yield* Effect.gen(function* () {
          yield* (yield* Plugin.Service).awaitActivation
          const before = yield* h.capture
          yield* h.write("mine.txt", "mine after\n")
          const after = yield* h.capture
          const own = yield* h.started(h.created.id, before)
          yield* h.ended(h.created.id, own, after, ["mine.txt"])
          const theirs = yield* h.started(sandboxed.id, before)
          yield* h.ended(sandboxed.id, theirs, after, ["mine.txt"])
          expect(yield* h.session.revert.preview({ sessionID: h.created.id, messageID: prompt.id })).toEqual({
            files: h.rel("mine.txt"),
            kept: [],
            edited: [],
          })
          const subfolder = yield* h.started(nested.id, before)
          yield* h.ended(nested.id, subfolder, after, ["mine.txt"])
          expect(yield* h.session.revert.preview({ sessionID: h.created.id, messageID: prompt.id })).toEqual({
            files: [],
            kept: h.rel("mine.txt"),
            edited: [],
          })
        }).pipe(Effect.provide(LocationServiceMap.Service.get(h.created.location)))
      }),
    { timeout: 15_000 },
  )
})
