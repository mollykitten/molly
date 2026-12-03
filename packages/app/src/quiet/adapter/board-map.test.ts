import { describe, expect, test } from "bun:test"
import {
  buildColumns,
  columnOf,
  DONE_LIMIT,
  DONE_WINDOW_MS,
  toBoardColumns,
  type BoardAutomationInput,
  type BoardSessionInput,
  type BoardWords,
} from "./board-map"

const NOW = Date.UTC(2026, 11, 3, 12)

const HOUR = 3_600_000

const session = (patch: Partial<BoardSessionInput> = {}): BoardSessionInput => ({
  key: "s1",
  title: "Tunnel drops on network switch",
  project: "sota-client",
  projectKey: "p1",
  worktree: false,
  status: "ready",
  cost: 0.47,
  updated: NOW - HOUR,
  ...patch,
})

const words: BoardWords = {
  idea: "not started",
  open: "Open",
  fix: "Fix in session",
  running: "running",
  scheduled: (next) => `scheduled, ${next}`,
  automationFailed: "failed",
  needsApproval: "needs approval",
  question: "question",
  judge: "needs you",
  failed: "failed",
  review: "in review",
  reviewComments: (count) => `${count} reviewer comments`,
  done: "done",
  cost: (value) => `$${value.toFixed(2)}`,
  duration: (ms) => `${Math.round(ms / 60_000)} min`,
  ago: (ms) => `${Math.round(ms / HOUR)} h ago`,
}

const actions = {
  open: (key: string) => () => void key,
  primary: (key: string) => ({ label: `primary:${key}`, onSelect() {} }),
  openAutomation: (key: string) => () => void key,
  fixAutomation: (key: string) => () => void key,
}

describe("columnOf", () => {
  test.each([
    ["a permission waits", { status: "approval" }, "waiting"],
    ["a question waits", { status: "input" }, "waiting"],
    ["a failed run waits", { status: "failed" }, "waiting"],
    ["a busy session is in progress", { status: "working" }, "progress"],
    ["a judge verdict that needs the user waits, even for an idle session", { status: "ready", judge: "needs_user" }, "waiting"],
    ["the judge beats a review", { status: "ready", judge: "needs_user", review: { label: "MR !1" } }, "waiting"],
    ["an open merge request is in review", { status: "ready", review: { label: "MR !212" } }, "review"],
    ["a busy session with a review is still in progress", { status: "working", review: { label: "MR !212" } }, "progress"],
    ["a permission beats a busy session", { status: "approval", review: { label: "MR !212" } }, "waiting"],
    ["finished and unread is done", { status: "done", outcome: "succeeded" }, "done"],
    ["an executor that finished recently is done", { status: "ready", outcome: "succeeded", worktree: true }, "done"],
  ] satisfies [string, Partial<BoardSessionInput>, string][])("%s", (_, patch, column) => {
    expect<string | undefined>(columnOf(session(patch), NOW)).toBe(column)
  })

  test.each([
    ["a read conversation is not work on the board", { status: "ready", outcome: "succeeded" }],
    ["an old executor leaves Done", { status: "ready", outcome: "succeeded", worktree: true, updated: NOW - DONE_WINDOW_MS - 1 }],
    ["a read failed run leaves the board", { status: "ready", outcome: "failed", worktree: true }],
    ["an interrupted run is not finished", { status: "ready", outcome: "interrupted", worktree: true }],
  ] satisfies [string, Partial<BoardSessionInput>][])("%s", (_, patch) => {
    expect(columnOf(session(patch), NOW)).toBeUndefined()
  })
})

describe("buildColumns", () => {
  const build = (sessions: BoardSessionInput[]) =>
    buildColumns({ sessions, automations: [], ideas: [] }, words, NOW, actions)

  test("sorts waiting oldest first and the rest newest first", () => {
    const built = build([
      session({ key: "new", status: "approval", updated: NOW - HOUR }),
      session({ key: "old", status: "input", updated: NOW - 5 * HOUR }),
      session({ key: "a", status: "working", updated: NOW - 3 * HOUR, since: NOW - 18 * 60_000 }),
      session({ key: "b", status: "working", updated: NOW - HOUR, since: NOW - 9 * 60_000 }),
    ])

    expect(built.columns.waiting.cards.map((card) => card.key)).toEqual(["old", "new"])
    expect(built.columns.progress.cards.map((card) => card.key)).toEqual(["b", "a"])
    expect(built.columns.progress.cards[0]?.meta).toBe("9 min")
    expect([built.working, built.waiting]).toEqual([2, 2])
  })

  test("order holds inside each column when sessions of different columns are mixed", () => {
    const built = build([
      session({ key: "w701", status: "approval", updated: 701 }),
      session({ key: "p201", status: "working", updated: 201 }),
      session({ key: "w401", status: "approval", updated: 401 }),
      session({ key: "p901", status: "working", updated: 901 }),
      session({ key: "w101", status: "input", updated: 101 }),
    ])

    expect(built.columns.waiting.cards.map((card) => card.key)).toEqual(["w101", "w401", "w701"])
    expect(built.columns.progress.cards.map((card) => card.key)).toEqual(["p901", "p201"])
  })

  test("a waiting card carries the primary action and a way to open the session", () => {
    const card = build([session({ status: "approval", ask: "flutter test" })]).columns.waiting.cards[0]

    expect(card).toMatchObject({ ask: "flutter test", state: "needs approval", tone: "accent", meta: "$0.47" })
    expect(card?.primary?.label).toBe("primary:s1")
    expect(card?.open?.label).toBe("Open")
  })

  test("a failed session is red and a judge verdict reads as needing the user", () => {
    const built = build([
      session({ key: "f", status: "failed", updated: NOW - 2 * HOUR }),
      session({ key: "j", judge: "needs_user", updated: NOW - HOUR }),
    ])

    expect(built.columns.waiting.cards.map((card) => [card.key, card.state, card.tone])).toEqual([
      ["f", "failed", "del"],
      ["j", "needs you", "accent"],
    ])
  })

  test("a review card names the merge request and the size of the change", () => {
    const card = build([session({ review: { label: "MR !212", comments: 2, added: 340, removed: 88 } })]).columns.review
      .cards[0]

    expect(card).toMatchObject({ where: "sota-client · MR !212", state: "2 reviewer comments", meta: "+340 −88" })
  })

  test("Done is capped, and the count still says how many finished", () => {
    const many = Array.from({ length: DONE_LIMIT + 3 }, (_, index) =>
      session({ key: `d${index}`, status: "done", updated: NOW - index * HOUR }),
    )

    const done = build(many).columns.done

    expect(done.cards.length).toBe(DONE_LIMIT)
    expect(done.count).toBe(DONE_LIMIT + 3)
    expect(done.cards[0]?.key).toBe("d0")
    expect(done.cards[0]?.dim).toBe(true)
  })

  test("the project tab filters sessions, automations and ideas, and the day's cost", () => {
    const automation: BoardAutomationInput = {
      key: "a1",
      name: "Weekly summary",
      project: "lumea-app",
      projectKey: "p2",
      trigger: "every Fri 17:00",
      state: "scheduled",
      next: "Fri",
    }

    const idea = { key: "i1", title: "Windows tray icons", project: "sota-client", projectKey: "p1" }

    const inputs = {
      sessions: [
        session({ key: "a", status: "working", cost: 1 }),
        session({ key: "b", status: "working", projectKey: "p2", cost: 2 }),
      ],
      automations: [automation],
      ideas: [idea],
    }

    const all = buildColumns(inputs, words, NOW, actions)
    const first = buildColumns({ ...inputs, project: "p1" }, words, NOW, actions)

    expect(all.columns.ideas.count).toBe(2)
    expect(all.cost).toBe(3)
    expect(first.columns.ideas.cards.map((card) => card.key)).toEqual(["idea:i1"])
    expect(first.columns.progress.cards.map((card) => card.key)).toEqual(["a"])
    expect(first.cost).toBe(1)
  })
})

describe("automations on the board", () => {
  const run = (state: BoardAutomationInput["state"]) =>
    buildColumns(
      {
        sessions: [],
        ideas: [],
        automations: [
          {
            key: "a1",
            name: "Nightly check",
            project: "sota-client",
            projectKey: "p1",
            trigger: "cron 0 3 * * *",
            state,
            next: "tomorrow",
            since: NOW - 120_000,
          },
        ],
      },
      words,
      NOW,
      actions,
    ).columns

  test("scheduled waits in Ideas with its trigger", () => {
    expect(run("scheduled").ideas.cards[0]).toMatchObject({ state: "scheduled, tomorrow", meta: "cron 0 3 * * *" })
  })

  test("a running one is in progress", () => {
    expect(run("running").progress.cards[0]).toMatchObject({ state: "running", meta: "2 min" })
  })

  test("a failed one waits for you, with a fix as its primary action and a way to open it", () => {
    expect(run("failed").waiting.cards[0]).toMatchObject({ state: "failed", tone: "del" })
    expect(run("failed").waiting.cards[0]?.primary?.label).toBe("Fix in session")
    expect(run("failed").waiting.cards[0]?.open?.label).toBe("Open")
  })

  test("a paused one is not planned work", () => {
    const columns = run("paused")

    expect(Object.values(columns).map((column) => column.count)).toEqual([0, 0, 0, 0, 0])
  })
})

describe("toBoardColumns", () => {
  test("keeps the five columns in order and quick-add on Ideas only", () => {
    const built = buildColumns({ sessions: [], automations: [], ideas: [] }, words, NOW, actions)

    const columns = toBoardColumns(
      built,
      { ideas: "Ideas", progress: "In progress", waiting: "Waiting for you", review: "In review", done: "Done" },
      { label: "New task", placeholder: "Add…", onAdd() {} },
    )

    expect(columns.map((column) => column.name)).toEqual(["Ideas", "In progress", "Waiting for you", "In review", "Done"])
    expect(columns.map((column) => !!column.quickAdd)).toEqual([true, false, false, false, false])
    expect(columns.find((column) => column.id === "waiting")?.emphasis).toBe("strong")
  })
})
