// A stateful stand-in for the server's `molly.sidebar` RPC, for the specs of the sidebar of many sessions. It keeps the sections,
// pins, placements and manual unread marks the way the plugin's file does, and answers a search with a plain substring match over
// the titles and the transcripts it was given. The real store and the real SQLite index are covered by
// `packages/core/test/plugin/molly/sidebar*.test.ts`; what a spec holds is what the window does with the answers.

export type FakeLine = { messageID: string; text: string }

type Section = { id: string; name: string; collapsed: boolean }

export type SidebarState = {
  sections: Section[]
  placement: Record<string, string>
  pinned: string[]
  unread: string[]
}

export type SidebarOptions = {
  state?: Partial<SidebarState>
  /** Transcripts by session id, for the search. */
  transcripts?: Record<string, FakeLine[]>
  /** Session titles by id, for the search. */
  titles?: Record<string, string>
  /** The folder each session in the search works in, by id: the search row names its project from it. */
  directories?: Record<string, string>
  /** Sessions the search reports as archived, by id. */
  archived?: string[]
  /** Search answers as the index would: `building` with a progress, or `off`. */
  status?: "ready" | "building" | "off"
}

const ranges = (text: string, query: string): [number, number][] => {
  const lower = text.toLowerCase()
  const found: [number, number][] = []

  for (const word of query.toLowerCase().split(/\s+/).filter(Boolean)) {
    for (let from = lower.indexOf(word); from !== -1; from = lower.indexOf(word, from + word.length))
      found.push([from, from + word.length])
  }

  return found.toSorted((a, b) => a[0] - b[0])
}

export function fakeSidebar(options: SidebarOptions = {}) {
  const state: SidebarState = {
    sections: options.state?.sections ?? [],
    placement: options.state?.placement ?? {},
    pinned: options.state?.pinned ?? [],
    unread: options.state?.unread ?? [],
  }

  const calls: { method: string; input: unknown }[] = []

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- the hook of the mock server: each method below names what its input is
  const rpc = ({ rpcID, method, input }: { rpcID: string; method: string; input: unknown }) => {
    if (rpcID !== "molly.sidebar") return undefined
    calls.push({ method, input })

    if (method === "state") return state

    if (method === "section.create") {
      // SAFETY: the window sends this method's input in the shape the schema declares (`MollySidebar.Definition`).
      const { name } = input as { name: string }

      const section = {
        id: `sec_${state.sections.length + 1}`,
        name,
        collapsed: false,
      }

      state.sections.push(section)

      return section
    }

    if (method === "section.collapse") {
      // SAFETY: the window sends this method's input in the shape the schema declares (`MollySidebar.Definition`).
      const { id, collapsed } = input as { id: string; collapsed: boolean }

      state.sections.filter((section) => section.id === id).forEach((section) => (section.collapsed = collapsed))

      return { ok: true }
    }

    if (method === "session.pin") {
      // SAFETY: the window sends this method's input in the shape the schema declares (`MollySidebar.Definition`).
      const { sessionIDs, pinned } = input as {
        sessionIDs: string[]
        pinned: boolean
      }

      state.pinned = pinned
        ? [...sessionIDs, ...state.pinned.filter((id) => !sessionIDs.includes(id))]
        : state.pinned.filter((id) => !sessionIDs.includes(id))

      return { ok: true }
    }

    if (method === "session.move") {
      // SAFETY: the window sends this method's input in the shape the schema declares (`MollySidebar.Definition`).
      const { sessionIDs, sectionID } = input as {
        sessionIDs: string[]
        sectionID: string | null
      }

      for (const id of sessionIDs) {
        if (sectionID) state.placement[id] = sectionID
        else delete state.placement[id]
      }

      return { ok: true }
    }

    if (method === "session.unread") {
      // SAFETY: the window sends this method's input in the shape the schema declares (`MollySidebar.Definition`).
      const { sessionIDs, unread } = input as {
        sessionIDs: string[]
        unread: boolean
      }

      state.unread = unread
        ? [...new Set([...state.unread, ...sessionIDs])]
        : state.unread.filter((id) => !sessionIDs.includes(id))

      return { ok: true }
    }

    if (method === "search") {
      // SAFETY: the window sends this method's input in the shape the schema declares (`MollySidebar.Definition`).
      const { query } = input as { query: string }
      const status = options.status ?? "ready"

      if (status === "off") return { status, results: [], truncated: false }

      const results = Object.entries(options.titles ?? {}).flatMap(([sessionID, title]) => {
        const titleHit = ranges(title, query)
        const lines = (options.transcripts?.[sessionID] ?? []).filter((line) => ranges(line.text, query).length > 0)

        const matches = [
          ...(titleHit.length > 0
            ? [
                {
                  type: "title",
                  time: "2026-12-01T10:00:00.000Z",
                  snippet: title,
                  ranges: titleHit,
                },
              ]
            : []),
          ...lines.map((line) => ({
            messageID: line.messageID,
            type: "text",
            time: "2026-12-01T10:00:00.000Z",
            snippet: line.text,
            ranges: ranges(line.text, query),
          })),
        ]

        return matches.length > 0
          ? [
              {
                sessionID,
                title,
                directory: options.directories?.[sessionID] ?? "C:/OpenCode/QuietSidebar/molly",
                updated: "2026-12-01T10:00:00.000Z",
                archived: options.archived?.includes(sessionID) ?? false,
                matches,
              },
            ]
          : []
      })

      const answer = { status, results, truncated: false }

      return status === "building" ? { ...answer, progress: 0.4 } : answer
    }

    return { ok: true }
  }

  return { state, rpc, calls }
}
