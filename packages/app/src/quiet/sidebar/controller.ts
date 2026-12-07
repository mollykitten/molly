import { useNavigate } from "@solidjs/router"
import { Option, Schema } from "effect"
import { createMemo, createRoot, createSignal, onCleanup } from "solid-js"
import { displayName } from "@opencode/ui/project-avatar"
import { useGlobal } from "@/runtime/server/runtime"
import { useServers, ServerConnection } from "@/runtime/server/registry"
import { useLanguage } from "@/runtime/i18n/language"
import { showToast } from "@/shell/notifications/toast"
import { tabHref, useTabs } from "@/shell/tabs/tabs"
import type { InboxEntry, SessionInbox } from "@/shell/titlebar/inbox-model"
import type { QuietNav, QuietNavGroup, QuietSearchRow, QuietSessionRow, QuietSidebarActions } from "../shell/model"
import { arrange, type ArrangedGroup, type ArrangeEntry, type ServerFacts } from "./arrange"
import { createSidebarSearch } from "./search"
import { createServerSidebar, type ServerSidebar } from "./state"

/** Rows a project, a section or the unsorted rest shows before "Show more". */
export const GROUP_SESSIONS = 8

const FOLDED_KEY = "quiet.sidebar.folded"

const decodeFolded = Schema.decodeUnknownOption(Schema.Array(Schema.String))

// The groups the person folded in this window (a project's, and the pins), kept across reloads. A section's fold is kept on the
// server with the section. Storage can be missing or throw, and then the fold only lasts until the window closes.
const loadFolded = (): ReadonlySet<string> => {
  try {
    return new Set(Option.getOrElse(decodeFolded(JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]")), () => []))
  } catch {
    return new Set<string>()
  }
}

const saveFolded = (keys: ReadonlySet<string>) => {
  try {
    localStorage.setItem(FOLDED_KEY, JSON.stringify([...keys]))
  } catch {
    // Not kept; the fold still works for this window.
  }
}

/** A row's key is `server NUL session id`, the inbox entry's own. */
const split = (key: string) => {
  const at = key.indexOf("\0")

  return { server: key.slice(0, at), sessionID: key.slice(at + 1) }
}

type Row = ArrangeEntry & { entry: InboxEntry }

/**
 * The sidebar of many sessions: what the person arranged (pins, sections, unread marks) read from each server, the groups those
 * make of the sessions the window holds, the search over their transcripts, and the select mode with its bulk actions. It builds
 * view models and actions; `adapter/nav.ts` gives it the rows' base look and `shell/` draws what it returns.
 */
export function createSidebarController(input: {
  inbox: SessionInbox
  /** Root sessions, newest first. */
  roots: () => readonly InboxEntry[]
  childrenOf: (sessionID: string) => readonly InboxEntry[]
  /** A session's row as the sidebar always drew it: title, dot, marks, sub-sessions. */
  row: (entry: InboxEntry) => QuietSessionRow
  /** Shown past a group's limit: the session on screen, and any that waits (itself or a folded sub-session). */
  always: (entry: InboxEntry) => boolean
  /** The server of the session on screen, where a new section goes. */
  currentServer: () => string | undefined
}) {
  const global = useGlobal()
  const servers = useServers()
  const language = useLanguage()
  const navigate = useNavigate()
  const tabs = useTabs()

  // ---- each server's sidebar file ---------------------------------------------------------------------------------

  const cache = new Map<string, { ctx: unknown; sidebar: ServerSidebar; dispose: () => void }>()

  onCleanup(() => {
    for (const item of cache.values()) item.dispose()

    cache.clear()
  })

  const sidebars = createMemo(() =>
    servers.visible.flatMap((conn) => {
      const server = ServerConnection.key(conn)
      const ctx = global.serverCtx(server)

      if (!ctx) return []

      let found = cache.get(server)

      // A server that reconnects has a new context: its sidebar is read again through it.
      if (found && found.ctx !== ctx) {
        found.dispose()
        found = undefined
      }

      if (!found) {
        const made = createRoot((dispose) => ({ sidebar: createServerSidebar({ api: ctx.sdk.api }), dispose }))

        found = { ctx, ...made }
        cache.set(server, found)
      }

      return [{ server, sidebar: found.sidebar }]
    }),
  )

  const sidebarOf = (server: string) => sidebars().find((item) => item.server === server)?.sidebar

  const facts = createMemo(() => {
    const map = new Map<string, ServerFacts>()

    for (const { server, sidebar } of sidebars()) {
      map.set(server, {
        sections: sidebar.sections(),
        placement: sidebar.placement(),
        pins: sidebar.pins(),
      })
    }

    return map
  })

  // ---- folds, "show more" ----------------------------------------------------------------------------------------

  const [folded, setFolded] = createSignal<ReadonlySet<string>>(loadFolded())
  const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set())

  const flip = (set: ReadonlySet<string>, key: string) => {
    const next = new Set(set)

    if (!next.delete(key)) next.add(key)

    return next
  }

  // ---- the groups ------------------------------------------------------------------------------------------------

  const rows = createMemo<Row[]>(() =>
    input.roots().map((entry) => {
      const project = global.serverCtx(entry.server)?.projects.forSession(entry.session)

      return {
        entry,
        key: entry.key,
        server: entry.server,
        sessionID: entry.session.id,
        project: {
          key: `${entry.server}\n${entry.session.projectID}`,
          name: displayName(project ?? { worktree: entry.session.location.directory }),
        },
        always: input.always(entry),
      }
    }),
  )

  const arranged = createMemo(() =>
    arrange({
      entries: rows(),
      servers: facts(),
      folded: folded(),
      expanded: expanded(),
      limit: GROUP_SESSIONS,
      pinnedName: language.t("quiet.sidebar.pinned"),
    }),
  )

  const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set())
  const [selecting, setSelecting] = createSignal(false)

  const decorate = (row: Row): QuietSessionRow => {
    const base = input.row(row.entry)
    const sidebar = sidebarOf(row.server)
    const section = sidebar?.sectionOf(row.sessionID)
    const entry = row.entry

    return {
      ...base,
      server: row.server,
      // An agent finished while nobody looked (the notifications), or the person marked it by hand.
      unread: entry.status === "done" || entry.status === "failed" || !!sidebar?.isUnread(row.sessionID),
      pinned: !!sidebar?.isPinned(row.sessionID),
      section: section ? `section\n${row.server}\n${section.id}` : undefined,
      selected: selecting() ? selected().has(row.key) : undefined,
    }
  }

  const groups = createMemo<QuietNavGroup[]>(() =>
    arranged().map((group) => ({
      key: group.key,
      name: group.name,
      kind: group.kind,
      collapsed: group.collapsed,
      total: group.total,
      hidden: group.hidden,
      expanded: group.expanded,
      sessions: group.entries.map(decorate),
    })),
  )

  const sections = createMemo(() =>
    sidebars().flatMap(({ server, sidebar }) =>
      sidebar.sections().map((section) => ({ key: `section\n${server}\n${section.id}`, name: section.name, server })),
    ),
  )

  const byKey = createMemo(() => new Map(rows().map((row) => [row.key, row.entry])))

  const entryOf = (key: string) => byKey().get(key)

  // ---- search ----------------------------------------------------------------------------------------------------

  const projectName = (server: string, directory: string) => {
    const list = global.serverCtx(ServerConnection.Key.make(server))?.projects.list() ?? []
    const norm = (value: string) => value.replace(/[\\/]+$/, "")
    const target = norm(directory)

    const project = list
      .filter((item) => norm(item.worktree) === target || target.startsWith(`${norm(item.worktree)}/`) || target.startsWith(`${norm(item.worktree)}\\`))
      .toSorted((a, b) => b.worktree.length - a.worktree.length)[0]

    return displayName(project ?? { worktree: directory })
  }

  const search = createSidebarSearch({ servers: sidebars, project: projectName })

  // ---- opening ---------------------------------------------------------------------------------------------------

  /** Opens a session; with `messageID` the timeline lands on that message (its `#message-<id>` hash). */
  const open = (server: string, sessionID: string, messageID?: string) => {
    const entry = entryOf(`${server}\0${sessionID}`)

    entry?.ctx.projects.touch(entry.ctx.projects.forSession(entry.session)?.worktree ?? entry.session.location.directory)

    const tab = tabs.addSessionTab({ server: ServerConnection.Key.make(server), sessionId: sessionID })

    tabs.select(tab)

    if (messageID) navigate(`${tabHref(tab)}#message-${messageID}`, { replace: true })

    // Looking at a session that the person marked unread by hand reads it.
    const sidebar = sidebarOf(server)

    if (sidebar?.isUnread(sessionID)) void sidebar.unread([sessionID], false)
  }

  // ---- bulk archive ----------------------------------------------------------------------------------------------

  /** The sessions and the sub-sessions they started: a parent that leaves must not leave its children as roots in the list. */
  const withChildren = (entries: readonly InboxEntry[]) => {
    const seen = new Set<string>()
    const out: InboxEntry[] = []

    for (const entry of entries) {
      for (const item of [entry, ...input.childrenOf(entry.session.id)]) {
        if (seen.has(item.key)) continue

        seen.add(item.key)
        out.push(item)
      }
    }

    return out
  }

  const archive = async (entries: readonly InboxEntry[]) => {
    // One after another: each archive closes the session's tabs and moves it in the local cache, and the server answers in turn.
    for (const entry of withChildren(entries)) await input.inbox.archive(entry)

    if (entries.length > 0) showToast({ title: language.plural("quiet.sidebar.archived", entries.length) })
  }

  // ---- select mode -----------------------------------------------------------------------------------------------

  const chosen = createMemo(() => [...selected()].flatMap((key) => {
    const entry = entryOf(key)

    return entry ? [entry] : []
  }))

  const selection = createMemo(() => {
    if (!selecting()) return undefined

    const list = chosen()
    const serversOf = new Set(list.map((entry) => entry.server))

    return {
      count: list.length,
      pinned: list.length > 0 && list.every((entry) => sidebarOf(entry.server)?.isPinned(entry.session.id)),
      server: serversOf.size === 1 ? [...serversOf][0] : undefined,
    }
  })

  const endSelect = () => {
    setSelecting(false)
    setSelected(new Set<string>())
  }

  const perServer = (entries: readonly InboxEntry[]) => {
    const map = new Map<string, string[]>()

    for (const entry of entries) map.set(entry.server, [...(map.get(entry.server) ?? []), entry.session.id])

    return map
  }

  const parseSection = (key: string | undefined) => {
    if (key === undefined) return undefined

    const [, server, id] = key.split("\n")

    return server && id ? { server, id } : undefined
  }

  const move = (entries: readonly InboxEntry[], key: string | undefined) => {
    const target = parseSection(key)

    for (const [server, ids] of perServer(entries)) {
      if (target && target.server !== server) continue

      void sidebarOf(server)?.move(ids, target?.id ?? null)
    }
  }

  const pin = (entries: readonly InboxEntry[], pinned: boolean) => {
    for (const [server, ids] of perServer(entries)) void sidebarOf(server)?.pin(ids, pinned)
  }

  // ---- what the shell calls --------------------------------------------------------------------------------------

  const groupOf = (key: string): ArrangedGroup<Row> | undefined => arranged().find((group) => group.key === key)

  const actions: QuietSidebarActions = {
    setQuery: search.setQuery,
    openResult: (row: QuietSearchRow) => {
      const { server, sessionID } = split(row.key)

      open(server, sessionID, row.messageID)
    },
    toggleGroup: (key) => {
      const group = groupOf(key)

      if (group?.kind === "section" && group.server && group.sectionID) {
        void sidebarOf(group.server)?.collapseSection(group.sectionID, !group.collapsed)

        return
      }

      setFolded((current) => {
        const next = flip(current, key)

        saveFolded(next)

        return next
      })
    },
    expandGroup: (key) => setExpanded((current) => flip(current, key)),
    pin: (key, pinned) => {
      const entry = entryOf(key)

      if (entry) pin([entry], pinned)
    },
    unread: (key, unread) => {
      const entry = entryOf(key)

      if (!entry) return

      void sidebarOf(entry.server)?.unread([entry.session.id], unread)

      // "Mark as read" also reads what the notifications hold: a turn that finished while nobody looked.
      if (!unread && (entry.status === "done" || entry.status === "failed")) input.inbox.markViewed(entry)
    },
    move: (key, section) => {
      const entry = entryOf(key)

      if (entry) move([entry], section)
    },
    archive: (key) => {
      const entry = entryOf(key)

      if (entry) void archive([entry])
    },
    createSection: (name) => {
      const server = input.currentServer() ?? sidebars()[0]?.server
      const sidebar = server ? sidebarOf(server) : undefined

      void sidebar?.createSection(name.trim()).catch(() => showToast({ title: language.t("quiet.sidebar.section.failed") }))
    },
    renameSection: (key, name) => {
      const target = parseSection(key)

      if (target) void sidebarOf(target.server)?.renameSection(target.id, name.trim())
    },
    removeSection: (key) => {
      const target = parseSection(key)

      if (target) void sidebarOf(target.server)?.removeSection(target.id)
    },
    select: {
      start: () => setSelecting(true),
      cancel: endSelect,
      toggle: (key) => setSelected((current) => flip(current, key)),
      pin: () => {
        const list = chosen()

        pin(list, !list.every((entry) => sidebarOf(entry.server)?.isPinned(entry.session.id)))
        endSelect()
      },
      move: (section) => {
        move(chosen(), section)
        endSelect()
      },
      archive: () => {
        const list = chosen()

        endSelect()
        void archive(list)
      },
    },
  }

  /** The `groups` navigation: sections, pins, search and select mode on top of the project groups. */
  const nav = createMemo<QuietNav>(() => ({
    type: "groups",
    groups: groups(),
    search: search.state(),
    sections: sections(),
    selecting: selection(),
  }))

  return { nav, actions, open }
}
