import { useNavigate } from "@solidjs/router"
import { Option, Schema } from "effect"
import { createMemo, createSignal } from "solid-js"
import { SubsessionLink } from "@molly/plugin-team/sessions/link"
import { uuid } from "@opencode/util/uuid"
import { displayName } from "@opencode/ui/project-avatar"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { usePlatform } from "@/runtime/platform/platform"
import { useLanguage } from "@/runtime/i18n/language"
import { useLayout } from "@/shell/state/layout"
import { useTabs } from "@/shell/tabs/tabs"
import { createSessionInbox, inboxBusy, type InboxEntry } from "@/shell/titlebar/inbox-model"
import { sessionPlace } from "@/new-session/workspace/plan"
import type { QuietChildRow, QuietNavActions, QuietSessionRow } from "../shell/model"
import { markTone, wording } from "../git/view"
import { sidebarProgress } from "./plan"
import { nest, statusOf } from "./subsessions"
import { listed } from "./listed"
import { createSidebarController } from "../sidebar/controller"
import { draftTarget, markFallbackDraft, readLastPlace, readStartFrom, startPlace, type DraftTarget, type LastPlace } from "../location/last-place"
import { parseProjectKey } from "./project-key"
import { showToast } from "@/shell/notifications/toast"

const waiting = (entry: InboxEntry) => entry.status === "approval" || entry.status === "input"

const title = (entry: InboxEntry) => entry.session.title?.trim() || "Untitled"

const COLLAPSED_KEY = "quiet.subsessions.collapsed"

// The parents whose sub-sessions are folded, kept across reloads. Storage can be missing or throw (private windows,
// blocked site data), and then the choice only lasts until the window closes.
const decodeCollapsed = Schema.decodeUnknownOption(Schema.Array(Schema.String))

const loadCollapsed = () => {
  try {
    return new Set(Option.getOrElse(decodeCollapsed(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]")), () => []))
  } catch {
    return new Set<string>()
  }
}

const saveCollapsed = (keys: ReadonlySet<string>) => {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...keys]))
  } catch {
    // Not kept; the fold still works for this window.
  }
}

/**
 * Opens a draft in the given project (`server\nworktree`), the last one used, or the first there is. `target` is the
 * reactive part, so a caller can wait for the projects to load; calling the function returns whether it opened one.
 */
export function createNewDraft() {
  const global = useGlobal()
  const servers = useServers()
  const tabs = useTabs()
  const layout = useLayout()
  const platform = usePlatform()

  // The Default Project's folder, asked of the desktop app when a draft's place is chosen: it may have been removed since.
  const [defaultDirectory, setDefaultDirectory] = createSignal<string>()

  const askDefault = () =>
    void platform.defaultProjectDirectory?.().then(setDefaultDirectory, () => setDefaultDirectory(undefined))

  askDefault()

  // The Default Project lives on this machine's own server.
  const defaultProject = (): LastPlace | undefined => {
    const directory = defaultDirectory()
    const local = servers.visible.find((item) => global.serverCtx(ServerConnection.key(item))?.isLocal)

    return directory && local ? { server: ServerConnection.key(local), directory } : undefined
  }

  // The draft opens in the last place a draft was in (its worktree too) while that is still there, or in the Default
  // Project when Settings → Projects says so; a project asked for by key wins, and keeps the last place's worktree only
  // when it is the same folder. `patient` waits for the last place's server while it loads its projects (see `draftTarget`).
  const target = (projectKey?: string, options: { patient?: boolean } = {}): DraftTarget => {
    const listed = servers.visible.map((item) => {
      const ctx = global.serverCtx(ServerConnection.key(item))

      return {
        key: ServerConnection.key(item),
        loaded: !!ctx?.sync.project.ready(),
        knows: (directory: string) => !!ctx?.projects.forDirectory(directory),
      }
    })

    const from = readStartFrom()

    if (from === "default") askDefault()

    return draftTarget({
      last: startPlace({
        from,
        last: readLastPlace(),
        defaultProject: defaultProject(),
        known: (server, directory) => listed.some((item) => item.key === server && item.loaded && item.knows(directory)),
      }),
      asked: project(projectKey),
      byKey: projectKey !== undefined,
      servers: listed,
      patient: options.patient ?? false,
    })
  }

  const project = (projectKey?: string) => {
    const selection = layout.home.selection()

    const conn =
      servers.visible.find((item) => ServerConnection.key(item) === (projectKey?.split("\n")[0] ?? selection.server)) ??
      servers.visible[0]

    const projects = conn ? global.serverCtx(ServerConnection.key(conn))?.projects : undefined
    const directory = projectKey?.split("\n")[1] ?? selection.directory

    const project =
      projects?.list().find((item) => item.worktree === directory) ?? projects?.last() ?? projects?.list()[0]

    if (!conn || !project) return undefined

    return { server: ServerConnection.key(conn), directory: project.worktree }
  }

  // `reuse` goes back to a draft already open in that project instead of adding another: the redirect from `/` runs on
  // every visit to it, and Back must not pile up empty drafts.
  const open = (found: LastPlace, reuse = false, fallback = false) => {
    const existing = reuse
      ? tabs.visible.find(
          (tab) => tab.type === "draft" && tab.server === found.server && tab.directory === found.directory,
        )
      : undefined

    if (existing) return tabs.select(existing)

    const draftID = uuid()

    if (fallback) markFallbackDraft(draftID, found)

    // SAFETY: a last place is written from a draft tab, whose `server` is a server key.
    const draft: Parameters<typeof tabs.newDraft>[0] = { server: found.server as ServerConnection.Key, directory: found.directory, draftID }

    if (found.worktree) draft.worktree = found.worktree
    void tabs.newDraft(draft, "")
  }

  return Object.assign(
    (projectKey?: string) => {
      const found = target(projectKey)

      if (!found || found === "wait") return false
      open(found.place, false, found.fallback)

      return true
    },
    { target, open },
  )
}

/**
 * The navigation of the Quiet shell on real data: the projects with their session counts, the newest sessions, and the
 * sessions grouped by project with a mark on the open one and on those that wait for an answer. Built from the same
 * inbox the rest of the app lists sessions from.
 */
export function createQuietNav() {
  const inbox = createSessionInbox()
  const global = useGlobal()
  const servers = useServers()
  const layout = useLayout()

  const platform = usePlatform()
  const language = useLanguage()

  /** The pull request a session is tied to, as its sidebar mark: the number, its state, and the tone of the worst thing about it. */
  const prMark = (entry: InboxEntry) => {
    const pr = entry.ctx.git.pr(entry.session.id)

    if (!pr) return undefined
    // SAFETY: `pr.state` is one of draft, open, merged, closed or unknown, and each has a `quiet.git.state.*` key.
    const state = language.t(wording(`quiet.git.state.${pr.state}`, pr.host) as Parameters<typeof language.t>[0])

    return {
      number: pr.number,
      mark: pr.mark,
      state: pr.state,
      tone: markTone(pr),
      // SAFETY: `wording` returns the `quiet.git.sidebar` key or its forge variant.
      label: language.t(wording("quiet.git.sidebar", pr.host) as Parameters<typeof language.t>[0], { mark: pr.mark, state }),
      url: pr.url,
    }
  }

  // Every entry is a root session; the sub-sessions are the ones whose marker names a parent. Home lists none of them
  // (they show under their parent), and a group nests those whose parent it holds. Archived sessions are not listed.
  const entries = createMemo(() => listed(inbox.entries()))

  const nested = createMemo(() => nest(entries()))

  const topLevel = createMemo(() => nested().roots)

  const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(loadCollapsed())

  const toggleChildren = (key: string) => {
    const next = new Set(collapsed())

    if (!next.delete(key)) next.add(key)
    setCollapsed(next)
    saveCollapsed(next)
  }

  const currentKey = createMemo(() => {
    const route = layout.route()

    return route.type === "session" ? `${route.server}\n${route.sessionId}` : undefined
  })

  const isCurrent = (entry: InboxEntry) => currentKey() === `${entry.server}\n${entry.session.id}`

  /** The worktree a session runs in, by its folder; none in the project's own checkout. A sub-session has its own. */
  const placeOf = (entry: InboxEntry) =>
    sessionPlace({
      directory: entry.session.location.directory,
      root: global.serverCtx(entry.server)?.projects.forSession(entry.session)?.worktree,
    })

  const projects = createMemo(() =>
    servers.visible.flatMap((conn) => {
      const server = ServerConnection.key(conn)
      const list = global.serverCtx(server)?.projects.list() ?? []

      return list.map((project) => ({
        key: `${server}\n${project.worktree}`,
        name: displayName(project),
        count: entries().filter((entry) => entry.server === server && entry.session.projectID === project.id).length,
      }))
    }),
  )

  /** A session's row: its title and dot, the marks at its end, and the sub-sessions it started nested under it. */
  const sessionRow = (entry: InboxEntry): QuietSessionRow => {
    const children = nested().childrenOf(entry.session.id)
    const folded = children.length > 0 && collapsed().has(entry.key)

    const rows = children.map((child): QuietChildRow => {
      const row: QuietChildRow = { key: child.key, title: title(child), status: statusOf(child.status) }
      const pr = SubsessionLink.read(child.session)?.pr
      const childPlace = placeOf(child)

      if (childPlace) row.place = childPlace

      const childProgress = sidebarProgress(child.session, inboxBusy(child.status))

      if (childProgress) row.progress = childProgress

      if (isCurrent(child)) row.active = true

      const tied = prMark(child)

      // The state the server reads (`gh`) wins over the number a sub-session printed.
      if (tied) row.pr = { number: tied.number, mark: tied.mark, url: tied.url, state: tied.state, tone: tied.tone, label: tied.label }
      else if (pr) row.pr = { number: pr.number, url: pr.url }

      return row
    })

    // A folded parent speaks for its children: a waiting one shows on the parent's own dot.
    const asking = waiting(entry) || (folded && children.some(waiting))

    const row: QuietSessionRow = {
      key: entry.key,
      title: title(entry),
      mark: markOf(entry, asking),
    }

    const place = placeOf(entry)

    if (place) row.place = place

    const progress = sidebarProgress(entry.session, inboxBusy(entry.status))

    if (progress) row.progress = progress

    const mark = prMark(entry)

    if (mark) row.pr = { number: mark.number, mark: mark.mark, state: mark.state, tone: mark.tone, label: mark.label }

    if (rows.length > 0) {
      row.children = rows
      row.collapsed = folded
    }

    return row
  }

  /** What the dot says, the first that is true; see `QuietMark`. */
  const markOf = (entry: InboxEntry, asking: boolean): QuietSessionRow["mark"] =>
    asking
      ? "waiting"
      : entry.status === "failed"
        ? "failed"
        : entry.status === "working"
          ? "working"
          : isCurrent(entry)
            ? "active"
            : entry.status === "done"
              ? "done"
              : "none"

  const sidebar = createSidebarController({
    inbox,
    roots: topLevel,
    childrenOf: (id) => nested().childrenOf(id),
    row: sessionRow,
    // The session on screen and any that waits always show, past a group's limit, so nothing that needs the person hides.
    always: (entry) => isCurrent(entry) || waiting(entry) || nested().childrenOf(entry.session.id).some(waiting),
    currentServer: () => {
      const route = layout.route()

      return route.type === "session" ? route.server : undefined
    },
  })

  const groups = sidebar.nav

  const newDraft = createNewDraft()
  const navigate = useNavigate()

  // A row's key is `server NUL session id`. A session the sidebar looked up by id is not among the window's entries, so the
  // key itself says what to open.
  const openSession = (key: string) => {
    const at = key.indexOf("\0")

    if (at < 0) return

    sidebar.open(key.slice(0, at), key.slice(at + 1))
  }

  const actions = (settings: (key: string) => void): QuietNavActions => ({
    newSession: () => void newDraft(),
    openSession,
    // A project group is named by its server and project id; the draft goes to the folder of the group's newest session, as the
    // row shows it (folders without git share the id `global`, so the id alone does not name a folder). A project the window
    // does not know (its server is gone) says so rather than opening a draft somewhere else.
    openProject: (key) => {
      const named = parseProjectKey(key)
      const conn = named && servers.visible.find((item) => ServerConnection.key(item) === named.server)
      const server = conn && ServerConnection.key(conn)
      const ctx = server ? global.serverCtx(server) : undefined
      const entry = named && entries().find((item) => item.server === server && item.session.projectID === named.projectID)

      const folder = entry
        ? (ctx?.projects.forSession(entry.session)?.worktree ?? entry.session.location.directory)
        : named && ctx?.projects.list().find((item) => item.id === named.projectID)?.worktree

      if (!server || !folder) return void showToast({ title: language.t("quiet.sidebar.project.missing") })

      void newDraft(`${server}\n${folder}`)
    },
    place: (key) => {
      if (key === "memory") navigate("/memory")

      if (key === "automations") navigate("/automations")

      if (key === "inbox") navigate("/inbox")
    },
    settings,
    toggleChildren,
    openExternal: (url) => platform.openExternal(url),
    sidebar: sidebar.actions,
  })

  return { projects, groups, actions, newDraft, inbox }
}
