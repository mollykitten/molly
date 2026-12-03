import { useNavigate } from "@solidjs/router"
import { createMemo } from "solid-js"
import { uuid } from "@opencode/util/uuid"
import { displayName } from "@opencode/ui/project-avatar"
import { useGlobal } from "@/runtime/server/runtime"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useLayout } from "@/shell/state/layout"
import { useTabs } from "@/shell/tabs/tabs"
import { createSessionInbox, type InboxEntry } from "@/shell/titlebar/inbox-model"
import type { QuietMark, QuietNav, QuietNavActions } from "../shell/model"

const RECENT = 5

const GROUP_SESSIONS = 8

const waiting = (entry: InboxEntry) => entry.status === "approval" || entry.status === "input"

const title = (entry: InboxEntry) => entry.session.title?.trim() || "Untitled"

/**
 * Opens a draft in the given project (`server\nworktree`), the last one used, or the first there is. `target` is the
 * reactive part, so a caller can wait for the projects to load; calling the function returns whether it opened one.
 */
export function createNewDraft() {
  const global = useGlobal()
  const servers = useServers()
  const tabs = useTabs()
  const layout = useLayout()

  const target = (projectKey?: string) => {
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
  const open = (found: { server: ServerConnection.Key; directory: string }, reuse = false) => {
    const existing = reuse
      ? tabs.visible.find((tab) => tab.type === "draft" && tab.server === found.server && tab.directory === found.directory)
      : undefined

    if (existing) return tabs.select(existing)

    void tabs.newDraft({ ...found, draftID: uuid() }, "")
  }

  return Object.assign(
    (projectKey?: string) => {
      const found = target(projectKey)

      if (found) open(found)

      return !!found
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
  const tabs = useTabs()
  const layout = useLayout()

  const entries = () => inbox.entries()

  const currentKey = createMemo(() => {
    const route = layout.route()

    return route.type === "session" ? `${route.server}\n${route.sessionId}` : undefined
  })

  const isCurrent = (entry: InboxEntry) => currentKey() === `${entry.server}\n${entry.session.id}`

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

  const home = createMemo<QuietNav>(() => ({
    type: "home",
    projects: projects(),
    recent: entries()
      .slice(0, RECENT)
      .map((entry) => ({ key: entry.key, title: title(entry) })),
  }))

  const groups = createMemo<QuietNav>(() => {
    const byProject = new Map<string, { key: string; name: string; sessions: InboxEntry[] }>()

    for (const entry of entries()) {
      const key = `${entry.server}\n${entry.session.projectID}`

      const group = byProject.get(key) ?? {
        key,
        name: displayName(global.serverCtx(entry.server)?.projects.forSession(entry.session) ?? { worktree: entry.session.location.directory }),
        sessions: [],
      }

      group.sessions.push(entry)
      byProject.set(key, group)
    }

    return {
      type: "groups",
      groups: [...byProject.values()].map((group) => ({
        key: group.key,
        name: group.name,
        sessions: group.sessions.slice(0, GROUP_SESSIONS).map((entry) => ({
          key: entry.key,
          title: title(entry),
          mark: (isCurrent(entry) ? "active" : waiting(entry) ? "waiting" : "none") satisfies QuietMark,
        })),
      })),
    }
  })

  const newDraft = createNewDraft()
  const navigate = useNavigate()

  const openSession = (key: string) => {
    const entry = entries().find((item) => item.key === key)

    if (!entry) return
    entry.ctx.projects.touch(entry.ctx.projects.forSession(entry.session)?.worktree ?? entry.session.location.directory)
    tabs.select(tabs.addSessionTab({ server: entry.server, sessionId: entry.session.id }))
  }

  const actions = (settings: (key: string) => void): QuietNavActions => ({
    newSession: () => void newDraft(),
    openSession,
    openProject: (key) => void newDraft(key),
    rail: (key) => {
      if (key === "new") void newDraft()

      if (key === "memory") navigate("/memory")

      if (key === "automations") navigate("/automations")

      // Inbox opens the newest session that waits for an answer; with none waiting it does nothing.
      if (key === "inbox") {
        const waitingEntry = entries().find(waiting)

        if (waitingEntry) openSession(waitingEntry.key)
      }

      // Sessions leaves the Memory and automations screens for the newest session, or a new one. On the session screens it stays as it was.
      if (key === "sessions" && (layout.route().type === "memory" || layout.route().type === "automations")) {
        const latest = entries()[0]

        if (latest) openSession(latest.key)
        else void newDraft()
      }
    },
    settings,
  })

  return { home, groups, actions, newDraft, inbox }
}
