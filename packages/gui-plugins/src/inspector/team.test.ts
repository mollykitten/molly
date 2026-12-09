import { describe, expect, test } from "bun:test"
import type { Team } from "@molly/plugin-team/rpc"
import { teamRows } from "./team"

const tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 }

const role = (input: Partial<Team.Role> & Pick<Team.Role, "id" | "kind">): Team.Role => ({
  name: input.id,
  description: "",
  readOnly: false,
  model: null,
  modelSource: "inherited",
  available: true,
  state: "idle",
  runs: 0,
  cost: 0,
  plan: false,
  tokens,
  children: [],
  ...input,
})

const state = (roles: Team.Role[], advisor: Partial<Team.State["advisor"]> = {}, agent: string | null = "molly"): Team.State => ({
  sessionID: "ses_1",
  agent,
  roles,
  advisor: { calls: 0, state: "idle", cost: 0, tokens, runs: [], ...advisor },
  total: { cost: 0, plan: false, tokens },
})

describe("teamRows", () => {
  test("shows the brain, roles that ran and the advisor, and leaves idle roles out", () => {
    const rows = teamRows(
      state([
        role({ id: "molly", kind: "brain", model: "anthropic/claude-opus-5-5" }),
        role({ id: "scout", kind: "role", state: "done", runs: 1, model: "anthropic/claude-haiku-5-5" }),
        role({ id: "verifier", kind: "role" }),
        role({ id: "advisor", kind: "advisor", model: "openrouter/moonshotai/kimi-k3.1-pro" }),
      ]),
    )

    expect(rows.map((row) => [row.role, row.name, row.word])).toEqual([
      ["molly", "claude-opus-5-5", "ready"],
      ["scout", "claude-haiku-5-5", "done"],
      ["advisor", "kimi-k3.1-pro", "notCalled"],
    ])
  })

  test("a running role is working and a failed one failed", () => {
    const rows = teamRows(
      state([
        role({ id: "implementer", kind: "role", state: "running", runs: 1 }),
        role({ id: "verifier", kind: "role", state: "failed", runs: 1 }),
      ]),
    )

    expect(rows.map((row) => row.word)).toEqual(["working", "failed"])
  })

  test("an advisor with no model says so, and one that answered is done", () => {
    expect(teamRows(state([role({ id: "advisor", kind: "advisor", available: false })]))[0]?.word).toBe("unavailable")
    expect(
      teamRows(state([role({ id: "advisor", kind: "advisor" })], { calls: 1, state: "done" }))[0]?.word,
    ).toBe("done")
  })

  test("an ordinary session where nobody was called has no team section", () => {
    const roles = [role({ id: "build", kind: "brain" }), role({ id: "advisor", kind: "advisor" })]

    expect(teamRows(state(roles, {}, "build"))).toEqual([])
    expect(teamRows(state([...roles, role({ id: "scout", kind: "role", state: "done", runs: 1 })], {}, "build"))).not.toEqual([])
  })
})
