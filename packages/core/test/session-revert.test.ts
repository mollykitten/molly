import { $ } from "bun"
import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
import { eq } from "drizzle-orm"
import { Effect } from "effect"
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
import { Snapshot } from "@opencode/core/snapshot"
import { Money } from "@opencode/schema/money"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "./fixture/global"
import { offlineModels } from "./fixture/models"
import { tmpdirScoped } from "./fixture/tmpdir"
import { testEffect } from "./lib/effect"

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Database.node, Bus.node, SessionProjector.node, SessionInbox.node, Session.node, LocationServiceMap.node]),
    [
      Bus.node.replace(Bus.configured({ persist: true })),
      Global.node.replace(tempGlobalLayer),
      SessionExecution.node.replace(SessionExecution.noopLayer),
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
          expect(preview).toEqual({ files: rel("mine.txt"), kept: rel("shared.txt", "theirs.txt") })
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
          yield* Effect.sleep("20 millis")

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
})
