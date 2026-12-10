import { createEffect, createSignal, untrack } from "solid-js"

/** A session the sidebar file names (a pin, a section) that the window's index does not hold: its row waits for this. */
export type Wanted<Ctx> = { key: string; ctx: Ctx; sessionID: string }

/**
 * `loading` is a request in flight, `found` a live session, `archived` one that left the list (no row, as for a session of the
 * window that is archived), `missing` an answer that there is no such session (deleted), `failed` a request that did not get an
 * answer: the row stays hidden and the lookup is tried again later, because a session is never called missing on a network error.
 */
export type Looked<S> =
  | { state: "loading" }
  | { state: "found"; session: S }
  | { state: "archived" }
  | { state: "missing" }
  | { state: "failed" }

/**
 * Looks up, by id, the sessions the person pinned or put in a section that are older than the index window. The index holds the
 * newest root sessions of a server, so a pin made a long time ago would otherwise vanish from the list while the server still
 * keeps it. Each id is asked once; a failed ask is retried the next time the set of wanted ids changes, and `refresh` asks them all again.
 *
 * `find` resolves with the session (archived or not), `undefined` when the server says there is none, and rejects on any other failure.
 */
export function createSessionLookup<Ctx, S extends { time: { archived?: number } }>(input: {
  wanted: () => readonly Wanted<Ctx>[]
  find: (ctx: Ctx, sessionID: string) => Promise<S | undefined>
}) {
  // A map that is replaced, not a store: a store merges the new state into the old one, and a `found` session's data would stay
  // behind a `missing`, and the session would be proxied for nothing.
  const [looked, setLooked] = createSignal<ReadonlyMap<string, Looked<S>>>(new Map())

  const put = (key: string, value: Looked<S>) => setLooked((current) => new Map(current).set(key, value))
  const asked = new Set<string>()
  const [round, setRound] = createSignal(0)

  createEffect(() => {
    const list = input.wanted()

    round()

    untrack(() => {
      for (const item of list) {
        if (asked.has(item.key)) continue

        asked.add(item.key)

        // A row that is already showing stays as it is until the new answer comes.
        if (!looked().has(item.key)) put(item.key, { state: "loading" })

        void input.find(item.ctx, item.sessionID).then(
          (session) =>
            put(
              item.key,
              !session ? { state: "missing" } : session.time.archived !== undefined ? { state: "archived" } : { state: "found", session },
            ),
          () => {
            // Asked again when the wanted set next changes.
            asked.delete(item.key)
            put(item.key, { state: "failed" })
          },
        )
      }
    })
  })

  return {
    /** Asks again about every wanted id (the window came back to the front): a session may have been archived or deleted meanwhile. */
    refresh: () => {
      asked.clear()
      setRound((value) => value + 1)
    },
    of: (key: string): Looked<S> | undefined => looked().get(key),
    /** A session that was archived through the sidebar: its row goes, and the id is not asked about again. */
    archived: (key: string) => {
      asked.add(key)
      put(key, { state: "archived" })
    },
    /** A session unarchived through the sidebar: it is asked about again, so a pin or a section older than the index gets its row back. */
    unarchived: (key: string) => {
      if (looked().get(key)?.state !== "archived") return

      asked.delete(key)
      setLooked((current) => {
        const next = new Map(current)

        next.delete(key)

        return next
      })
      setRound((value) => value + 1)
    },
  }
}
