import type {
  AutomationAction,
  AutomationRow,
  AutomationRunColumn,
  AutomationsModel,
  AutomationsStatus,
} from "../automations/model"
import type { BoardAutomationInput } from "./board-map"

// The pure part of the automations screen: the state of an automation, its row, and the little board of runs.

export type AutomationFacts = {
  id: string
  name: string
  project: string
  projectKey: string
  status: "active" | "paused" | "done"
  triggerType: "at" | "every" | "cron" | "event"
  /** `every weekday 09:00`, from the upstream labels. */
  trigger: string
  lastOutcome?: "fired" | "late" | "skipped" | "disabled" | "failed" | "expired"
  lastOutput?: string
  lastRunAt?: number
  nextDueAt?: number
  /** A run's child session is busy. The engine records no running state; only runs that start a session show one. */
  running: boolean
  runningSince?: number
}

export type AutomationState = "running" | "failed" | "paused" | "scheduled" | "waiting" | "done"

export function automationState(facts: AutomationFacts): AutomationState {
  if (facts.status === "done") return "done"

  if (facts.status === "paused") return facts.lastOutcome === "failed" ? "failed" : "paused"

  if (facts.running) return "running"

  // A run that failed does not stop the schedule (a shell run that exits non-zero stays active), but the person has to
  // look at it, so it waits for them until a later run succeeds.
  if (facts.lastOutcome === "failed") return "failed"

  // An event trigger has no schedule to wait for.
  return facts.triggerType === "event" ? "waiting" : "scheduled"
}

export type AutomationWords = {
  where: (trigger: string, project: string) => string
  running: (since: string) => string
  scheduled: (when: string) => string
  waitingEvent: string
  failed: string
  paused: string
  done: string
  failedDetail: (reason: string) => string
  lastRun: (when: string) => string
  neverRun: string
  started: (when: string) => string
  /** "Fri", "09:00": when a time falls, short. */
  when: (ms: number) => string
  duration: (ms: number) => string
  cardScheduled: (when: string) => string
  cardFailed: string
  pause: string
  resume: string
  open: string
  fix: string
  columns: { ideas: string; progress: string; waiting: string }
}

export type AutomationHandlers = {
  pause: (id: string) => void
  resume: (id: string) => void
  open: (id: string) => (() => void) | undefined
  fix: (id: string) => void
}

// A shell run's output opens with its exit code; the reason is the first line after it.
const firstLine = (text: string | undefined) =>
  (text ?? "")
    .split("\n")
    .map((line) => line.trim())
    .find((line) => line && !/^Exit code: \d+$/.test(line))

function action(key: string, label: string, onSelect: () => void, muted = false): AutomationAction {
  return { key, label, muted, onSelect }
}

export function automationRow(facts: AutomationFacts, now: number, words: AutomationWords, handlers: AutomationHandlers): AutomationRow {
  const state = automationState(facts)
  const last = facts.lastRunAt === undefined ? words.neverRun : words.lastRun(words.when(facts.lastRunAt))
  const open = handlers.open(facts.id)

  const base = { key: facts.id, name: facts.name, where: words.where(facts.trigger, facts.project) }

  switch (state) {
    case "running":
      return {
        ...base,
        status: {
          icon: "run",
          tone: "busy",
          text: words.running(words.duration(Math.max(0, now - (facts.runningSince ?? now)))),
        },
        detail: facts.runningSince === undefined ? last : words.started(words.when(facts.runningSince)),
        actions: [action("pause", words.pause, () => handlers.pause(facts.id), true)],
      }
    case "failed":
      return {
        ...base,
        status: { icon: "fail", tone: "del", text: words.failed },
        detail: words.failedDetail(firstLine(facts.lastOutput) ?? ""),
        actions: [
          action("fix", words.fix, () => handlers.fix(facts.id)),
          facts.status === "paused"
            ? action("resume", words.resume, () => handlers.resume(facts.id), true)
            : action("pause", words.pause, () => handlers.pause(facts.id), true),
        ],
      }
    case "paused":
      return {
        ...base,
        status: { icon: "pause", tone: "muted", text: words.paused },
        detail: last,
        actions: [action("resume", words.resume, () => handlers.resume(facts.id))],
      }
    case "done":
      return { ...base, status: { icon: "idle", tone: "muted", text: words.done }, detail: last, actions: open ? [action("open", words.open, open, true)] : [] }
    case "waiting":
      return {
        ...base,
        status: { icon: "idle", tone: "muted", text: words.waitingEvent },
        detail: last,
        actions: [action("pause", words.pause, () => handlers.pause(facts.id), true)],
      }
    case "scheduled":
      return {
        ...base,
        status: {
          icon: "idle",
          tone: "muted",
          text: words.scheduled(facts.nextDueAt === undefined ? "" : words.when(facts.nextDueAt)),
        },
        detail: last,
        actions: [action("pause", words.pause, () => handlers.pause(facts.id), true)],
      }
  }
}

/** The little board of runs: the same cards the Kanban board draws for automations, only these three columns. */
export function runColumns(facts: readonly AutomationFacts[], now: number, words: AutomationWords, handlers: AutomationHandlers): AutomationRunColumn[] {
  const ideas: AutomationRunColumn["cards"][number][] = []
  const progress: AutomationRunColumn["cards"][number][] = []
  const waiting: AutomationRunColumn["cards"][number][] = []

  for (const item of facts) {
    const state = automationState(item)
    const open = handlers.open(item.id)
    const base = { key: item.id, title: item.name, where: item.project }

    if (state === "scheduled" || state === "waiting")
      ideas.push({ ...base, state: words.cardScheduled(item.nextDueAt === undefined ? "" : words.when(item.nextDueAt)), tone: "muted", meta: item.trigger })
    else if (state === "running")
      progress.push({ ...base, state: words.running(""), tone: "busy", meta: words.duration(Math.max(0, now - (item.runningSince ?? now))) })
    else if (state === "failed")
      waiting.push({
        ...base,
        state: words.cardFailed,
        tone: "del",
        icon: "fail",
        meta: "",
        primary: { label: words.fix, onSelect: () => handlers.fix(item.id) },
        open: open ? { label: words.open, onSelect: open } : undefined,
      })
  }

  return [
    { id: "ideas", name: words.columns.ideas, count: ideas.length, emphasis: "base", cards: ideas },
    { id: "progress", name: words.columns.progress, count: progress.length, emphasis: "base", cards: progress },
    { id: "waiting", name: words.columns.waiting, count: waiting.length, emphasis: "strong", cards: waiting },
  ]
}

export function automationsModel(facts: readonly AutomationFacts[], now: number, words: AutomationWords, handlers: AutomationHandlers): AutomationsModel {
  const states = facts.map(automationState)
  const next = facts.flatMap((item, index) => (states[index] === "scheduled" && item.nextDueAt !== undefined ? [item.nextDueAt] : [])).toSorted((a, b) => a - b)[0]

  return {
    active: states.filter((state) => state === "running" || state === "scheduled" || state === "waiting").length,
    paused: states.filter((state) => state === "paused" || state === "failed").length,
    next: next === undefined ? undefined : words.duration(Math.max(0, next - now)),
    rows: facts.map((item) => automationRow(item, now, words, handlers)),
    columns: runColumns(facts, now, words, handlers),
  }
}

/** The automation as a card of the Kanban board, or nothing while it is paused. */
export function boardAutomation(facts: AutomationFacts, words: Pick<AutomationWords, "when">): BoardAutomationInput {
  const state = automationState(facts)

  return {
    key: facts.id,
    name: facts.name,
    project: facts.project,
    projectKey: facts.projectKey,
    trigger: facts.trigger,
    state: state === "running" ? "running" : state === "failed" ? "failed" : state === "scheduled" || state === "waiting" ? "scheduled" : "paused",
    next: facts.nextDueAt === undefined ? undefined : words.when(facts.nextDueAt),
    since: facts.runningSince,
  }
}

/** The text of a failed list for the details, trimmed so a long server reply stays readable; empty when there is none. */
export function failureDetail(error: Error): string {
  return error.message.trim().slice(0, 2_000)
}

/**
 * What the screen shows while it has no list to draw. An error wins over loading and over no connection, and with rows already in hand it
 * is a notice beside them, not a replacement: a failed refresh must not empty the screen.
 */
export function automationsStatus(input: {
  loading: boolean
  offline: boolean
  error: Error | undefined
  retrying: boolean
  rows: number
  retry: () => void
}): AutomationsStatus {
  if (input.error !== undefined) {
    const failure = { detail: failureDetail(input.error), retry: { onSelect: input.retry, busy: input.retrying } }

    return input.rows ? { type: "ready", failure } : { type: "error", failure }
  }

  if (input.offline) return { type: "offline" }

  return input.loading ? { type: "loading" } : { type: "ready" }
}
