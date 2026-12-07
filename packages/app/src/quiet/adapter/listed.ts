// What the Quiet sidebar lists. The session index the server returns leaves archived sessions out, but the inbox merges
// the sessions this window has loaded back in (every session it opened, or that the server announced while the window
// was open), and those keep their row after a `session.archived` event: the event only stamps `time.archived` on them.
// The sidebar drops them here, so an archived session leaves the list at once and comes back when it is unarchived.

type Listable = { readonly session: { readonly time: { readonly archived?: number } } }

/** The entries the sidebar shows: every one that is not archived, in the same order. */
export function listed<T extends Listable>(entries: readonly T[]): T[] {
  return entries.filter((entry) => entry.session.time.archived === undefined)
}
