import { displayName } from "@opencode/ui/project-avatar"
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import type { AutomationsController } from "@/automations/model"
import { useAutomationSource } from "@/automations/source"
import { automationsModel, automationsStatus, type AutomationHandlers, type AutomationWords } from "./automation-map"
import { automationFacts, runningFor, when } from "./board"
import type { BoardStore } from "./board-store"
import { inboxEntries, runsToIngest, unreadCount, type RunObservation, type WaitingEntry } from "./inbox-map"
import type { AutomationsModel, AutomationsStatus, InboxModel } from "../automations/model"

/**
 * Keeps the inbox filled while the window is open: a run that finished since the last one this window saw becomes a result
 * in the store. The first time ever it only sets the starting point, so old runs do not flood a new inbox, and a run that
 * finished while the app was closed is picked up at the next start. The store takes each run once (its key is the
 * automation and its run count) and never takes back one the person dismissed.
 */
export function createInboxIngest(store: BoardStore) {
  const language = useLanguage()
  const source = useAutomationSource()

  createEffect(() => {
    if (!store.ready() || !store.available()) return

    const cursor = store.cursor.read()

    if (cursor === undefined) {
      store.cursor.write(Date.now())

      return
    }

    const runs = source.entries().map(
      ({ row, ctx }): RunObservation => ({
        id: row.id,
        name: row.name,
        project: displayName(ctx.projects.list().find((project) => project.id === row.projectID) ?? { worktree: row.directory }),
        runCount: row.runCount,
        lastRunAt: row.lastRunAt === undefined ? undefined : Number(row.lastRunAt),
        lastOutcome: row.lastOutcome,
        lastOutput: row.lastOutput,
      }),
    )

    const result = runsToIngest(runs, cursor, {
      done: (name) => language.t("quiet.automations.result.done", { name }),
      time: (ms) => when(ms, language.intl()),
    })

    if (!result.items.length) {
      if (result.cursor > cursor) store.cursor.write(result.cursor)

      return
    }

    // The cursor moves only once the store has the results, so a failed save is tried again at the next look.
    void store.ingest(result.items).then(
      () => store.cursor.write(result.cursor),
      () => undefined,
    )
  })
}

/**
 * The automations' results as the inbox lists them: what the store kept, newest first, with `waiting` above them. The panel
 * beside Automations passes the sessions and runs that wait; the Inbox screen lists those in a section of its own and passes
 * none.
 */
export function createAutomationInbox(deps: {
  store: BoardStore
  waiting: () => readonly WaitingEntry[]
  controller: AutomationsController
}) {
  const language = useLanguage()
  const controller = deps.controller

  return createMemo<InboxModel>(() => {
    const items = inboxEntries({
      stored: deps.store.inbox(),
      waiting: deps.waiting(),
      words: { new: language.t("quiet.inbox.badge.new"), waiting: language.t("quiet.inbox.badge.waiting") },
      open: (item) => {
        void deps.store.markRead(item.id).catch(() => undefined)
        const automationID = item.key.split(":")[0]
        const entry = controller.entries().find((candidate) => candidate.row.id === automationID)
        const sessionID = entry?.row.sessionID

        if (entry && sessionID) controller.openSession(entry, sessionID)
      },
      dismiss: (item) => void deps.store.dismiss(item.id).catch(() => undefined),
    })

    return {
      unread: unreadCount(items),
      items,
      onDismissAll: () => void deps.store.dismissAll().catch(() => undefined),
    }
  })
}

/** The automations screen and its inbox on real data: the engine's list, restyled, and the same upstream flows behind it. */
export function createQuietAutomations(deps: {
  store: BoardStore
  waiting: () => readonly WaitingEntry[]
  controller: AutomationsController
}) {
  const language = useLanguage()
  const controller = deps.controller
  const source = useAutomationSource()
  const [now, setNow] = createSignal(Date.now())

  createEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)

    onCleanup(() => clearInterval(timer))
  })

  const locale = () => language.intl()
  const facts = createMemo(() => automationFacts(source.entries(), language))
  const entryOf = (id: string) => controller.entries().find((entry) => entry.key === id)

  const words = (): AutomationWords => ({
    where: (trigger, project) => `${trigger} · ${project}`,
    running: (since) =>
      since
        ? language.t("quiet.automations.status.running", { since })
        : language.t("quiet.automations.status.runningBare"),
    scheduled: (next) => language.t("quiet.automations.status.scheduled", { when: next }),
    waitingEvent: language.t("quiet.automations.status.waiting"),
    failed: language.t("quiet.automations.status.failed"),
    paused: language.t("quiet.automations.status.paused"),
    done: language.t("quiet.automations.status.done"),
    failedDetail: (reason) => language.t("quiet.automations.detail.failed", { reason }).trim(),
    lastRun: (at) => language.t("quiet.automations.detail.lastRun", { when: at }),
    neverRun: language.t("quiet.automations.detail.neverRun"),
    started: (at) => language.t("quiet.automations.detail.started", { when: at }),
    when: (ms) => when(ms, locale()),
    duration: (ms) => runningFor(ms, locale()),
    cardScheduled: (next) => language.t("quiet.board.state.scheduled", { when: next }),
    cardFailed: language.t("quiet.automations.status.failed"),
    pause: language.t("quiet.automations.action.pause"),
    resume: language.t("quiet.automations.action.resume"),
    open: language.t("quiet.automations.action.open"),
    fix: language.t("quiet.automations.action.fix"),
    columns: {
      ideas: language.t("quiet.board.column.ideas"),
      progress: language.t("quiet.board.column.progress"),
      waiting: language.t("quiet.board.column.waiting"),
    },
  })

  // Pause, resume and starting a fix are what the engine's API has; "run now" and "stop" do not exist there.
  const handlers: AutomationHandlers = {
    pause: (id) => {
      const entry = entryOf(id)

      if (entry) controller.update(entry, "pause")
    },
    resume: (id) => {
      const entry = entryOf(id)

      if (entry) controller.update(entry, "resume")
    },
    open: (id) => {
      const entry = entryOf(id)
      const sessionID = entry?.row.sessionID

      return entry && sessionID ? () => controller.openSession(entry, sessionID) : undefined
    },
    fix: (id) => {
      const entry = entryOf(id)

      if (entry) controller.fixInSession(entry)
    },
  }

  const model = createMemo<AutomationsModel>(() => automationsModel(facts(), now(), words(), handlers))

  const status = createMemo<AutomationsStatus>(() =>
    automationsStatus({
      loading: source.loading(),
      offline: source.link() === "offline",
      error: source.error(),
      retrying: source.retrying(),
      rows: source.entries().length,
      retry: source.retry,
    }),
  )

  const inbox = createAutomationInbox(deps)

  return {
    model,
    status,
    inbox,
    newAutomation: () => controller.openNewAutomation(),
    canCreate: () => !!controller.draftTarget(),
  }
}
