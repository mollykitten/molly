import { Automation } from "@opencode/schema/automation"
import { displayName } from "@opencode/ui/project-avatar"
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { AutomationsController } from "@/automations/model"
import { useAutomationSource } from "@/automations/source"
import { triggerLabel } from "@/automations/format"
import { sessionBusy } from "@/shell/layout/project-avatar-state"
import { inboxInWorktree, inboxWaiting, type InboxEntry, type SessionInbox } from "@/shell/titlebar/inbox-model"
import { permissionSubject, waitingAction } from "./approval"
import { boardAutomation, type AutomationFacts } from "./automation-map"
import {
  buildColumns,
  toBoardColumns,
  type BoardAutomationInput,
  type BoardSessionInput,
  type BoardWords,
} from "./board-map"
import type { BoardStore } from "./board-store"
import { judgeNeedsUser, readReview } from "./signals"
import type { BoardModel } from "../board/model"
import type { BoardColumnId } from "../board/model"

const ASK_LIMIT = 140

const clip = (text: string) => {
  const line = text.split("\n")[0]?.trim() ?? ""

  return line.length > ASK_LIMIT ? `${line.slice(0, ASK_LIMIT - 1).trimEnd()}…` : line
}

/** What a waiting session asks, in one line: the permission's subject or the question's title. The board and the Inbox both read it. */
export function askOf(inbox: SessionInbox, entry: InboxEntry) {
  const permission = entry.status === "approval" ? inbox.permission(entry) : undefined
  const form = entry.status === "input" ? inbox.form(entry) : undefined

  return permission ? clip(permissionSubject(permission)) : form ? clip(form.title ?? "") : undefined
}

const startOfDay = (now: number) => new Date(now).setHours(0, 0, 0, 0)

/** The relative age of finished work: "yesterday", "3 days ago", through Intl so every locale reads it. */
export function relativeAge(ms: number, locale: string) {
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" })
  const minutes = ms / 60_000

  if (minutes < 60) return format.format(-Math.max(1, Math.round(minutes)), "minute")

  if (minutes < 1440) return format.format(-Math.round(minutes / 60), "hour")

  return format.format(-Math.round(minutes / 1440), "day")
}

/** "18 min", "2 h": how long something has been running. */
export function runningFor(ms: number, locale: string) {
  const minutes = Math.max(1, Math.round(ms / 60_000))
  const unit = minutes < 60 ? "minute" : "hour"

  return new Intl.NumberFormat(locale, { style: "unit", unit, unitDisplay: "short" }).format(
    unit === "minute" ? minutes : Math.round(minutes / 60),
  )
}

/**
 * The board on real data: sessions across every project from the shared session inbox, the automations of the engine and
 * the ideas of the local store, laid out in the five columns. A waiting session's primary action is the inline card's:
 * a permission is decided through the same `inbox.decide` the dock and the inline card use.
 */
export function createQuietBoard(deps: {
  inbox: SessionInbox
  store: BoardStore
  controller: AutomationsController
  newTask: (project?: string) => void
}) {
  const language = useLanguage()
  const source = useAutomationSource()
  const automationController = deps.controller
  const [project, setProject] = createSignal<string | undefined>()
  const [now, setNow] = createSignal(Date.now())

  createEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)

    onCleanup(() => clearInterval(timer))
  })

  const locale = () => language.intl()

  // SAFETY: `quietApproval` passes only literal dictionary keys (`ui.permission.*`, `ui.approval.*`).
  const translate = (key: string, params?: Record<string, string | number>) =>
    language.t(key as Parameters<typeof language.t>[0], params)

  const projectName = (entry: InboxEntry) =>
    displayName(entry.ctx.projects.forSession(entry.session) ?? { worktree: entry.session.location.directory })

  const entries = () => deps.inbox.entries()

  // Git info is not on the session: ask for the rows the board shows, as the sidebar of the inbox does.
  createEffect(() => deps.inbox.loadBranches(entries().filter((entry) => !!entry.session.title || inboxInWorktree(entry))))

  const sessions = createMemo<BoardSessionInput[]>(() =>
    entries().map((entry) => {
      const messages = entry.ctx.data.session.message.list(entry.session.id) ?? []

      return {
        key: entry.key,
        title: entry.session.title?.trim() || language.t("session.tab.unknown"),
        project: projectName(entry),
        projectKey: projectName(entry),
        branch: deps.inbox.branch(entry),
        worktree: inboxInWorktree(entry),
        status: entry.status,
        outcome: entry.session.outcome,
        judge: judgeNeedsUser(messages) ? "needs_user" : undefined,
        review: readReview(entry.session.metadata),
        cost: Number(entry.session.cost) || 0,
        since: entry.status === "working" ? entry.since : undefined,
        updated: entry.session.time.updated,
        ask: askOf(deps.inbox, entry),
      }
    }),
  )

  const automations = createMemo<AutomationFacts[]>(() => automationFacts(source.entries(), language))

  const words = (): BoardWords => ({
    idea: language.t("quiet.board.state.idea"),
    open: language.t("quiet.board.open"),
    fix: language.t("quiet.automations.action.fix"),
    running: language.t("quiet.board.state.running"),
    scheduled: (next) => language.t("quiet.board.state.scheduled", { when: next }),
    automationFailed: language.t("quiet.board.state.automationFailed"),
    needsApproval: language.t("quiet.board.state.approval"),
    question: language.t("quiet.board.state.question"),
    judge: language.t("quiet.board.state.judge"),
    failed: language.t("quiet.board.state.failed"),
    review: language.t("quiet.board.state.review"),
    reviewComments: (count) => language.plural("quiet.board.state.reviewComments", count),
    done: language.t("quiet.board.state.done"),
    cost: (value) => money(value, locale()),
    duration: (ms) => runningFor(ms, locale()),
    ago: (ms) => relativeAge(ms, locale()),
  })

  const byKey = createMemo(() => new Map(entries().map((entry) => [entry.key, entry])))

  const open = (key: string) => {
    const entry = byKey().get(key)

    return entry ? () => deps.inbox.open(entry) : undefined
  }

  // The same answer the inline card gives: its primary action, decided through the inbox's `decide`.
  const primary = (key: string) => {
    const entry = byKey().get(key)

    if (!entry || entry.status !== "approval") return undefined

    const request = deps.inbox.permission(entry)

    if (!request) return undefined

    return waitingAction({ request, t: translate, decide: (decision) => deps.inbox.decide(entry, decision) })
  }

  const names = createMemo(() =>
    [
      ...new Set([
        ...sessions().map((item) => item.project),
        ...automations().map((item) => item.project),
        ...deps.store.ideas().map((idea) => idea.project),
      ]),
    ].toSorted((a, b) => a.localeCompare(b)),
  )

  // The tab of a project that is gone (its last card finished and left) falls back to All instead of an empty board.
  const current = () => {
    const chosen = project()

    return chosen !== undefined && names().includes(chosen) ? chosen : undefined
  }

  const built = createMemo(() =>
    buildColumns(
      {
        sessions: sessions(),
        automations: automations().map((item): BoardAutomationInput => boardAutomation(item, { when: (ms) => when(ms, locale()) })),
        ideas: deps.store.ideas().map((idea) => ({ key: idea.id, title: idea.title, project: idea.project, projectKey: idea.project })),
        project: current(),
        today: startOfDay(now()),
      },
      words(),
      now(),
      {
        open,
        primary,
        openAutomation: (key) => {
          const entry = automationController.entries().find((candidate) => candidate.key === key)
          const sessionID = entry?.row.sessionID

          return entry && sessionID ? () => automationController.openSession(entry, sessionID) : undefined
        },
        fixAutomation: (key) => {
          const entry = automationController.entries().find((candidate) => candidate.key === key)

          return entry ? () => automationController.fixInSession(entry) : undefined
        },
      },
    ),
  )

  const projects = createMemo(() => [
    { key: "", label: language.t("quiet.board.all"), active: current() === undefined },
    ...names().map((name) => ({ key: name, label: name, active: current() === name })),
  ])

  const columnNames = (): Record<BoardColumnId, string> => ({
    ideas: language.t("quiet.board.column.ideas"),
    progress: language.t("quiet.board.column.progress"),
    waiting: language.t("quiet.board.column.waiting"),
    review: language.t("quiet.board.column.review"),
    done: language.t("quiet.board.column.done"),
  })

  // A quick-added idea belongs to the project of the open tab, or else to the project of the newest session.
  const ideaProject = () =>
    current() ?? sessions().toSorted((a, b) => b.updated - a.updated)[0]?.project ?? names()[0] ?? ""

  const model = createMemo<BoardModel>(() => ({
    working: built().working,
    waiting: built().waiting,
    cost: money(built().cost, locale()),
    projects: projects(),
    onProject: (key) => setProject(key || undefined),
    onNewTask: () => deps.newTask(current()),
    columns: toBoardColumns(built(), columnNames(), {
      label: language.t("quiet.board.newTask"),
      placeholder: language.t("quiet.board.add"),
      onAdd: (title) => deps.store.addIdea({ title, project: ideaProject() }).then(() => undefined),
    }),
  }))

  /** What waits for the person, for the inbox: every card of the Waiting column. */
  const waiting = createMemo(() =>
    built().columns.waiting.cards.map((card) => ({
      key: card.key,
      title: card.title,
      source: card.where,
      body: card.ask ?? card.state,
      open: card.onOpen ?? (() => {}),
    })),
  )

  return { model, waiting, sessions, automations, count: () => entries().filter(inboxWaiting).length }
}

export const money = (value: number, locale: string) =>
  new Intl.NumberFormat(locale, { style: "currency", currency: "USD" }).format(value)

export const when = (ms: number, locale: string) => {
  const date = new Date(ms)
  const soon = Math.abs(ms - Date.now()) < 24 * 3_600_000

  return soon
    ? date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" })
    : date.toLocaleDateString(locale, { weekday: "short" })
}

type Entries = ReturnType<ReturnType<typeof useAutomationSource>["entries"]>

type Language = ReturnType<typeof useLanguage>

/** The automations of every server as the facts the pure mapping reads. */
export function automationFacts(entries: Entries, language: Language): AutomationFacts[] {
  return entries.map((item) => {
    const row = item.row
    const project = item.ctx.projects.list().find((candidate) => candidate.id === row.projectID)
    const name = project ? displayName(project) : displayName({ worktree: row.directory })

    // A run that starts a session names it; while that session is busy the run is running. Other runs leave no trace.
    const runSessions = [row.runCount, row.runCount + 1].map((run) => Automation.runSessionID(Automation.ID.make(row.id), run))
    const busy = runSessions.find((id) => sessionBusy(item.ctx.data, id))

    return {
      id: item.key,
      name: row.name,
      project: name,
      projectKey: name,
      status: row.status,
      triggerType: row.trigger.type,
      trigger: triggerLabel(row, language),
      lastOutcome: row.lastOutcome,
      lastOutput: row.lastOutput,
      lastRunAt: row.lastRunAt === undefined ? undefined : Number(row.lastRunAt),
      nextDueAt: row.nextDueAt === undefined ? undefined : Number(row.nextDueAt),
      running: !!busy,
      runningSince: busy ? item.ctx.data.session.get(busy)?.time.busy : undefined,
    } satisfies AutomationFacts
  })
}
