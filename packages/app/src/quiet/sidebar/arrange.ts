// How the sessions the window holds become the sidebar's groups: the person's pins first, then their sections, then every
// other session under its project. Pure: it takes what the server's sidebar file says and the window's own folds, and
// returns the groups in the order they are drawn. A group holds the rows that show; the rest are counted behind "Show more".

export type ArrangeEntry = {
  /** The row's key in the sidebar. */
  key: string
  server: string
  sessionID: string
  project: { key: string; name: string }
  /** Shown even past the limit: the session on screen, one that waits for the person. */
  always?: boolean
}

/** What one server's sidebar file says. */
export type ServerFacts = {
  sections: readonly { id: string; name: string; collapsed: boolean }[]
  /** A session id to the id of the section it sits in. */
  placement: Readonly<Record<string, string>>
  /** Pinned session ids, the newest pin first. */
  pins: readonly string[]
}

export type ArrangedGroup<E> = {
  key: string
  name: string
  kind: "pinned" | "section" | "project"
  /** For a section: its server and id, to rename, fold or remove it. */
  server?: string
  sectionID?: string
  collapsed: boolean
  /** Every row the group holds. */
  total: number
  /** The rows that show. */
  entries: E[]
  /** Rows behind "Show N more". */
  hidden: number
  /** Showing all rows, with more than the limit to show. */
  expanded: boolean
}

export const PINNED_KEY = "pinned"

export const sectionKey = (server: string, id: string) => `section\n${server}\n${id}`

export function arrange<E extends ArrangeEntry>(input: {
  /** Root sessions, newest first. */
  entries: readonly E[]
  /** By server key, in the order the servers are listed. A server missing here has no pins and no sections. */
  servers: ReadonlyMap<string, ServerFacts>
  /** Project groups the person folded in this window. */
  folded: ReadonlySet<string>
  /** Groups that show all their rows. */
  expanded: ReadonlySet<string>
  /** Rows a group shows before "Show more". */
  limit: number
  pinnedName: string
}): ArrangedGroup<E>[] {
  const byServer = new Map<string, Map<string, E>>()

  for (const entry of input.entries) {
    const list = byServer.get(entry.server) ?? new Map<string, E>()

    list.set(entry.sessionID, entry)
    byServer.set(entry.server, list)
  }

  const placed = new Set<E>()

  const group = (
    key: string,
    name: string,
    kind: ArrangedGroup<E>["kind"],
    rows: readonly E[],
    collapsed: boolean,
    extra: Partial<Pick<ArrangedGroup<E>, "server" | "sectionID">> = {},
  ): ArrangedGroup<E> => {
    // Pins are the person's choice, so all of them show. A long list of anything else shows its first rows, and any row that
    // is open or waits for the person, so nothing that needs them hides behind the button.
    const all = kind === "pinned" || input.expanded.has(key) || rows.length <= input.limit
    const shown = all ? [...rows] : rows.filter((row, index) => index < input.limit || row.always)

    return {
      key,
      name,
      kind,
      ...extra,
      collapsed,
      total: rows.length,
      entries: shown,
      hidden: rows.length - shown.length,
      expanded: kind !== "pinned" && input.expanded.has(key) && rows.length > input.limit,
    }
  }

  const out: ArrangedGroup<E>[] = []

  const pins: E[] = []

  for (const [server, facts] of input.servers) {
    for (const id of facts.pins) {
      const entry = byServer.get(server)?.get(id)

      if (entry && !placed.has(entry)) {
        pins.push(entry)
        placed.add(entry)
      }
    }
  }

  if (pins.length > 0) out.push(group(PINNED_KEY, input.pinnedName, "pinned", pins, input.folded.has(PINNED_KEY)))

  for (const [server, facts] of input.servers) {
    for (const section of facts.sections) {
      const rows = input.entries.filter(
        (entry) => entry.server === server && !placed.has(entry) && facts.placement[entry.sessionID] === section.id,
      )

      for (const row of rows) placed.add(row)

      // An empty section stays: a session is put into it from a row's menu.
      out.push(group(sectionKey(server, section.id), section.name, "section", rows, section.collapsed, { server, sectionID: section.id }))
    }
  }

  const projects = new Map<string, { name: string; rows: E[] }>()

  for (const entry of input.entries) {
    if (placed.has(entry)) continue

    const found = projects.get(entry.project.key) ?? { name: entry.project.name, rows: [] }

    found.rows.push(entry)
    projects.set(entry.project.key, found)
  }

  for (const [key, found] of projects) out.push(group(key, found.name, "project", found.rows, input.folded.has(key)))

  return out
}
