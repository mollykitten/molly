import { useNavigate } from "@solidjs/router"
import { Option, Schema } from "effect"
import { useQueryClient } from "@tanstack/solid-query"
import { createEffect, createMemo, createRoot, createSignal, on, onCleanup, untrack, type JSX } from "solid-js"
import { displayName } from "@opencode/ui/project-avatar"
import { useDialog } from "@opencode/ui/context/dialog"
import { useGlobal } from "@/runtime/server/runtime"
import { useServers, ServerConnection } from "@/runtime/server/registry"
import { useLanguage } from "@/runtime/i18n/language"
import { showToast } from "@/shell/notifications/toast"
import { tabHref, useTabs } from "@/shell/tabs/tabs"
import type { InboxEntry, SessionInbox } from "@/shell/titlebar/inbox-model"
import { offerWorktreesFor } from "../location/cleanup"
import type { QuietAppNav, QuietNavGroup, QuietSearchRow, QuietSessionRow, QuietSidebarActions } from "../shell/model"
import { archiveView, initialArchive, transitionArchive, unarchiving, type ArchiveEffect, type ArchiveEvent, type ArchiveRow } from "./archive-machine"
import { arrange, type ArrangedGroup, type ArrangeEntry, type ServerFacts } from "./arrange"
import { formatServerError, isSessionNotFoundError } from "@/runtime/server/errors"
import type { ServerCtx } from "@/runtime/server/runtime"
import { createSessionLookup } from "./lookup"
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

const ARCHIVE_OPEN_KEY = "quiet.nav.archive.open"

/** Archived sessions the Archive section asks each server for, and lists at most. */
const ARCHIVE_LIMIT = 50

/** A server that does not answer within this leaves the Archive section with what the others said, or with its error. */
const ARCHIVE_TIMEOUT_MS = 15_000

// Whether the Archive section is open, kept across reloads; folded by default and when storage is missing.
const loadArchiveOpen = () => {
  try {
    return localStorage.getItem(ARCHIVE_OPEN_KEY) === "true"
  } catch {
    return false
  }
}

const saveArchiveOpen = (open: boolean) => {
  try {
    localStorage.setItem(ARCHIVE_OPEN_KEY, String(open))
  } catch {
    // Not kept; the fold still works for this window.
  }
}

/** The caches of the session lists a change of archive moves a session between, read again after an unarchive. */
const SESSION_LISTS = ["home-sessions", "inbox-sessions", "inbox-archived-sessions"] as const

/** A row's key is `server NUL session id`, the inbox entry's own. */
const split = (key: string) => {
  const at = key.indexOf("\0")

  return { server: key.slice(0, at), sessionID: key.slice(at + 1) }
}

/** A row of the sidebar: a session the window holds, or (`entry` absent) one the sidebar file names and the server does not have. */
type Row = ArrangeEntry & { entry?: InboxEntry }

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
  const dialog = useDialog()
  const queryClient = useQueryClient()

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

  // The server's name beside what lives on it: nothing for this computer, or while only one server is listed.
  const hostOf = (server: string) => {
    const connection = servers.list.find((item) => ServerConnection.key(item) === server)

    return connection && servers.tag(connection)
  }

  const onHost = (server: string, name: string) => [name, hostOf(server)].filter(Boolean).join(" · ")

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

  const projectOf = (entry: InboxEntry) => {
    const project = global.serverCtx(entry.server)?.projects.forSession(entry.session)

    return {
      key: `${entry.server}\n${entry.session.projectID}`,
      name: onHost(entry.server, displayName(project ?? { worktree: entry.session.location.directory })),
    }
  }

  const rowOf = (entry: InboxEntry): Row => ({
    entry,
    key: entry.key,
    server: entry.server,
    sessionID: entry.session.id,
    project: projectOf(entry),
    always: input.always(entry),
  })

  // The index holds the newest root sessions, so a pin or a section made long ago can name a session it does not hold. Those are
  // asked for by id once the index and the sidebar file are both read; a session found is a row like the others, and one the
  // server has no more is a row that says so, with the way to let the pin go.
  type Want = { key: string; ctx: ServerCtx; sessionID: string }

  const sameWanted = (a: readonly Want[], b: readonly Want[]) =>
    a.length === b.length && a.every((item, index) => item.key === b[index]?.key && item.ctx === b[index]?.ctx)

  // The same ids on the same servers are the same set, whatever else in the list changed (a status, a title): a failed lookup is
  // not asked again on every tick of a running agent.
  const wanted = createMemo<Want[]>(
    () => {
      if (input.inbox.loading()) return []

      const held = new Set(input.roots().map((entry) => entry.key))

      return sidebars().flatMap(({ server, sidebar }) => {
        const ctx = global.serverCtx(server)

        if (!ctx || !sidebar.loaded()) return []

        const ids = new Set([...sidebar.pins(), ...Object.keys(sidebar.placement())])

        return [...ids].flatMap((sessionID) => {
          const key = `${server}\0${sessionID}`

          return held.has(key) ? [] : [{ key, ctx, sessionID }]
        })
      })
    },
    [],
    { equals: sameWanted },
  )

  const lookup = createSessionLookup({
    wanted,
    find: (ctx: ServerCtx, sessionID) =>
      ctx.sdk.api.session.get({ sessionID }).catch((cause: unknown) => {
        if (!isSessionNotFoundError(cause, sessionID)) throw cause

        return undefined
      }),
  })

  // A session found by id has no live feed in the window, so coming back to the window asks again: it may have been archived,
  // deleted or renamed from somewhere else meanwhile.
  const refreshLooked = () => {
    if (!document.hidden) lookup.refresh()
  }

  document.addEventListener("visibilitychange", refreshLooked)
  window.addEventListener("focus", refreshLooked)

  onCleanup(() => {
    document.removeEventListener("visibilitychange", refreshLooked)
    window.removeEventListener("focus", refreshLooked)
  })

  const rows = createMemo<Row[]>(() => {
    const held = input.roots().map(rowOf)

    const found = wanted().flatMap(({ key, ctx, sessionID }): Row[] => {
      const looked = lookup.of(key)
      const server = split(key).server

      if (looked?.state === "missing")
        return [{ key, server, sessionID, project: { key: `missing\n${server}`, name: "" } }]

      if (looked?.state !== "found") return []

      const conn = servers.visible.find((item) => ServerConnection.key(item) === server)

      if (!conn) return []

      return [
        rowOf({ key, conn, server: ServerConnection.Key.make(server), ctx, session: looked.session, status: "ready", since: looked.session.time.updated }),
      ]
    })

    return [...held, ...found]
  })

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
    const sidebar = sidebarOf(row.server)
    const section = sidebar?.sectionOf(row.sessionID)
    const entry = row.entry

    // A session the server does not have: nothing to open or select, only the pin or the section to let go.
    if (!entry)
      return {
        key: row.key,
        title: language.t("quiet.sidebar.row.missing"),
        mark: "none",
        server: row.server,
        missing: true,
        pinned: !!sidebar?.isPinned(row.sessionID),
        section: section ? `section\n${row.server}\n${section.id}` : undefined,
      }

    const base = input.row(entry)

    return {
      ...base,
      server: row.server,
      // An agent finished while nobody looked (the notifications), or the person marked it by hand.
      unread: entry.status === "done" || entry.status === "failed" || !!sidebar?.isUnread(row.sessionID),
      pinned: !!sidebar?.isPinned(row.sessionID),
      // Pins of every server share one group, which has no heading to name theirs.
      host: sidebar?.isPinned(row.sessionID) ? hostOf(row.server) : undefined,
      section: section ? `section\n${row.server}\n${section.id}` : undefined,
      selected: selecting() ? selected().has(row.key) : undefined,
    }
  }

  const groups = createMemo<QuietNavGroup[]>(() =>
    arranged().map((group) => ({
      key: group.key,
      name: group.name,
      // A project's heading names its server already; a section's name is the person's own, and is renamed as typed.
      host: group.kind === "section" ? hostOf(group.key.split("\n")[1]!) : undefined,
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

  const byKey = createMemo(() => new Map(rows().map((row) => [row.key, row])))

  /** The session a row stands for, when the server has it. */
  const entryOf = (key: string) => byKey().get(key)?.entry

  /** A row that names a session the server does not have. */
  const missingOf = (key: string) => {
    const row = byKey().get(key)

    return row && !row.entry ? row : undefined
  }

  // ---- search ----------------------------------------------------------------------------------------------------

  const projectName = (server: string, directory: string) => {
    const list = global.serverCtx(ServerConnection.Key.make(server))?.projects.list() ?? []
    const norm = (value: string) => value.replace(/[\\/]+$/, "")
    const target = norm(directory)

    const project = list
      .filter((item) => norm(item.worktree) === target || target.startsWith(`${norm(item.worktree)}/`) || target.startsWith(`${norm(item.worktree)}\\`))
      .toSorted((a, b) => b.worktree.length - a.worktree.length)[0]

    return onHost(server, displayName(project ?? { worktree: directory }))
  }

  const search = createSidebarSearch({ servers: sidebars, project: projectName })

  // ---- opening ---------------------------------------------------------------------------------------------------

  /** Opens a session; with `messageID` the timeline lands on that message (its `#message-<id>` hash). */
  const open = (server: string, sessionID: string, messageID?: string) => {
    const entry = entryOf(`${server}\0${sessionID}`)

    entry?.ctx.projects.touch(entry.ctx.projects.forSession(entry.session)?.worktree ?? entry.session.location.directory)

    const tab = tabs.addSessionTab({ server: ServerConnection.Key.make(server), sessionId: sessionID })

    tabs.select(tab)

    // The `jump` of the state is new each time, so the same result followed again is followed, hash and all.
    if (messageID) navigate(`${tabHref(tab)}#message-${messageID}`, { replace: true, state: { jump: Date.now() } })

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

  /**
   * The worktrees the archived sessions made, offered for removal in one dialog. Asked once all of them are archived: a session
   * that is still live would count as a user of its neighbour's worktree and keep it. A selection across servers asks each
   * server in turn (a worktree is removed through the server that has it), the next dialog after the last one closes.
   */
  const offerWorktrees = async (archived: readonly InboxEntry[]) => {
    const queue: (() => void)[] = []

    // The next server's dialog opens when this one is gone, however it went (a button, Escape, a click on the backdrop).
    const next = () => queue.shift()?.()

    const chained = {
      show: (element: () => JSX.Element) => void queue.push(() => dialog.show(element, next)),
      close: () => dialog.close(),
    }

    for (const [, group] of Map.groupBy(archived, (entry) => entry.server)) {
      try {
        await offerWorktreesFor(group[0].ctx.sdk.api, group.map((entry) => entry.session), chained)
      } catch {
        // The offer is a courtesy: a lookup that fails leaves the worktrees where they are.
      }
    }

    next()
  }

  /** Archives the sessions and the sub-sessions they started; the toast counts the ones the server archived, not the ones asked for. */
  const archive = async (entries: readonly InboxEntry[]) => {
    const archived: InboxEntry[] = []

    // One after another: each archive closes the session's tabs and moves it in the local cache, and the server answers in turn.
    for (const entry of withChildren(entries)) {
      if (!(await input.inbox.archive(entry))) continue

      archived.push(entry)
      // A session that was looked up by id (older than the index) is not in the window's list, so its row is dropped here.
      lookup.archived(entry.key)
    }

    const count = archived.filter((entry) => entries.some((asked) => asked.key === entry.key)).length

    if (count > 0) showToast({ title: language.plural("quiet.sidebar.archived", count) })

    if (archived.length > 0) dispatchArchive({ type: "refresh" })

    if (archived.length > 0) await offerWorktrees(archived)
  }

  // ---- the Archive section, unarchive ----------------------------------------------------------------------------

  const firstArchive = initialArchive(loadArchiveOpen())
  const [archiveState, setArchiveState] = createSignal(firstArchive.state)
  let archiveAbort: AbortController | undefined

  // The machine leaves the load first, so the abort's failure that follows finds nothing to answer.
  onCleanup(() => {
    dispatchArchive({ type: "closed" })
    archiveAbort?.abort()
  })

  const dispatchArchive = (event: ArchiveEvent) =>
    untrack(() => {
      const step = transitionArchive(archiveState(), event)

      if (step.state !== archiveState()) setArchiveState(step.state)

      step.effects.forEach(runArchive)
    })

  function runArchive(effect: ArchiveEffect) {
    if (effect.type === "cancel") return archiveAbort?.abort()

    if (effect.type === "unarchive") return void unarchive(effect.key)

    loadArchive(effect.attempt)
  }

  // Every server's newest archived root sessions, newest archived first. A server that fails leaves the others' rows; only
  // when none answered does the section say it could not load.
  function loadArchive(attempt: number) {
    archiveAbort?.abort()

    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(ARCHIVE_TIMEOUT_MS)])

    const list = untrack(sidebars).flatMap(({ server }) => {
      const ctx = global.serverCtx(ServerConnection.Key.make(server))

      return ctx ? [{ server, ctx }] : []
    })

    archiveAbort = controller

    void Promise.allSettled(
      list.map(({ server, ctx }) =>
        ctx.sdk.api.session
          .list({ parentID: null, archived: true, limit: ARCHIVE_LIMIT }, { signal })
          .then((response) =>
            response.data.map(
              (session): ArchiveRow => ({
                key: `${server}\0${session.id}`,
                title: session.title || language.t("command.session.new"),
                project: projectName(server, session.location.directory),
                archived: session.time.archived ?? session.time.updated,
              }),
            ),
          ),
      ),
    ).then((results) => {
      const answered = results.flatMap((result) => (result.status === "fulfilled" ? [result.value] : []))

      if (list.length > 0 && answered.length === 0) return dispatchArchive({ type: "failed", attempt })

      dispatchArchive({
        type: "loaded",
        attempt,
        rows: answered
          .flat()
          .toSorted((a, b) => b.archived - a.archived)
          .slice(0, ARCHIVE_LIMIT),
      })
    })
  }

  firstArchive.effects.forEach(runArchive)

  // A server that joins or reconnects has archived sessions of its own: an open section asks again.
  const serverKeys = createMemo(() => sidebars().map((item) => item.server).join("\n"))

  createEffect(on(serverKeys, () => dispatchArchive({ type: "refresh" }), { defer: true }))

  // A session archived or unarchived elsewhere (the palette, the inbox, another window) changes what the section lists. Each
  // server is followed through its current context, so a server that joins or reconnects is followed again.
  createEffect(() => {
    for (const { server } of sidebars()) {
      const ctx = global.serverCtx(server)

      if (!ctx) continue

      onCleanup(ctx.data.on("session.archived", () => dispatchArchive({ type: "refresh" })))
      onCleanup(
        ctx.data.on("session.unarchived", (event) => {
          dispatchArchive({ type: "removed", key: `${server}\0${event.data.sessionID}` })
          dispatchArchive({ type: "refresh" })
        }),
      )
    }
  })

  const archiveSection = createMemo(() => archiveView(archiveState()))

  /**
   * Brings an archived session back; the machine claimed the key, so a second click asks nothing. Its project's list and the
   * search read it again; a pin or a section older than the index asks for it again. A session outside the window's caches is
   * loaded by the inbox on the `session.unarchived` event. A failure says why, and nothing moves.
   */
  const unarchive = async (key: string) => {
    const server = split(key).server
    const conn = servers.visible.find((item) => ServerConnection.key(item) === server)
    const ctx = global.serverCtx(ServerConnection.Key.make(server))

    if (!conn || !ctx) {
      showToast({ title: language.t("common.requestFailed") })

      return dispatchArchive({ type: "unarchiveFailed", key })
    }

    const done = await ctx.sdk.api.session.update({ sessionID: split(key).sessionID, archived: false }).then(
      () => true,
      (cause: unknown) => {
        showToast({ title: formatServerError(cause, language.t, language.t("common.requestFailed")) })

        return false
      },
    )

    if (!done) return dispatchArchive({ type: "unarchiveFailed", key })

    showToast({ title: language.t("quiet.sidebar.unarchived") })

    for (const queryKey of SESSION_LISTS) void queryClient.invalidateQueries({ queryKey: [queryKey, conn], exact: true })

    lookup.unarchived(key)
    search.unarchived(key)
    dispatchArchive({ type: "unarchived", key })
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

  /** A write the server refused or never got: the sidebar shows what the server holds again, and says so. */
  const failed = () => showToast({ title: language.t("quiet.sidebar.failed") })

  const move = (entries: readonly InboxEntry[], key: string | undefined) => {
    const target = parseSection(key)

    for (const [server, ids] of perServer(entries)) {
      if (target && target.server !== server) continue

      void sidebarOf(server)?.move(ids, target?.id ?? null).catch(failed)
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
      const target = split(row.key)

      open(target.server, target.sessionID, row.messageID)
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

      if (entry) return pin([entry], pinned)

      const gone = missingOf(key)

      if (gone) void sidebarOf(gone.server)?.pin([gone.sessionID], pinned)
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

      if (entry) return move([entry], section)

      const gone = missingOf(key)

      if (gone) void sidebarOf(gone.server)?.move([gone.sessionID], null).catch(failed)
    },
    archive: (key) => {
      const entry = entryOf(key)

      if (entry) void archive([entry])
    },
    unarchive: (key) => dispatchArchive({ type: "unarchive", key }),
    toggleArchive: () => {
      const open = !archiveSection().open

      saveArchiveOpen(open)
      dispatchArchive({ type: open ? "opened" : "closed" })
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

      if (target) void sidebarOf(target.server)?.removeSection(target.id).catch(failed)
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

  // A hit whose unarchive is on its way says so, and its action asks nothing more.
  const searchView = createMemo(() => {
    const state = search.state()
    const busy = archiveState()

    if (!state.results.some((row) => row.archived && unarchiving(busy, row.key))) return state

    return { ...state, results: state.results.map((row) => (row.archived && unarchiving(busy, row.key) ? { ...row, busy: true } : row)) }
  })

  /** The `groups` navigation: sections, pins, search and select mode on top of the project groups. */
  const nav = createMemo<QuietAppNav>(() => ({
    type: "groups",
    groups: groups(),
    search: searchView(),
    sections: sections(),
    selecting: selection(),
    archive: archiveSection(),
  }))

  return { nav, actions, open }
}
