import { SubsessionLink } from "@opencode/plugin-team/sessions/link"

// Sub-sessions in the sidebar. A sub-session is an ordinary root session; its marker in `metadata` names the session
// that started it. This turns a flat list of sessions into roots with their children nested, and the inbox statuses
// into the four marks the sidebar draws.

export type SubsessionStatus = "working" | "idle" | "waiting" | "failed"

type Inbox = "approval" | "input" | "working" | "failed" | "done" | "ready"

export const statusOf = (status: Inbox): SubsessionStatus =>
  status === "approval" || status === "input"
    ? "waiting"
    : status === "working"
      ? "working"
      : status === "failed"
        ? "failed"
        : "idle"

/** What the marker is read from: the session's id and metadata. */
export type SubsessionSource = Parameters<typeof SubsessionLink.read>[0]

type Nestable = { readonly session: SubsessionSource }

/**
 * `entries` split into the roots (in their order) and the children of each root, sorted by when they were started.
 * A child nests only under a parent that is in the same list; one whose parent is missing stays a root so it does not
 * vanish. A sub-session of a sub-session joins the children of the top session of its chain, since the sidebar nests
 * one level.
 */
export function nest<T extends Nestable>(entries: readonly T[]) {
  const byID = new Map(entries.map((entry) => [entry.session.id, entry]))

  const parentOf = (entry: T) => {
    const parentID = SubsessionLink.read(entry.session)?.parentID

    return parentID !== undefined && parentID !== entry.session.id ? byID.get(parentID) : undefined
  }

  // The top of a chain, or undefined when the chain loops back on itself (then the entry is a root).
  const topOf = (entry: T): T | undefined => {
    const seen = new Set([entry.session.id])

    for (let parent = parentOf(entry); parent; parent = parentOf(parent)) {
      if (seen.has(parent.session.id)) return undefined

      seen.add(parent.session.id)
      entry = parent
    }

    return entry
  }

  const children = new Map<string, T[]>()
  const roots: T[] = []

  for (const entry of entries) {
    const top = parentOf(entry) ? topOf(entry) : undefined

    if (!top || top === entry) {
      roots.push(entry)
      continue
    }

    children.set(top.session.id, [...(children.get(top.session.id) ?? []), entry])
  }

  const created = (entry: T) => SubsessionLink.read(entry.session)?.created ?? 0

  for (const [id, list] of children) children.set(id, list.toSorted((a, b) => created(a) - created(b)))

  return { roots, childrenOf: (parentID: string): readonly T[] => children.get(parentID) ?? [] }
}
