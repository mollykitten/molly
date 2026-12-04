import { $ } from "bun"
import { describe, expect } from "bun:test"
import fs from "fs/promises"
import path from "path"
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
import { SessionDiff } from "@opencode/core/session/diff"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionProjector } from "@opencode/core/session/projector"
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
    [Global.node.replace(tempGlobalLayer), SessionExecution.node.replace(SessionExecution.noopLayer), offlineModels],
  ),
)

const summarize = (file: { file: string; status: string; additions: number; deletions: number }) => [
  file.file,
  file.status,
  file.additions,
  file.deletions,
]

describe("Session.diff", () => {
  it.live(
    "diffs the busy period containing a user message and ranges across later turns",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const directory = path.join(tmp.path, "project")
        const write = (name: string, content: string) => () => Bun.write(path.join(directory, name), content)
        yield* Effect.promise(async () => {
          await fs.mkdir(directory)
          await write("first.txt", "first\n")()
          await write("second.txt", "second\n")()
          await write("manual.txt", "manual\n")()
          await $`git init -q`.cwd(directory).quiet()
          await $`git -c core.fsmonitor=false add .`.cwd(directory).quiet()
        })
        const sessions = yield* Session.Service
        const database = yield* Database.Service
        const bus = yield* Bus.Service
        const locations = yield* LocationServiceMap.Service
        const created = yield* sessions.create({ location: { directory: AbsolutePath.make(directory) } })
        const diff = (input?: { from?: SessionMessage.ID; to?: SessionMessage.ID }) =>
          sessions
            .diff({ sessionID: created.id, context: 0, ...input })
            .pipe(Effect.map((files) => files.map(summarize)))
        expect(yield* diff()).toEqual([])

        yield* Effect.gen(function* () {
          const plugins = yield* Plugin.Service
          yield* plugins.awaitActivation
          const snapshot = yield* Snapshot.Service
          const usage = {
            cost: Money.USD.zero,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          }
          const prompt = Effect.fn(function* (text: string) {
            const admitted = yield* sessions.prompt({ sessionID: created.id, text, resume: false })
            yield* SessionInbox.promote(database.db, bus, created.id, "steer")
            return admitted.id
          })
          const step = Effect.fn(function* (edit: () => Promise<unknown>, end: "recorded" | "unrecorded" | "running") {
            const before = yield* snapshot.capture()
            if (!before) throw new Error("Start snapshot missing")
            const assistantMessageID = SessionMessage.ID.create()
            yield* bus.publish(SessionEvent.Step.Started, {
              sessionID: created.id,
              assistantMessageID,
              agent: Agent.defaultID,
              model: { id: Model.ID.make("test-model"), providerID: Provider.ID.make("test-provider") },
              snapshot: before,
              started: 0,
            })
            yield* Effect.promise(edit)
            if (end === "running") return assistantMessageID
            const after = end === "recorded" ? yield* snapshot.capture() : undefined
            yield* bus.publish(SessionEvent.Step.Ended, {
              sessionID: created.id,
              assistantMessageID,
              finish: "stop",
              ...usage,
              snapshot: after,
              files: after && before ? yield* snapshot.files({ from: before, to: after }) : undefined,
            })
            return assistantMessageID
          })

          const idle = (outcome: "succeeded" | "failed") =>
            outcome === "succeeded"
              ? bus.publish(SessionEvent.Execution.Succeeded, { sessionID: created.id })
              : bus.publish(SessionEvent.Execution.Failed, {
                  sessionID: created.id,
                  error: { type: "unknown", message: "failed" },
                })

          // Before any idle marker exists, a prompt's turn ends at the next prompt.
          const first = yield* prompt("Edit the first file")
          const firstStep = yield* step(write("first.txt", "first edited\n"), "recorded")
          // Edits made while idle are not a turn's work, but a range spanning them still sees them.
          yield* Effect.promise(write("manual.txt", "manual edited\n"))
          const second = yield* prompt("Edit the second file")
          yield* step(write("second.txt", "second edited\n"), "recorded")
          expect(yield* diff()).toEqual([["second.txt", "modified", 1, 1]])
          expect(yield* diff({ from: first })).toEqual([["first.txt", "modified", 1, 1]])

          // Once markers exist, a turn spans a whole busy period, steers included; earlier history merges into the first one.
          yield* idle("succeeded")
          const third = yield* prompt("Add a third file")
          yield* step(write("third.txt", "third\n"), "recorded")
          const steer = yield* prompt("Also add a fourth file")
          yield* step(write("fourth.txt", "fourth\n"), "recorded")
          yield* idle("failed")
          const busy = [
            ["fourth.txt", "added", 1, 0],
            ["third.txt", "added", 1, 0],
          ]
          expect(yield* diff()).toEqual(busy)
          expect(yield* diff({ from: steer })).toEqual(busy)
          expect(yield* diff({ from: second })).toEqual([
            ["first.txt", "modified", 1, 1],
            ["manual.txt", "modified", 1, 1],
            ["second.txt", "modified", 1, 1],
          ])
          expect(yield* diff({ from: first, to: third })).toEqual([
            ["first.txt", "modified", 1, 1],
            ["fourth.txt", "added", 1, 0],
            ["manual.txt", "modified", 1, 1],
            ["second.txt", "modified", 1, 1],
            ["third.txt", "added", 1, 0],
          ])
          const full = yield* sessions.diff({ sessionID: created.id, from: first })
          expect(full[0]?.patch).toContain("-first\n+first edited\n")
          expect(yield* diff({ from: steer, to: second }).pipe(Effect.flip)).toMatchObject({
            _tag: "Session.TurnRangeError",
            field: "to",
          })
          expect(yield* diff({ from: firstStep }).pipe(Effect.flip)).toMatchObject({
            _tag: "Session.TurnRangeError",
            field: "from",
          })
          expect(yield* diff({ from: first, to: firstStep }).pipe(Effect.flip)).toMatchObject({
            _tag: "Session.TurnRangeError",
            field: "to",
          })
          expect(yield* diff({ from: SessionMessage.ID.create() }).pipe(Effect.flip)).toMatchObject({
            _tag: "Session.MessageNotFoundError",
          })

          // A completed step without an end snapshot falls back to the last recorded end.
          yield* prompt("Edit both files again")
          yield* step(write("first.txt", "first edited twice\n"), "recorded")
          yield* step(write("second.txt", "second edited twice\n"), "unrecorded")
          yield* idle("succeeded")
          expect(yield* diff()).toEqual([["first.txt", "modified", 1, 1]])

          // Only a step still running in the active session compares against the working copy.
          yield* prompt("Delete the manual file")
          yield* step(() => fs.rm(path.join(directory, "manual.txt")), "running")
          expect(yield* diff()).toEqual([])
          const session = yield* sessions.get(created.id)
          const live = yield* SessionDiff.turn(database.db, locations, { session, active: true, context: 0 })
          expect(live.map(summarize)).toEqual([["manual.txt", "deleted", 0, 1]])

          // Reverting removes later history, markers included; a fork keeps the copied turns.
          yield* sessions.revert.stage({ sessionID: created.id, messageID: steer, files: false })
          yield* sessions.revert.commit(created.id)
          expect(yield* diff()).toEqual([["third.txt", "added", 1, 0]])
          expect(yield* diff({ from: steer }).pipe(Effect.flip)).toMatchObject({
            _tag: "Session.MessageNotFoundError",
          })
          const forked = yield* sessions.fork({ sessionID: created.id })
          expect((yield* sessions.diff({ sessionID: forked.id, context: 0 })).map(summarize)).toEqual([
            ["third.txt", "added", 1, 0],
          ])
          // Messages are scoped to their own Session.
          expect(yield* sessions.diff({ sessionID: forked.id, from: first }).pipe(Effect.flip)).toMatchObject({
            _tag: "Session.MessageNotFoundError",
          })
        }).pipe(Effect.provide(LocationServiceMap.Service.get(created.location)))
      }),
    // Real Location/plugin startup and Git snapshots can exceed five seconds under CI load.
    { timeout: 30_000 },
  )
  it.live(
    "restores files of a range as they were before it and refuses while the session runs",
    () =>
      Effect.gen(function* () {
        const tmp = yield* tmpdirScoped()
        const directory = path.join(tmp.path, "project")
        const file = (name: string) => path.join(directory, name)
        yield* Effect.promise(async () => {
          await fs.mkdir(directory)
          await Bun.write(file("kept.txt"), "kept\n")
          await Bun.write(file("edited.txt"), "edited\n")
          await Bun.write(file("removed.txt"), "removed\n")
          await $`git init -q`.cwd(directory).quiet()
          await $`git -c core.fsmonitor=false add .`.cwd(directory).quiet()
        })
        const sessions = yield* Session.Service
        const database = yield* Database.Service
        const bus = yield* Bus.Service
        const created = yield* sessions.create({ location: { directory: AbsolutePath.make(directory) } })

        yield* Effect.gen(function* () {
          const plugins = yield* Plugin.Service
          yield* plugins.awaitActivation
          const snapshot = yield* Snapshot.Service
          const before = yield* snapshot.capture()
          if (!before) throw new Error("Start snapshot missing")
          const admitted = yield* sessions.prompt({ sessionID: created.id, text: "Change things", resume: false })
          yield* SessionInbox.promote(database.db, bus, created.id, "steer")
          const assistantMessageID = SessionMessage.ID.create()
          yield* bus.publish(SessionEvent.Step.Started, {
            sessionID: created.id,
            assistantMessageID,
            agent: Agent.defaultID,
            model: { id: Model.ID.make("test-model"), providerID: Provider.ID.make("test-provider") },
            snapshot: before,
            started: 0,
          })
          yield* Effect.promise(async () => {
            await Bun.write(file("edited.txt"), "edited twice\n")
            await Bun.write(file("added.txt"), "added\n")
            await fs.rm(file("removed.txt"))
          })
          const after = yield* snapshot.capture()
          yield* bus.publish(SessionEvent.Step.Ended, {
            sessionID: created.id,
            assistantMessageID,
            finish: "stop",
            cost: Money.USD.zero,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            snapshot: after,
            files: after ? yield* snapshot.files({ from: before, to: after }) : undefined,
          })
          yield* bus.publish(SessionEvent.Execution.Succeeded, { sessionID: created.id })

          const listed = () => sessions.diff({ sessionID: created.id, context: 0 }).pipe(Effect.map((files) => files.map((item) => item.file)))
          expect(yield* listed()).toEqual(["added.txt", "edited.txt", "removed.txt"])
          const working = () =>
            sessions
              .diff({ sessionID: created.id, scope: "session", until: "working", context: 0 })
              .pipe(Effect.map((files) => files.map((item) => item.file)))
          // Ending at the working copy, the same files differ from before the turn.
          expect(yield* working()).toEqual(["added.txt", "edited.txt", "removed.txt"])

          // The whole session is one turn here; a scope takes no range.
          expect((yield* sessions.diff({ sessionID: created.id, scope: "session", context: 0 })).map((item) => item.file)).toEqual([
            "added.txt",
            "edited.txt",
            "removed.txt",
          ])
          expect(yield* sessions.diff({ sessionID: created.id, scope: "session", from: admitted.id }).pipe(Effect.flip)).toMatchObject({
            _tag: "Session.TurnRangeError",
            field: "from",
          })

          // Each file goes back to its state before the turn: edited, created (removed again) and deleted (back).
          yield* sessions.restore({ sessionID: created.id, from: admitted.id, files: ["edited.txt", "added.txt", "removed.txt"] })
          expect(yield* Effect.promise(() => Bun.file(file("edited.txt")).text())).toBe("edited\n")
          expect(yield* Effect.promise(() => Bun.file(file("added.txt")).exists())).toBe(false)
          expect(yield* Effect.promise(() => Bun.file(file("removed.txt")).text())).toBe("removed\n")
          expect(yield* Effect.promise(() => Bun.file(file("kept.txt")).text())).toBe("kept\n")

          // The recorded diff is a record of the turn and does not change; the working copy no longer differs from before it.
          expect(yield* listed()).toEqual(["added.txt", "edited.txt", "removed.txt"])
          expect(yield* working()).toEqual([])

          // Paths outside the list stay as they are, and an empty list touches nothing.
          yield* Effect.promise(() => Bun.write(file("edited.txt"), "edited again\n"))
          // A file changed again after the restore shows again, with what it holds now.
          const again = yield* sessions.diff({ sessionID: created.id, scope: "session", until: "working" })
          expect(again.map((item) => item.file)).toEqual(["edited.txt"])
          expect(again[0]?.patch).toContain("+edited again")
          yield* sessions.restore({ sessionID: created.id, files: [] })
          expect(yield* Effect.promise(() => Bun.file(file("edited.txt")).text())).toBe("edited again\n")

          expect(
            yield* sessions.restore({ sessionID: created.id, from: SessionMessage.ID.create(), files: ["edited.txt"] }).pipe(Effect.flip),
          ).toMatchObject({ _tag: "Session.MessageNotFoundError" })

          // Only files the range changed can be restored. Anything else is an invalid request and nothing is touched: a
          // file nobody changed, Git's own files, an empty path, and a path through a link that leads out of the project.
          const outside = path.join(tmp.path, "outside")
          yield* Effect.promise(async () => {
            await fs.mkdir(outside)
            await Bun.write(path.join(outside, "victim.txt"), "victim\n")
            await fs.symlink(outside, file("link"))
          })
          const refused = (files: string[]) =>
            sessions.restore({ sessionID: created.id, scope: "session", files }).pipe(
              Effect.flip,
              Effect.map((error) => [error._tag, "field" in error ? error.field : undefined]),
            )

          expect(yield* refused(["kept.txt"])).toEqual(["Session.TurnRangeError", "files"])
          expect(yield* refused([".git/HEAD"])).toEqual(["Session.TurnRangeError", "files"])
          expect(yield* refused([""])).toEqual(["Session.TurnRangeError", "files"])
          expect(yield* refused(["link/victim.txt"])).toEqual(["Session.TurnRangeError", "files"])
          // A list with one good path and one bad path restores neither.
          expect(yield* refused(["edited.txt", "kept.txt"])).toEqual(["Session.TurnRangeError", "files"])
          expect(yield* Effect.promise(() => Bun.file(path.join(outside, "victim.txt")).text())).toBe("victim\n")
          expect(yield* Effect.promise(() => Bun.file(path.join(directory, ".git", "HEAD")).exists())).toBe(true)
          expect(yield* Effect.promise(() => Bun.file(file("edited.txt")).text())).toBe("edited again\n")

          // The snapshot itself holds the same line for any caller: a path absent from its tree is removed, so it
          // must be clean and must not be reached through a link.
          const restoring = (name: string) =>
            snapshot.restore({ files: new Map([[RelativePath.make(name), before]]) }).pipe(Effect.flip)
          expect(yield* restoring("link/victim.txt")).toMatchObject({ _tag: "Snapshot.Error" })
          expect(yield* restoring(".git/HEAD")).toMatchObject({ _tag: "Snapshot.Error" })
          expect(yield* restoring("sub/../.git/HEAD")).toMatchObject({ _tag: "Snapshot.Error" })
          expect(yield* restoring("../outside/victim.txt")).toMatchObject({ _tag: "Snapshot.Error" })
          expect(yield* Effect.promise(() => Bun.file(path.join(outside, "victim.txt")).text())).toBe("victim\n")
          expect(yield* Effect.promise(() => Bun.file(path.join(directory, ".git", "HEAD")).exists())).toBe(true)
        }).pipe(Effect.provide(LocationServiceMap.Service.get(created.location)))
      }),
    { timeout: 30_000 },
  )
})
