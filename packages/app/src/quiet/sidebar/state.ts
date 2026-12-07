import { batch, createMemo, createSignal, onCleanup } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import type { RpcClient } from "@opencode/client/promise"
import { MollySidebar } from "@opencode/schema/molly-sidebar"
import { refusalMessage } from "../environments/client"

type Rpc = Omit<RpcClient<typeof MollySidebar.Definition>, "events"> & {
  readonly events?: Pick<RpcClient<typeof MollySidebar.Definition>["events"], "on">
}

/** What of a server's client the sidebar needs: its RPC. The real one is one, so is a fake in a test. */
export type SidebarApi = { readonly rpc: (definition: typeof MollySidebar.Definition) => Rpc }

export type ServerSidebar = ReturnType<typeof createServerSidebar>

// The schema's arrays are readonly; a store is written to, so it holds copies that are not.
type Held = { sections: { id: string; name: string; collapsed: boolean }[]; placement: Record<string, string>; pinned: string[]; unread: string[] }

const held = (state: MollySidebar.State): Held => ({
  sections: state.sections.map((section) => ({ ...section })),
  placement: { ...state.placement },
  pinned: [...state.pinned],
  unread: [...state.unread],
})

const EMPTY: Held = { sections: [], placement: {}, pinned: [], unread: [] }

/**
 * One server's sidebar file for the window: sections, pins and manual unread marks (`molly.sidebar`), kept in a store the
 * sidebar reads. The server publishes `changed` after every write, so every window re-reads; this window's own writes show
 * at once and the re-read settles them. A server without the RPC (an older build) has no sections and no pins, which is
 * not an error.
 */
export function createServerSidebar(input: { api: SidebarApi }) {
  const rpc = input.api.rpc(MollySidebar.Definition)
  const [store, setStore] = createStore<Held>({ ...EMPTY })
  const [loaded, setLoaded] = createSignal(false)
  const [available, setAvailable] = createSignal(true)

  const load = async () => {
    const next = await rpc.state({}).catch(() => undefined)

    batch(() => {
      if (next) setStore(reconcile(held(next)))

      setAvailable(next !== undefined)
      setLoaded(true)
    })
  }

  void load()

  const off = rpc.events?.on("changed", () => void load())
  onCleanup(() => off?.())

  const pinned = createMemo(() => new Set(store.pinned))
  const unread = createMemo(() => new Set(store.unread))

  /** A write the server may refuse: its reason (`invalid`) is an `Error` to show, any other failure is rethrown as it came. */
  const call = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (failure) {
      const message = refusalMessage(failure)

      throw message === undefined ? failure : new Error(message)
    }
  }

  // A write is shown at once and sent; if it fails, the file is read again so the window shows what the server holds.
  const optimistic = <T>(apply: () => void, send: () => Promise<T>) => {
    apply()

    return send().catch(() => load())
  }

  const without = (list: readonly string[], ids: readonly string[]) => list.filter((id) => !ids.includes(id))

  return {
    loaded,
    available,
    sections: () => store.sections,
    placement: () => store.placement,
    sectionOf: (sessionID: string): MollySidebar.Section | undefined => {
      const id = store.placement[sessionID]

      return id === undefined ? undefined : store.sections.find((section) => section.id === id)
    },
    isPinned: (sessionID: string) => pinned().has(sessionID),
    /** Pinned sessions, the newest pin first. */
    pins: () => store.pinned,
    /** Marked unread by hand. A session that is unread because an agent finished comes from the notifications instead. */
    isUnread: (sessionID: string) => unread().has(sessionID),
    reload: load,

    createSection: (name: string) => call(() => rpc["section.create"]({ name })),
    renameSection: (id: string, name: string) =>
      optimistic(
        () => setStore("sections", (item) => item.id === id, "name", name),
        () => rpc["section.rename"]({ id, name }),
      ),
    collapseSection: (id: string, collapsed: boolean) =>
      optimistic(
        () => setStore("sections", (item) => item.id === id, "collapsed", collapsed),
        () => rpc["section.collapse"]({ id, collapsed }),
      ),
    removeSection: (id: string) => rpc["section.remove"]({ id }).then(() => load()),

    pin: (sessionIDs: readonly string[], pinned: boolean) =>
      optimistic(
        () => setStore("pinned", pinned ? [...sessionIDs, ...without(store.pinned, sessionIDs)] : without(store.pinned, sessionIDs)),
        () => rpc["session.pin"]({ sessionIDs, pinned }),
      ),
    unread: (sessionIDs: readonly string[], unread: boolean) =>
      optimistic(
        () => setStore("unread", unread ? [...without(store.unread, sessionIDs), ...sessionIDs] : without(store.unread, sessionIDs)),
        () => rpc["session.unread"]({ sessionIDs, unread }),
      ),
    move: (sessionIDs: readonly string[], sectionID: string | null) =>
      call(() => rpc["session.move"]({ sessionIDs, sectionID })).then(() => load()),

    search: (search: MollySidebar.Search) => rpc.search(search),
  }
}
