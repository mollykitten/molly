import { describe, expect, test } from "bun:test"
import { TeamRoles } from "./roles.js"
import { TeamState } from "./state.js"

const tokens = (input: number, output = 0) => ({ input, output, reasoning: 0, cache: { read: 0, write: 0 } })

const session = (id: string, overrides: Partial<TeamState.SessionLike> = {}): TeamState.SessionLike => ({
  id,
  cost: 0,
  tokens: tokens(0),
  time: { updated: 1 },
  ...overrides,
})

const input = (children: TeamState.SessionLike[], extra: Partial<TeamState.Input> = {}): TeamState.Input => ({
  session: session("ses_brain", { agent: "molly", model: { providerID: "p", id: "big" }, cost: 0.5, tokens: tokens(1000, 100) }),
  children,
  roles: TeamRoles.all,
  agents: [],
  defaults: new Map(),
  reports: new Map(),
  ...extra,
})

const role = (state: ReturnType<typeof TeamState.build>, id: string) => state.roles.find((item) => item.id === id)!

describe("TeamState.runState", () => {
  test("running while the latest execution has started and not ended", () => {
    expect(TeamState.runState(session("a", { time: { updated: 1, busy: 5 } }))).toBe("running")
    expect(TeamState.runState(session("a", { time: { updated: 1, busy: 9, idle: 5 }, outcome: "succeeded" }))).toBe("running")
  })

  test("finished by how the last execution ended", () => {
    const done = { time: { updated: 1, busy: 5, idle: 9 } }
    expect(TeamState.runState(session("a", { ...done, outcome: "succeeded" }))).toBe("done")
    expect(TeamState.runState(session("a", { ...done, outcome: "failed" }))).toBe("failed")
    expect(TeamState.runState(session("a", { ...done, outcome: "interrupted" }))).toBe("failed")
  })

  test("idle before it ever ran", () => {
    expect(TeamState.runState(session("a"))).toBe("idle")
  })
})

describe("TeamState.build", () => {
  test("lists every role, with idle roles that were never called", () => {
    const state = TeamState.build(input([]))
    expect(state.roles.map((item) => item.id)).toEqual(TeamRoles.all.map((item) => item.id))
    expect(state.roles.filter((item) => item.kind !== "brain").every((item) => item.state === "idle" && item.runs === 0)).toBe(true)
    expect(state.advisor).toMatchObject({ calls: 0, state: "idle", cost: 0 })
  })

  test("two roles running in parallel both show as running, with their model and spend", () => {
    const state = TeamState.build(
      input(
        [
          session("ses_scout", {
            agent: "scout",
            title: "Find the cache key",
            model: { providerID: "p", id: "small" },
            cost: 0.01,
            tokens: tokens(200, 20),
            time: { updated: 10, busy: 10 },
          }),
          session("ses_impl", {
            agent: "implementer",
            title: "Add the flag",
            model: { providerID: "p", id: "mid" },
            cost: 0.2,
            tokens: tokens(3000, 400),
            time: { updated: 11, busy: 11 },
          }),
        ],
        { defaults: new Map([["scout", "p/small"]]) },
      ),
    )
    expect(role(state, "scout")).toMatchObject({ state: "running", runs: 1, model: "p/small", modelSource: "default", cost: 0.01 })
    expect(role(state, "implementer")).toMatchObject({ state: "running", runs: 1, cost: 0.2, modelSource: "inherited" })
    expect(role(state, "scout").tokens).toMatchObject({ input: 200, output: 20, total: 220 })
    expect(role(state, "verifier").state).toBe("idle")
  })

  test("a configured model wins over the default and is reported as config", () => {
    const state = TeamState.build(
      input([], {
        agents: [{ id: "scout", model: { providerID: "mine", id: "m1" } }],
        defaults: new Map([["scout", "p/small"]]),
      }),
    )
    expect(role(state, "scout")).toMatchObject({ model: "mine/m1", modelSource: "config" })
  })

  test("the brain row is the session itself and the total adds every role", () => {
    const state = TeamState.build(
      input([session("ses_a", { agent: "scout", cost: 0.25, tokens: tokens(100), time: { updated: 2, busy: 1, idle: 2 }, outcome: "succeeded" })]),
    )
    expect(role(state, "molly")).toMatchObject({ kind: "brain", model: "p/big", cost: 0.5 })
    expect(state.total.cost).toBeCloseTo(0.75)
    expect(state.total.tokens.total).toBe(1100 + 100)
  })

  test("a role's state follows its newest finished run: a later success clears a failure", () => {
    const failed = session("ses_1", { agent: "implementer", time: { updated: 5, busy: 1, idle: 5 }, outcome: "failed" })
    const fixed = session("ses_2", { agent: "implementer", time: { updated: 9, busy: 6, idle: 9 }, outcome: "succeeded" })
    expect(role(TeamState.build(input([failed])), "implementer").state).toBe("failed")
    expect(role(TeamState.build(input([failed, fixed])), "implementer")).toMatchObject({ state: "done", runs: 2 })
    expect(role(TeamState.build(input([fixed, failed])), "implementer").state).toBe("done")
  })

  test("advisor calls are its runs; its verdict comes from the report", () => {
    const answer = session("ses_adv", {
      agent: "advisor",
      cost: 0.4,
      tokens: tokens(5000, 600),
      time: { updated: 7, busy: 3, idle: 7 },
      outcome: "succeeded",
    })
    const state = TeamState.build(
      input([answer], { reports: new Map([["ses_adv", "done: keep the queue, drop the retry\n\n- reasons"]]) }),
    )
    expect(state.advisor).toMatchObject({ calls: 1, state: "done", cost: 0.4 })
    expect(state.advisor.runs[0]).toMatchObject({ verdict: "done", note: "keep the queue, drop the retry" })
  })

  test("a report that breaks the contract has no verdict", () => {
    const child = session("ses_x", { agent: "scout", time: { updated: 2, busy: 1, idle: 2 }, outcome: "succeeded" })
    const state = TeamState.build(input([child], { reports: new Map([["ses_x", "I looked around and found it"]]) }))
    expect(role(state, "scout").children[0]).toMatchObject({ verdict: null, note: "" })
  })

  test("a child switched to another agent keeps the role it was spawned as", () => {
    const child = session("ses_sw", { agent: "implementer", time: { updated: 2, busy: 1, idle: 2 }, outcome: "succeeded" })
    const state = TeamState.build(input([child], { spawned: new Map([["ses_sw", "scout"]]) }))
    expect(role(state, "scout")).toMatchObject({ runs: 1, state: "done" })
    expect(role(state, "implementer").runs).toBe(0)
  })

  test("the advisor with no model is unavailable and never reports the brain's model", () => {
    const state = TeamState.build(input([]))
    expect(role(state, "advisor")).toMatchObject({ available: false, model: null, modelSource: "none" })
    expect(role(state, "scout")).toMatchObject({ available: true, modelSource: "inherited" })
    const withDefault = TeamState.build(input([], { defaults: new Map([["advisor", "openrouter/moonshotai/kimi-k3.1-pro"]]) }))
    expect(role(withDefault, "advisor")).toMatchObject({ available: true, modelSource: "default" })
  })

  test("children of unknown agents are ignored", () => {
    const state = TeamState.build(input([session("ses_g", { agent: "general" })]))
    expect(state.roles.reduce((sum, item) => sum + item.runs, 0)).toBe(0)
  })
})

describe("TeamState.build profile names", () => {
  test("a role carries its model's profile only when the caller asks for names", () => {
    const quiet = TeamState.build(input([]))
    expect(quiet.roles.every((item) => !("profile" in item))).toBe(true)
    const named = TeamState.build(
      input([], {
        defaults: new Map([["scout", "p/small"]]),
        profileFor: (model) => (model === "p/big" ? "Kimi K3" : null),
      }),
    )
    expect(role(named, "molly").profile).toBe("Kimi K3")
    expect(role(named, "scout").profile).toBeNull()
    // No model yet, so there is nothing to name.
    expect(role(named, "verifier").profile).toBeNull()
  })
})

describe("TeamState.lastReport", () => {
  test("takes the text of the last assistant message that has any", () => {
    expect(
      TeamState.lastReport([
        { type: "user", content: [{ type: "text", text: "task" }] },
        { type: "assistant", content: [{ type: "text", text: "done: first" }] },
        { type: "assistant", content: [{ type: "tool" }] },
        { type: "assistant", content: [{ type: "text", text: "partial: " }, { type: "text", text: "second" }] },
      ]),
    ).toBe("partial: \n\nsecond")
    expect(TeamState.lastReport([{ type: "user", content: [{ type: "text", text: "x" }] }])).toBeUndefined()
  })
})
