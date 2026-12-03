export * as BoardPlugin from "./board.js"

import { define } from "@opencode/plugin/effect/plugin"
import { MollyBoard } from "@opencode/schema/molly-board"
import { Clock, Effect, Semaphore } from "effect"
import { randomUUID } from "node:crypto"
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises"
import path from "node:path"
import { BoardStore } from "./board-store.js"
import { MollyHome } from "./home.js"

export const FILE = "state.json"

/** `$MOLLY_HOME/board/state.json`, resolved on every call so a changed `MOLLY_HOME` is picked up. */
export const stateFile = () => path.join(MollyHome.board(), FILE)

export interface Result<A> {
  readonly value: A
  /** Whether the call wrote the file; a no-op leaves it alone and needs no `changed` event. */
  readonly changed: boolean
}

// A missing file is an empty board; any other read error (permissions, a directory in the way) is not, because the
// next write would replace what could not be read.
const load = (target: string) =>
  Effect.tryPromise(() =>
    readFile(target, "utf8").catch((error: unknown) => {
      if (error instanceof Error && "code" in error && error.code === "ENOENT") return undefined
      throw error
    }),
  ).pipe(Effect.map(BoardStore.decodeState), Effect.orDie)

const save = (target: string, state: BoardStore.State) =>
  Effect.tryPromise(async () => {
    await mkdir(path.dirname(target), { recursive: true })
    const temporary = `${target}.${process.pid}.${randomUUID()}.tmp`
    try {
      await writeFile(temporary, BoardStore.encodeState(state))
      await rename(temporary, target)
    } catch (error) {
      await rm(temporary, { force: true }).catch(() => undefined)
      throw error
    }
  }).pipe(Effect.orDie)

/**
 * The board over one state file. Every change reads the file, applies a pure step from `BoardStore` and writes the
 * result back, all under one lock, so concurrent calls do not overwrite each other. Reads take no lock: the file is
 * always replaced whole.
 */
export function make(target: () => string = stateFile) {
  const lock = Semaphore.makeUnsafe(1)

  const change = <A>(prefix: string, step: (state: BoardStore.State, context: BoardStore.Context) => BoardStore.Created<A>) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const file = target()
      const state = yield* load(file)
      const next = step(state, { newId: () => `${prefix}_${randomUUID()}`, now })
      const changed = next.state !== state
      if (changed) yield* save(file, next.state)
      return { value: next.value, changed } satisfies Result<A>
    }).pipe(Semaphore.withPermit(lock))

  return {
    ideas: {
      list: () => load(target()).pipe(Effect.map((state) => state.ideas)),
      add: (input: MollyBoard.IdeaInput) => change("idea", (state, context) => BoardStore.addIdea(state, input, context)),
      remove: (id: string) => change("idea", (state) => BoardStore.removeIdea(state, id)),
    },
    inbox: {
      list: () => load(target()).pipe(Effect.map((state) => state.inbox)),
      add: (input: MollyBoard.InboxInput) => change("inbox", (state, context) => BoardStore.addInbox(state, input, context)),
      markRead: (id: string) => change("inbox", (state) => BoardStore.markRead(state, id)),
      dismiss: (id: string) => change("inbox", (state) => BoardStore.dismiss(state, id)),
      dismissAll: () => change("inbox", (state) => BoardStore.dismissAll(state)),
    },
  }
}

/**
 * Molly's board: the kanban's ideas and the inbox of automation results, kept in one local file under `MOLLY_HOME`,
 * behind the `molly.board` RPC. The window fills the inbox itself (`inbox.add`); this plugin runs nothing.
 */
export const Plugin = define({
  id: "molly.board",
  effect: Effect.fn(function* (ctx) {
    const board = make()

    // The handlers are registered before the emitter exists, so they reach it through this reference.
    let publish: Effect.Effect<void> = Effect.void
    const after = <A>(result: Result<A>) => (result.changed ? publish : Effect.void).pipe(Effect.as(result.value))

    const rpc = yield* ctx.rpc
      .register(MollyBoard.Definition, {
        "ideas.list": () => board.ideas.list(),
        "ideas.add": (input) => board.ideas.add(input).pipe(Effect.flatMap(after)),
        "ideas.remove": (input) =>
          board.ideas.remove(input.id).pipe(
            Effect.flatMap(after),
            Effect.map((removed) => ({ removed })),
          ),
        "inbox.list": () => board.inbox.list(),
        "inbox.add": (input) => board.inbox.add(input).pipe(Effect.flatMap(after)),
        "inbox.markRead": (input) =>
          board.inbox.markRead(input.id).pipe(
            Effect.flatMap(after),
            Effect.map((ok) => ({ ok })),
          ),
        "inbox.dismiss": (input) =>
          board.inbox.dismiss(input.id).pipe(
            Effect.flatMap(after),
            Effect.map((removed) => ({ removed })),
          ),
        "inbox.dismissAll": () =>
          board.inbox.dismissAll().pipe(
            Effect.flatMap(after),
            Effect.map((removed) => ({ removed })),
          ),
      })
      .pipe(Effect.orDie)

    publish = rpc.events
      .emit("changed", {})
      .pipe(Effect.catchCause((cause) => Effect.logWarning("failed to publish a board change", { cause })))
  }),
})
