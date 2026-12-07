import { describe, expect, test } from "bun:test"
import {
  automationRow,
  automationsModel,
  automationState,
  automationsStatus,
  boardAutomation,
  type AutomationFacts,
  type AutomationHandlers,
  type AutomationWords,
} from "./automation-map"

const NOW = 10_000_000

const words: AutomationWords = {
  where: (trigger, project) => `${trigger} · ${project}`,
  running: (since) => `Running ${since}`.trim(),
  scheduled: (when) => `Scheduled, ${when}`,
  waitingEvent: "Waiting for an event",
  failed: "Failed",
  paused: "Paused",
  done: "Done",
  failedDetail: (reason) => `${reason} Waiting for you.`.trim(),
  lastRun: (when) => `Last run ${when}`,
  neverRun: "Never run",
  started: (when) => `started ${when}`,
  when: (ms) => `@${ms}`,
  duration: (ms) => `${Math.round(ms / 60_000)} min`,
  cardScheduled: (when) => `Scheduled, ${when}`,
  cardFailed: "Failed, timed out",
  pause: "Pause",
  resume: "Resume",
  open: "Open",
  fix: "Fix in session",
  columns: { ideas: "Ideas", progress: "In progress", waiting: "Waiting for you" },
}

const calls: string[] = []

const handlers: AutomationHandlers = {
  pause: (id) => calls.push(`pause ${id}`),
  resume: (id) => calls.push(`resume ${id}`),
  open: (id) => () => calls.push(`open ${id}`),
  fix: (id) => calls.push(`fix ${id}`),
}

const facts = (patch: Partial<AutomationFacts> = {}): AutomationFacts => ({
  id: "aut_1",
  name: "Nightly dependency check",
  project: "sota-client",
  projectKey: "p1",
  status: "active",
  triggerType: "cron",
  trigger: "cron 0 3 * * *",
  running: false,
  ...patch,
})

describe("automationState", () => {
  test.each([
    ["active", {}, "scheduled"],
    ["active and a run's session is busy", { running: true }, "running"],
    ["active with an event trigger", { triggerType: "event" }, "waiting"],
    ["paused by the person", { status: "paused" }, "paused"],
    ["paused after a failure", { status: "paused", lastOutcome: "failed" }, "failed"],
    ["done", { status: "done", lastOutcome: "expired" }, "done"],
  ] satisfies [string, Partial<AutomationFacts>, string][])("%s", (_, patch, state) => {
    expect<string>(automationState(facts(patch))).toBe(state)
  })

  test("a failed run that did not pause the schedule still waits for the person, until a run succeeds", () => {
    expect(automationState(facts({ lastOutcome: "failed" }))).toBe("failed")
    expect(automationState(facts({ lastOutcome: "fired" }))).toBe("scheduled")
  })

  test("a running automation is running even if its last run failed", () => {
    expect(automationState(facts({ lastOutcome: "failed", running: true }))).toBe("running")
  })
})

describe("automationRow", () => {
  test("a scheduled row can be paused", () => {
    const row = automationRow(facts({ nextDueAt: 5, lastRunAt: 3 }), NOW, words, handlers)

    expect(row.status).toEqual({ icon: "idle", tone: "muted", text: "Scheduled, @5" })
    expect(row.detail).toBe("Last run @3")
    expect(row.actions.map((action) => action.label)).toEqual(["Pause"])
  })

  test("only the actions the engine has are offered: pause, resume and fixing in a session", () => {
    const failed = automationRow(facts({ status: "paused", lastOutcome: "failed", lastOutput: "Timed out after 15 min.\nstack" }), NOW, words, handlers)

    expect(failed.status.icon).toBe("fail")
    expect(failed.detail).toBe("Timed out after 15 min. Waiting for you.")
    expect(failed.actions.map((action) => action.label)).toEqual(["Fix in session", "Resume"])

    failed.actions[0]?.onSelect()
    failed.actions[1]?.onSelect()
    expect(calls).toEqual(["fix aut_1", "resume aut_1"])
  })

  test("a failed row of an active schedule offers Pause where a paused one offers Resume", () => {
    const row = automationRow(facts({ lastOutcome: "failed" }), NOW, words, handlers)

    expect(row.actions.map((action) => action.label)).toEqual(["Fix in session", "Pause"])
  })

  test("a shell run's exit code line is not the reason it failed", () => {
    const row = automationRow(facts({ lastOutcome: "failed", lastOutput: "Exit code: 1\nTimed out after 15 min" }), NOW, words, handlers)

    expect(row.detail).toBe("Timed out after 15 min Waiting for you.")
  })

  test("a paused row resumes", () => {
    expect(automationRow(facts({ status: "paused" }), NOW, words, handlers).actions.map((action) => action.label)).toEqual(["Resume"])
  })

  test("a running row shows how long it runs", () => {
    const row = automationRow(facts({ running: true, runningSince: NOW - 120_000 }), NOW, words, handlers)

    expect(row.status).toEqual({ icon: "run", tone: "busy", text: "Running 2 min" })
  })
})

describe("automationsModel", () => {
  const all = [
    facts({ id: "a", status: "active", nextDueAt: NOW + 38 * 60_000 }),
    facts({ id: "b", running: true, runningSince: NOW - 60_000 }),
    facts({ id: "c", status: "paused", lastOutcome: "failed" }),
    facts({ id: "d", status: "paused" }),
  ]

  test("counts active and paused, and the next run", () => {
    const model = automationsModel(all, NOW, words, handlers)

    expect([model.active, model.paused, model.next]).toEqual([2, 2, "38 min"])
  })

  test("the little board has Ideas, In progress and Waiting for you, and a failed run waits with its fix", () => {
    const [ideas, progress, waiting] = automationsModel(all, NOW, words, handlers).columns

    expect([ideas?.count, progress?.count, waiting?.count]).toEqual([1, 1, 1])
    expect(waiting?.cards[0]?.primary?.label).toBe("Fix in session")
  })
})

describe("boardAutomation", () => {
  test.each([
    [{}, "scheduled"],
    [{ running: true }, "running"],
    [{ status: "paused", lastOutcome: "failed" }, "failed"],
    [{ lastOutcome: "failed" }, "failed"],
    [{ status: "paused" }, "paused"],
    [{ status: "done" }, "paused"],
  ] satisfies [Partial<AutomationFacts>, string][])("%j reads as %s on the board", (patch, state) => {
    expect<string>(boardAutomation(facts(patch), words).state).toBe(state)
  })
})

describe("automationsStatus", () => {
  const retry = () => {}

  const base = { loading: false, offline: false, error: undefined, retrying: false, rows: 0, retry }

  test("loads, then is ready", () => {
    expect(automationsStatus({ ...base, loading: true })).toEqual({ type: "loading" })
    expect(automationsStatus(base)).toEqual({ type: "ready" })
  })

  test("no server to reach is its own state, not loading and not an error", () => {
    expect(automationsStatus({ ...base, offline: true })).toEqual({ type: "offline" })
    expect(automationsStatus({ ...base, offline: true, error: new Error("x") }).type).toBe("error")
  })

  test("a failure with nothing to show is an error, with the reason as text", () => {
    const status = automationsStatus({ ...base, error: new Error(" boom "), retrying: true })

    expect(status).toEqual({ type: "error", failure: { detail: "boom", retry: { onSelect: retry, busy: true } } })
  })

  test("a failure wins over loading, and with rows it stays beside them", () => {
    expect(automationsStatus({ ...base, loading: true, error: new Error("nope") }).type).toBe("error")
    expect(automationsStatus({ ...base, error: new Error("nope"), rows: 2 })).toMatchObject({ type: "ready", failure: { detail: "nope" } })
  })
})
