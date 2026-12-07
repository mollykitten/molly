import { createMemo, createSignal } from "solid-js"
import { arrange } from "../sidebar/arrange"
import { noNavActions, type QuietNav, type QuietNavActions, type QuietSearch, type QuietSearchRow, type QuietSessionRow } from "../shell/model"

// The sidebar of many sessions on fixtures: a few dozen sessions across four projects with pins, sections, unread marks and every
// status, and the same arrangement (`arrange`) the app uses, so the Lab shows what the real sidebar draws. The actions work on
// local signals: pin, unread, move, archive, folds, select mode and a search over made-up transcripts.

type Mark = QuietSessionRow["mark"]

type Fake = { id: string; title: string; project: string; mark: Mark; unread?: boolean; lines: string[] }

const PROJECTS = ["molly", "sota-client", "kittencore", "lumea-app"] as const

const TITLES: Record<(typeof PROJECTS)[number], string[]> = {
  molly: [
    "Sidebar for many sessions",
    "Model profiles in the composer",
    "Forge layer with GitLab merge requests",
    "Fix the scrim over the dialog",
    "Quiet kit: toasts",
    "Self-learning memory review",
    "Mixture of Agents roles",
    "Russian locale parity",
    "Code mode refuses the new RPC",
    "Worktree cleanup after archive",
    "Session search index flag",
    "Release notes for 2.4",
  ],
  "sota-client": [
    "Tunnel on network switch",
    "Review MR !212",
    "Windows tray icons",
    "Installer signing and notarization",
    "Reconnect after sleep",
    "Split tunneling rules",
    "Crash on empty config",
    "Kill switch on Android",
  ],
  kittencore: [
    "sing-box 1.13 migration",
    "Probe timeouts",
    "Fallback outbounds",
    "Reconnect on config reload",
    "DNS leak test",
    "Memory growth in the long run",
  ],
  "lumea-app": [
    "Tickets from the shift",
    "Broadcast retries",
    "Quick replies import",
    "Client merge screen",
    "Issue link from ticket",
  ],
}

const LINES = [
  "The walrus module reads the config before the tunnel starts.",
  "Pin the walrus section to the top of the sidebar.",
  "Search over transcripts uses the SQLite index, no model call.",
  "The sidebar keeps its sections in one file under the home folder.",
  "Archive keeps the worktree on disk; only the session moves.",
  "Run the migration once, then verify the checksum.",
]

function build(count: number): Fake[] {
  const out: Fake[] = []
  let at = 0

  // Newest first: round-robin through the projects so the order mixes them as real use does.
  for (let round = 0; out.length < count; round += 1) {
    for (const project of PROJECTS) {
      const titles = TITLES[project]
      const base = titles[round % titles.length]!
      // Past the last title the list repeats with a counter, so any `count` ends.
      const title = round < titles.length ? base : `${base} (${Math.floor(round / titles.length) + 1})`

      if (out.length >= count) break

      const marks: Mark[] = ["none", "none", "none", "working", "none", "failed", "none", "done", "none", "waiting"]
      const mark = at === 0 ? "active" : (marks[at % marks.length] ?? "none")

      out.push({
        id: `s${at}`,
        title,
        project,
        mark,
        unread: mark === "done" || mark === "failed" || at % 11 === 4,
        lines: [LINES[at % LINES.length]!, LINES[(at + 2) % LINES.length]!],
      })
      at += 1
    }
  }

  return out
}

const words = (query: string) => query.toLowerCase().split(/\s+/).filter(Boolean)

/** Where each word of `query` starts in `text`, as `[start, end)` pairs, in order. */
function marks(text: string, query: string): [number, number][] {
  const lower = text.toLowerCase()
  const found: [number, number][] = []

  for (const word of words(query)) {
    for (let from = lower.indexOf(word); from !== -1; from = lower.indexOf(word, from + word.length)) found.push([from, from + word.length])
  }

  return found.toSorted((a, b) => a[0] - b[0])
}

export type SidebarFixtureOptions = {
  count?: number
  query?: string
  selecting?: boolean
  /** Ids chosen at the start. */
  selected?: string[]
  /** What the search answers: its status and progress, or no index. */
  searchStatus?: QuietSearch["status"]
  progress?: number
  /** Start with these pins, section placements. */
  pins?: string[]
  folded?: string[]
  /** The list as it was before sections, pins and search: a group per project, the newest eight each, no actions. For comparison. */
  legacy?: boolean
}

export function createSidebarFixture(options: SidebarFixtureOptions = {}) {
  const [sessions, setSessions] = createSignal(build(options.count ?? 62))
  const [pins, setPins] = createSignal<string[]>(options.pins ?? ["s2", "s5", "s9"])
  const [unread, setUnread] = createSignal<ReadonlySet<string>>(new Set(sessions().filter((item) => item.unread).map((item) => item.id)))

  const [sections, setSections] = createSignal([
    { id: "review", name: "Needs review", collapsed: false },
    { id: "later", name: "Later", collapsed: true },
  ])

  const [placement, setPlacement] = createSignal<Record<string, string>>({ s1: "review", s6: "review", s13: "review", s3: "later", s7: "later", s12: "later" })
  const [folded, setFolded] = createSignal<ReadonlySet<string>>(new Set(options.folded ?? []))
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set())
  const [query, setQuery] = createSignal(options.query ?? "")
  const [selecting, setSelecting] = createSignal(options.selecting ?? false)
  const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set(options.selected ?? []))

  const flip = (set: ReadonlySet<string>, key: string) => {
    const next = new Set(set)

    if (!next.delete(key)) next.add(key)

    return next
  }

  const arranged = createMemo(() =>
    arrange({
      entries: sessions().map((item) => ({
        key: item.id,
        server: "local",
        sessionID: item.id,
        project: { key: `local\n${item.project}`, name: item.project },
        always: item.mark === "active" || item.mark === "waiting",
        item,
      })),
      servers: new Map([["local", { sections: sections(), placement: placement(), pins: pins() }]]),
      folded: folded(),
      expanded: expanded(),
      limit: 8,
      pinnedName: "Pinned",
    }),
  )

  const row = (item: Fake): QuietSessionRow => ({
    key: item.id,
    title: item.title,
    mark: item.mark,
    unread: unread().has(item.id),
    pinned: pins().includes(item.id),
    section: placement()[item.id] ? `section\nlocal\n${placement()[item.id]}` : undefined,
    server: "local",
    selected: selecting() ? selected().has(item.id) : undefined,
  })

  const search = createMemo<QuietSearch>(() => {
    const text = query().trim()

    if (!text) return { query: query(), status: "idle", results: [], truncated: false }

    const status = options.searchStatus ?? "ready"

    if (status === "off" || status === "failed") return { query: query(), status, results: [], truncated: false }

    const results = sessions().flatMap((item, index): QuietSearchRow[] => {
      const titleRanges = marks(item.title, text)
      const line = item.lines.find((candidate) => marks(candidate, text).length > 0)

      if (titleRanges.length === 0 && !line) return []

      return [
        {
          key: item.id,
          messageID: line ? `msg_${item.id}` : undefined,
          title: item.title,
          titleRanges,
          snippet: line,
          snippetRanges: line ? marks(line, text) : undefined,
          project: item.project,
          time: Date.now() - (index + 1) * 3_600_000 * 7,
          archived: false,
        },
      ]
    })

    return {
      query: query(),
      status,
      progress: options.progress,
      results: results.slice(0, 20),
      truncated: results.length > 20,
    }
  })

  const legacy = createMemo<QuietNav>(() => ({
    type: "groups",
    groups: PROJECTS.map((project) => ({
      key: project,
      name: project,
      sessions: sessions()
        .filter((item) => item.project === project)
        .slice(0, 8)
        // No unread marks before: the list only knew the dot of status.
        .map((item) => ({ ...row(item), unread: undefined })),
    })),
  }))

  const full = createMemo<QuietNav>(() => ({
    type: "groups",
    groups: arranged().map((group) => ({
      key: group.key,
      name: group.name,
      kind: group.kind,
      collapsed: group.collapsed,
      total: group.total,
      hidden: group.hidden,
      expanded: group.expanded,
      sessions: group.entries.map((entry) => row(entry.item)),
    })),
    search: search(),
    sections: sections().map((section) => ({ key: `section\nlocal\n${section.id}`, name: section.name, server: "local" })),
    selecting: selecting()
      ? { count: selected().size, pinned: [...selected()].length > 0 && [...selected()].every((id) => pins().includes(id)), server: "local" }
      : undefined,
  }))

  const nav = () => (options.legacy ? legacy() : full())

  const sectionId = (key: string | undefined) => key?.split("\n")[2]

  const removeIds = (ids: Iterable<string>) => {
    const gone = new Set(ids)

    setSessions((list) => list.filter((item) => !gone.has(item.id)))
    setSelected(new Set<string>())
  }

  const actions: QuietNavActions = {
    ...noNavActions,
    sidebar: {
      setQuery,
      openResult() {},
      toggleGroup: (key) => {
        const section = sectionId(key)

        if (key.startsWith("section\n") && section) setSections((list) => list.map((item) => (item.id === section ? { ...item, collapsed: !item.collapsed } : item)))
        else setFolded((current) => flip(current, key))
      },
      expandGroup: (key) => setExpanded((current) => flip(current, key)),
      pin: (key, pinned) => setPins((list) => (pinned ? [key, ...list.filter((id) => id !== key)] : list.filter((id) => id !== key))),
      unread: (key, value) => setUnread((current) => (value ? new Set([...current, key]) : new Set([...current].filter((id) => id !== key)))),
      move: (key, section) => setPlacement((current) => {
        const { [key]: _, ...rest } = current
        const id = sectionId(section)

        return id ? { ...rest, [key]: id } : rest
      }),
      archive: (key) => removeIds([key]),
      createSection: (name) => setSections((list) => [...list, { id: `n${list.length}`, name, collapsed: false }]),
      renameSection: (key, name) => setSections((list) => list.map((item) => (item.id === sectionId(key) ? { ...item, name } : item))),
      removeSection: (key) => setSections((list) => list.filter((item) => item.id !== sectionId(key))),
      select: {
        start: () => setSelecting(true),
        cancel: () => {
          setSelecting(false)
          setSelected(new Set<string>())
        },
        toggle: (key) => setSelected((current) => flip(current, key)),
        pin: () => {
          const ids = [...selected()]
          const all = ids.every((id) => pins().includes(id))

          setPins((list) => (all ? list.filter((id) => !ids.includes(id)) : [...ids, ...list.filter((id) => !ids.includes(id))]))
          setSelecting(false)
          setSelected(new Set<string>())
        },
        move: (section) => {
          const id = sectionId(section)

          setPlacement((current) => {
            const next = { ...current }

            for (const key of selected()) {
              if (id) next[key] = id
              else delete next[key]
            }

            return next
          })
          setSelecting(false)
          setSelected(new Set<string>())
        },
        archive: () => {
          removeIds(selected())
          setSelecting(false)
        },
      },
    },
  }

  return { nav, actions: options.legacy ? noNavActions : actions }
}
