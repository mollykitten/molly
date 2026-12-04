import { createEffect, createMemo, createSignal, onCleanup, untrack } from "solid-js"
import { Schema } from "effect"
import { isSessionNotFoundError, type SessionInfo } from "@opencode/client/promise"
import type { ServerSDK } from "@/runtime/server/client"
import type { Data } from "@opencode/client/solid"
import { usePlatform } from "@/runtime/platform/platform"
import { useLanguage } from "@/runtime/i18n/language"
import { projectSettingsKey, useSettings } from "@/settings/model"
import { Persist, persisted, removePersisted } from "@/runtime/persistence/storage"
import { Persistence } from "@/runtime/persistence/schema"
import { playSoundById } from "@/shell/notifications/sound"
import type { createNotificationCoordinator } from "@/shell/notifications/coordinator"
import { ServerConnection } from "@/runtime/server/registry"
import { sessionIDHasOpenTab, useTabs } from "@/shell/tabs/tabs"
import { notificationContent, shouldNotify, type NotificationKind } from "@/shell/notifications/policy"
import { useServer } from "@/runtime/server/current"
import {
  INITIAL_LEGACY_MIGRATION_STATE,
  INITIAL_VIEW_REPORT_STATE,
  isSessionUnread,
  selectLegacyHiddenReports,
  selectSessionUnread,
  transitionLegacyMigration,
  transitionViewReport,
  type LegacyMigrationEvent,
  type LegacyViewReport,
  type ViewReportEvent,
  type ViewReportState,
} from "@/shell/notifications/machine"

type NotificationTabs = Pick<ReturnType<typeof useTabs>, "addSessionTab" | "rememberSessionRoute" | "select">

// What a request asks of the person, for the notification's title. A sandbox escape, a routing escalation and a spend cap
// are permission requests too (see `approvalRequest`), so they arrive as `permission.asked` and ask for approval.
const requestKinds = {
  permission: "approval",
  question: "question",
  "mcp-elicitation": "question",
  "websearch.provider": "approval",
} as const satisfies Record<string, NotificationKind>

export function openNotificationSession(tabs: NotificationTabs, server: ServerConnection.Key, sessionID: string) {
  const tab = tabs.addSessionTab({ server, sessionId: sessionID })

  if (tab.type !== "session") return
  tabs.rememberSessionRoute(tab, sessionID)
  tabs.select(tab)
}

// Only direct children: a grandchild reports to its own parent, so waiting on it could mean no sound at all. Running
// shells don't count, or a session with a dev server running would never play one.
function hasRunningChild(data: Data, sessionID: string) {
  return data.session
    .family(sessionID)
    .some(
      (child) =>
        child !== sessionID &&
        data.session.get(child)?.parentID === sessionID &&
        data.session.status(child) === "running",
    )
}

// The list Desktop kept before unread state moved to the server. Until its viewed state reaches the server, unread
// state still honours it, so sessions read here don't light up while the server catches up.
const LegacyNotificationStore = Persistence.struct({
  list: Schema.optional(
    Persistence.array(Persistence.struct({ session: Schema.optional(Schema.String), viewed: Schema.Boolean })),
  ),
  // When this client first found the list. Sessions that went idle later are new, whatever the list says.
  started: Schema.optional(Schema.Finite),
})

const LEGACY_MIGRATION_PAGE = 200

const LEGACY_MIGRATION_CONCURRENCY = 4

// Manual unread is client-local: the server's viewed watermark can only move forwards.
const ManualUnreadStore = Persistence.struct({ sessions: Persistence.array(Schema.String) })

export function createServerNotificationState(input: {
  sdk: ServerSDK
  data: Data
  key: ServerConnection.Key
  coordinator: ReturnType<typeof createNotificationCoordinator>
  muted: (sessionID: string) => boolean
  /** The server is hidden, so it plays no sounds and shows no notifications. */
  hidden?: () => boolean
  /** The session this window shows, if any. A notification about it stays silent while the window has focus. */
  current?: () => string | undefined
  preferencesLoaded?: Promise<unknown>
}) {
  const platform = usePlatform()
  const settings = useSettings()
  const language = useLanguage()
  const tabs = useTabs()
  const serverHidden = () => input.hidden?.() ?? false
  const disposed = { value: false }
  const connected = createMemo(() => input.sdk.connection.status() === "connected")

  // Per root session, so a failed report retries on its own whether or not a reactive caller is still viewing it.
  const reports = new Map<string, ViewReportState>()
  const reportTimers = new Map<string, ReturnType<typeof setTimeout>>()

  const dispatchView = (root: string, event: ViewReportEvent) => {
    const result = transitionViewReport(reports.get(root) ?? INITIAL_VIEW_REPORT_STATE, event)

    reports.set(root, result.state)
    result.effects.forEach((effect) => {
      if (effect.type === "forget") {
        input.data.session.forget(root)

        return
      }

      clearTimeout(reportTimers.get(root))
      reportTimers.delete(root)

      if (effect.type === "send.cancel") return

      if (effect.delayMs === 0) {
        sendView(root, effect)

        return
      }

      reportTimers.set(
        root,
        setTimeout(() => {
          reportTimers.delete(root)
          sendView(root, effect)
        }, effect.delayMs),
      )
    })
  }

  const sendView = (root: string, effect: { idle: number; attempt: number }) =>
    void input.sdk.api.session.view({ sessionID: root, idle: effect.idle }).then(
      () => dispatchView(root, { type: "report.succeeded", attempt: effect.attempt }),
      (error) =>
        dispatchView(root, { type: "report.failed", attempt: effect.attempt, notFound: isSessionNotFoundError(error) }),
    )

  const legacyTarget = Persist.serverGlobal(input.sdk.scope, "notification")
  const [legacy, setLegacy, , legacyReady] = persisted(legacyTarget, LegacyNotificationStore, {}, platform)

  const [manual, setManual, , manualReady] = persisted(
    Persist.serverGlobal(input.sdk.scope, "notification.manual-unread"),
    ManualUnreadStore,
    { sessions: [] },
    platform,
  )

  const manuallyUnread = createMemo(() => new Set(manual.sessions))
  const [legacyState, setLegacyState] = createSignal(INITIAL_LEGACY_MIGRATION_STATE)
  const discovered = Date.now()
  let legacyRun: AbortController | undefined

  const dispatchLegacy = (event: LegacyMigrationEvent) => {
    const previous = untrack(legacyState)
    const result = transitionLegacyMigration(previous, event)

    if (result.state !== previous) setLegacyState(result.state)
    result.effects.forEach((effect) => {
      if (effect.type === "persist.started") {
        setLegacy("started", effect.started)

        return
      }

      if (effect.type === "persist.remove") {
        removePersisted(legacyTarget, platform)

        return
      }

      legacyRun?.abort()
      legacyRun = undefined

      if (effect.type === "run.cancel") return

      const controller = new AbortController()

      const timer = setTimeout(
        () =>
          void migrateLegacy(controller.signal).then(
            () => dispatchLegacy({ type: "run.succeeded", attempt: effect.attempt }),
            () => dispatchLegacy({ type: "run.failed", attempt: effect.attempt }),
          ),
        effect.delayMs,
      )

      controller.signal.addEventListener("abort", () => clearTimeout(timer))
      legacyRun = controller
    })
  }

  // Carry the old list's viewed state to the server in the background: page through every root session and report
  // the ones the server has unread but this client shows read. Then delete the list. Reports already made are
  // skipped on a retry because the server then has them read.
  const migrateLegacy = async (signal: AbortSignal) => {
    let cursor: string | undefined

    for (;;) {
      const page = await input.sdk.api.session.list({
        limit: LEGACY_MIGRATION_PAGE,
        order: "desc",
        parentID: null,
        cursor,
      })

      const hidden = selectLegacyHiddenReports(untrack(legacyState), page.data)
      const settled: PromiseSettledResult<LegacyViewReport>[] = []

      for (let index = 0; index < hidden.length; index += LEGACY_MIGRATION_CONCURRENCY) {
        if (signal.aborted || settled.some((result) => result.status === "rejected")) break

        settled.push(
          ...(await Promise.allSettled(
            hidden
              .slice(index, index + LEGACY_MIGRATION_CONCURRENCY)
              .map((report) => input.sdk.api.session.view(report).then(() => report)),
          )),
        )
      }

      dispatchLegacy({
        type: "sessions.reported",
        reports: settled.flatMap((result) => (result.status === "fulfilled" ? [result.value] : [])),
      })

      const failure = settled.find((result): result is PromiseRejectedResult => result.status === "rejected")

      if (failure) throw failure.reason

      if (signal.aborted || page.data.length === 0 || !page.cursor.next) return
      cursor = page.cursor.next
    }
  }

  const hydrateLegacy = () =>
    untrack(() =>
      dispatchLegacy({
        type: "hydrated",
        list: legacy.list,
        started: legacy.started,
        now: discovered,
        connected: connected(),
      }),
    )

  // localStorage reads the old list at once; hydrate now so unread state is right before the first effect runs.
  if (untrack(legacyReady)) hydrateLegacy()

  createEffect(() => {
    if (legacyReady()) hydrateLegacy()
  })

  createEffect(() => {
    const online = connected()

    dispatchLegacy({ type: "connection.changed", connected: online })

    if (online) reports.forEach((_, root) => dispatchView(root, { type: "connected" }))
  })

  const unread = (session?: Pick<SessionInfo, "id" | "time">) =>
    (!!session && manuallyUnread().has(session.id)) || selectSessionUnread(legacyState(), session)

  const updateManual = (sessionID: string, unread: boolean) => {
    const apply = () => {
      if (disposed.value || manuallyUnread().has(sessionID) === unread) return
      setManual("sessions", (sessions) =>
        unread ? [...sessions, sessionID] : sessions.filter((id) => id !== sessionID),
      )
    }

    if (manualReady()) return apply()
    void manualReady.promise?.then(apply, apply)
  }

  const roots = (directory: string) =>
    input.data.session
      .list()
      .filter(
        (session) =>
          !session.parentID && session.time.archived === undefined && session.location.directory === directory,
      )

  const view = (sessionID: string) => {
    const root = input.data.session.root(sessionID)
    const session = input.data.session.get(root)
    const idle = session?.time.idle
    platform.dismissNotification?.(sessionTag(root))

    if (idle === undefined || !isSessionUnread(session)) return
    dispatchView(root, { type: "view", idle })
  }

  // The system notification each run and request posts, so a repeat replaces it and an answer takes it back.
  const sessionTag = (sessionID: string) => `${input.key}\0session:${sessionID}`

  const requestTag = (requestID: string) => `${input.key}\0request:${requestID}`

  // Requests whose notification may still be shown, with what tells whether they still wait.
  const [shown, setShown] = createSignal<ReadonlyArray<{ readonly id: string; readonly pending: () => boolean }>>([])

  createEffect(() => {
    const answered = shown().filter((request) => !request.pending())

    if (answered.length === 0) return
    answered.forEach((request) => platform.dismissNotification?.(requestTag(request.id)))
    setShown((list) => list.filter((request) => !answered.includes(request)))
  })

  const opened = (sessionID: string) => updateManual(input.data.session.root(sessionID), false)

  const read = (sessionID: string) => {
    opened(sessionID)
    view(sessionID)
  }

  // Loading the session keeps a background completion visible in the server-derived unread state.
  const lookup = async (sessionID: string) => {
    if (input.preferencesLoaded) await input.preferencesLoaded
    const session = input.data.session.get(sessionID)

    if (session) return session

    return input.data.session
      .sync(sessionID)
      .then(() => input.data.session.get(sessionID))
      .catch(() => undefined)
  }

  // A window with focus and the session on screen: the person is already reading it.
  const focusedOn = (sessionID: string) => {
    const shown = input.current?.()

    return {
      windowFocused: typeof document !== "undefined" && document.hasFocus() && !document.hidden,
      sessionVisible: !!shown && input.data.session.root(shown) === input.data.session.root(sessionID),
    }
  }

  const decide = (sessionID: string, enabled: boolean) => {
    const view = focusedOn(sessionID)

    return {
      show: shouldNotify({ enabled, muted: input.muted(sessionID), hidden: serverHidden(), ...view }),
      // A focused window that shows another session still alerts: it skips the "someone is looking" checks.
      ignoreFocus: view.windowFocused,
    }
  }

  // The session's name, not a child's: a subagent's own title says what it was asked, which is nobody's business here.
  const nameOf = (sessionID: string) => input.data.session.get(input.data.session.root(sessionID))?.title

  const alert = (
    kind: NotificationKind,
    sessionID: string,
    key: string,
    options: { tag: string; target: string; sound: { enabled: boolean; id: () => string }; enabled: boolean },
    still: () => boolean = () => true,
    onShow?: () => void,
  ) => {
    const sound = decide(sessionID, options.sound.enabled)

    if (sound.show) {
      void input.coordinator.sound(key, () => {
        if (still()) return playSoundById(options.sound.id())
      })
    }

    const notice = decide(sessionID, options.enabled)

    if (!notice.show) return

    void input.coordinator.system(
      key,
      () => {
        if (!still()) return
        onShow?.()
        const content = notificationContent(kind, nameOf(sessionID), language.t, settings.notifications.showNames() !== false)

        return platform.notify(
          content.title,
          content.description,
          () => openNotificationSession(tabs, input.key, options.target),
          { tag: options.tag, whenFocused: notice.ignoreFocus },
        )
      },
      { ignoreFocus: notice.ignoreFocus },
    )
  }

  const handleSessionIdle = (sessionID: string, eventID: string) => {
    if (serverHidden()) return

    // A running subagent's report wakes the session again, so it isn't done yet.
    if (hasRunningChild(input.data, sessionID)) return

    void lookup(sessionID).then((session) => {
      if (disposed.value || serverHidden() || input.muted(sessionID)) return

      if (!session) return

      if (session.parentID) return

      alert("finished", sessionID, `${input.key}\0${eventID}`, {
        tag: sessionTag(sessionID),
        target: sessionID,
        sound: { enabled: settings.sounds.agentEnabled(), id: settings.sounds.agent },
        enabled: settings.notifications.agent(),
      })
    })
  }

  const handleSessionError = (sessionID: string, eventID: string) => {
    if (serverHidden()) return

    void lookup(sessionID).then((session) => {
      if (disposed.value || serverHidden() || input.muted(sessionID)) return

      if (session?.parentID) return

      alert("failed", sessionID, `${input.key}\0${eventID}`, {
        tag: sessionTag(sessionID),
        target: sessionID,
        sound: { enabled: settings.sounds.errorsEnabled(), id: settings.sounds.errors },
        enabled: settings.notifications.errors(),
      })
    })
  }

  const handleRequest = async (kind: keyof typeof requestKinds, sessionID: string, requestID: string) => {
    if (serverHidden()) return

    const session = await lookup(sessionID)

    if (!session || disposed.value || serverHidden()) return

    // A request from a child session opens its tab when it has one, and the root's otherwise.
    const target = sessionIDHasOpenTab(tabs.store, input.key, sessionID)
      ? sessionID
      : input.data.session.root(sessionID)

    const category = kind === "question" || kind === "mcp-elicitation" ? "questions" : "permissions"

    const pending = () => {
      if (disposed.value || input.muted(sessionID) || input.muted(input.data.session.root(sessionID))) return false

      if (kind !== "permission") return input.data.session.form.list(sessionID)?.some((form) => form.id === requestID)

      if (settings.permissions.autoApproves(projectSettingsKey(input.sdk.scope, session.projectID))) return false

      return input.data.session.permission.list(sessionID)?.some((request) => request.id === requestID)
    }

    if (!pending()) return

    alert(
      requestKinds[kind],
      sessionID,
      `${input.key}\0${kind}:${requestID}`,
      {
        tag: requestTag(requestID),
        target,
        sound: { enabled: settings.sounds[`${category}Enabled`](), id: settings.sounds[category] },
        enabled: settings.notifications[category](),
      },
      () => !!pending(),
      () => {
        setShown((list) => [
          ...list.filter((request) => request.id !== requestID),
          { id: requestID, pending: () => !!pending() },
        ])
        void platform.requestAttention?.().catch(() => undefined)
      },
    )
  }

  // A pull request the session is tied to has news (the server says it once, so a failure that is polled again is not
  // announced again). A failing CI or a conflict is a failure, so it follows the failure switch and sound; new review
  // comments follow the finished one. The key is the same in every window, so the coordinator shows it once.
  const announceGit = (kind: "ci-failed" | "conflict" | "review-comments", sessionID: string, detail: string) => {
    if (serverHidden()) return

    void lookup(sessionID).then((session) => {
      if (disposed.value || serverHidden() || input.muted(sessionID) || !session) return
      const failing = kind !== "review-comments"

      alert(kind, sessionID, `${input.key}\0git:${kind}:${sessionID}:${detail}`, {
        tag: `${sessionTag(sessionID)}\0git`,
        target: sessionID,
        sound: failing
          ? { enabled: settings.sounds.errorsEnabled(), id: settings.sounds.errors }
          : { enabled: settings.sounds.agentEnabled(), id: settings.sounds.agent },
        enabled: failing ? settings.notifications.errors() : settings.notifications.agent(),
      })
    })
  }

  const unsub = input.sdk.event.listen((event) => {
    if (event.type === "session.deleted") {
      updateManual(event.data.sessionID, false)

      return
    }

    if (event.type === "permission.asked") {
      void handleRequest("permission", event.data.sessionID, event.data.id)

      return
    }

    if (event.type === "form.created") {
      const kind = event.data.form.metadata?.kind

      if (kind === "question" || kind === "mcp-elicitation" || kind === "websearch.provider") {
        void handleRequest(kind, event.data.form.sessionID, event.data.form.id)
      }

      return
    }

    if (event.type === "session.execution.failed") {
      handleSessionError(event.data.sessionID, event.id)

      return
    }

    if (event.type === "session.execution.succeeded") handleSessionIdle(event.data.sessionID, event.id)
  })

  onCleanup(() => {
    disposed.value = true
    unsub()
    dispatchLegacy({ type: "disposed" })
    reports.forEach((_, root) => dispatchView(root, { type: "disposed" }))
  })

  return {
    git: { announce: announceGit },
    session: {
      ready: manualReady,
      /**
       * Whether the session's root has an execution result no client has viewed yet. `snapshot` stands in for a root
       * session that isn't loaded, such as a row from the fetched home index.
       */
      unread(sessionID: string, snapshot?: SessionInfo) {
        return unread(input.data.session.get(input.data.session.root(sessionID)) ?? snapshot)
      },
      manuallyUnread(sessionID: string) {
        return manuallyUnread().has(input.data.session.root(sessionID))
      },
      /** Reports the session's latest idle transition to the server as viewed. */
      markViewed: view,
      opened,
      markRead: read,
      markUnread(sessionID: string) {
        updateManual(input.data.session.root(sessionID), true)
      },
    },
    project: {
      hasUnread(directory: string) {
        return roots(directory).some((session) => unread(session))
      },
      markViewed(directory: string) {
        roots(directory).forEach((session) => read(session.id))
      },
    },
  }
}

export const useNotification = () => {
  const server = useServer()

  return server.ctx.notification
}
