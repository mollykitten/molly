import { MollyBoard } from "@opencode/schema/molly-board"
import { createEffect, createMemo, onCleanup } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import type { NewResult, StoredResult } from "./inbox-map"

export type BoardIdea = { id: string; title: string; project: string; directory?: string; created: number }

const CURSOR_KEY = "molly.inbox.cursor"

const readCursor = () => {
  try {
    const value = Number(localStorage.getItem(CURSOR_KEY))

    return Number.isFinite(value) && value > 0 ? value : undefined
  } catch {
    return undefined
  }
}

const writeCursor = (value: number) => {
  try {
    localStorage.setItem(CURSOR_KEY, String(value))
  } catch {
    // The cursor only avoids re-reading runs; without storage the keys of the store still make it idempotent.
  }
}

/**
 * The local part of the board: the ideas and the inbox results the molly.board plugin keeps under `$MOLLY_HOME` on the
 * machine's own server. They are read once, again whenever the plugin says they changed, and written through its RPC.
 */
export function createBoardStore() {
  const global = useGlobal()
  const servers = useServers()

  const [state, setState] = createStore<{ ideas: BoardIdea[]; inbox: StoredResult[]; ready: boolean }>({
    ideas: [],
    inbox: [],
    ready: false,
  })

  // The first connected server: the app's own, where molly's data lives. Remote servers keep their own machine's files.
  const home = createMemo(() => {
    for (const conn of servers.visible) {
      const ctx = global.serverCtx(ServerConnection.key(conn))

      if (ctx && ctx.sdk.connection.status() === "connected") return ctx
    }
  })

  // Any folder the server knows is a location for the call: the home folder when it has told us, else a project's.
  const directory = () => {
    const ctx = home()

    return ctx?.sync.data.path.home || ctx?.projects.last()?.worktree || ctx?.projects.list()[0]?.worktree
  }

  const location = () => ({ location: { directory: directory() ?? "" } })

  const refresh = async () => {
    const ctx = home()

    if (!ctx) return

    const rpc = ctx.sdk.api.rpc(MollyBoard.Definition)
    const [ideas, inbox] = await Promise.all([rpc["ideas.list"]({}, location()), rpc["inbox.list"]({}, location())])

    setState("ideas", reconcile([...ideas], { key: "id" }))
    setState("inbox", reconcile([...inbox], { key: "id" }))
    setState("ready", true)
  }

  createEffect(() => {
    const ctx = home()

    if (!ctx || !directory()) return

    void refresh().catch(() => undefined)

    const stop = ctx.sdk.api.rpc(MollyBoard.Definition).events.on("changed", () => void refresh().catch(() => undefined))

    onCleanup(stop)
  })

  const rpc = () => {
    const ctx = home()

    if (!ctx) throw new Error("The board store is not reachable")

    return ctx.sdk.api.rpc(MollyBoard.Definition)
  }

  return {
    ideas: () => state.ideas,
    inbox: () => state.inbox,
    ready: () => state.ready,
    /** False while no server is connected: the board then shows no ideas and says so rather than losing a typed one. */
    available: () => !!home(),
    addIdea: async (input: { title: string; project: string; directory?: string }) => rpc()["ideas.add"](input, location()),
    removeIdea: async (id: string) => rpc()["ideas.remove"]({ id }, location()),
    markRead: async (id: string) => rpc()["inbox.markRead"]({ id }, location()),
    dismiss: async (id: string) => rpc()["inbox.dismiss"]({ id }, location()),
    dismissAll: async () => rpc()["inbox.dismissAll"]({}, location()),
    /** Stores results of runs the window saw finish; the plugin ignores keys it already has or the person dismissed. */
    ingest: async (items: readonly NewResult[]) =>
      Promise.all(items.map((item) => rpc()["inbox.add"](item, location()))),
    cursor: { read: readCursor, write: writeCursor },
  }
}

export type BoardStore = ReturnType<typeof createBoardStore>
