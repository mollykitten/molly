import { displayName } from "@opencode/ui/project-avatar"
import { createEffect, createMemo, createSignal, onCleanup } from "solid-js"
import type { AutomationsController } from "@/automations/model"
import { useLanguage } from "@/runtime/i18n/language"
import { inboxBusy, type InboxEntry, type SessionInbox } from "@/shell/titlebar/inbox-model"
import { createAutomationInbox } from "./automations"
import { askOf, relativeAge, runningFor } from "./board"
import type { BoardStore } from "./board-store"
import { sidebarProgress } from "./plan"
import { inboxRows, type InboxScreenModel, type InboxSessionFact } from "../inbox/model"

/**
 * The Inbox screen on real data: the sessions of the window's one session inbox (the sidebar's, so the screen and Inbox's count
 * agree) and the automations' results of the local store, the same the panel beside Automations lists. Everything is live: a
 * session that asks shows up, and one that was answered leaves, as the server says so.
 */
export function createQuietInbox(deps: { inbox: SessionInbox; store: BoardStore; controller: AutomationsController }) {
  const language = useLanguage()
  const locale = () => language.intl()
  const [now, setNow] = createSignal(Date.now())

  // "5 minutes ago" and "for 18 min" move with the clock.
  createEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)

    onCleanup(() => clearInterval(timer))
  })

  const projectName = (entry: InboxEntry) =>
    displayName(entry.ctx.projects.forSession(entry.session) ?? { worktree: entry.session.location.directory })

  const facts = createMemo(() =>
    deps.inbox.entries().map(
      (entry): InboxSessionFact => ({
        key: entry.key,
        title: entry.session.title?.trim() || language.t("session.tab.unknown"),
        project: projectName(entry),
        status: entry.status,
        since: entry.since,
        updated: entry.session.time.updated,
        ask: askOf(deps.inbox, entry),
        progress: sidebarProgress(entry.session, inboxBusy(entry.status)),
        archived: entry.session.time.archived !== undefined,
      }),
    ),
  )

  const open = (key: string) => () => {
    const entry = deps.inbox.byKey().get(key)

    if (entry) deps.inbox.open(entry)
  }

  const rows = createMemo(() =>
    inboxRows(
      facts(),
      now(),
      {
        approval: language.t("quiet.inboxScreen.state.approval"),
        input: language.t("quiet.inboxScreen.state.input"),
        working: language.t("quiet.inboxScreen.state.working"),
        ago: (ms) => relativeAge(ms, locale()),
        running: (ms) => language.t("quiet.inboxScreen.runningFor", { time: runningFor(ms, locale()) }),
        progress: (done, total, live) => language.t(live ? "quiet.plan.progress" : "quiet.plan.progress.left", { done, total }),
      },
      open,
    ),
  )

  // The sessions waiting and at work have their own sections here, so the results list only what the automations brought.
  const results = createAutomationInbox({ store: deps.store, waiting: () => [], controller: deps.controller })

  // Only the sessions hold the page in its loading line. The results come from the board store, which answers later or, with
  // its plugin off or its call failed, never: their section shows once the store has answered, so the page never waits on it.
  const model = createMemo<InboxScreenModel>(() => ({
    loading: deps.inbox.loading(),
    waiting: rows().waiting,
    working: rows().working,
    results: deps.store.available() && deps.store.ready() ? results() : undefined,
  }))

  return { model }
}
