export * as Team from "./rpc.js"

import { Schema } from "effect"
import { Rpc } from "@opencode/schema/rpc"

export const RoleState = Schema.Literals(["idle", "running", "done", "failed"]).annotate({ identifier: "Team.RoleState" })
export type RoleState = typeof RoleState.Type

export const Tokens = Schema.Struct({
  input: Schema.Finite,
  output: Schema.Finite,
  reasoning: Schema.Finite,
  cacheRead: Schema.Finite,
  cacheWrite: Schema.Finite,
  total: Schema.Finite,
}).annotate({ identifier: "Team.Tokens" })
export type Tokens = typeof Tokens.Type

export const Spend = Schema.Struct({ cost: Schema.Finite, tokens: Tokens }).annotate({ identifier: "Team.Spend" })
export type Spend = typeof Spend.Type

/** One run of a role: a child session of the brain's session. */
export const Run = Schema.Struct({
  sessionID: Schema.String,
  title: Schema.String,
  state: RoleState,
  model: Schema.NullOr(Schema.String),
  /** The verdict on the first line of the run's last report, when it follows the report contract. */
  verdict: Schema.NullOr(Schema.Literals(["done", "partial", "stop"])),
  /** What follows the verdict on that line: what is missing, or the question. */
  note: Schema.String,
  cost: Schema.Finite,
  /**
   * The run's model works on a plan with no per-token price, so no money amount is shown for it. The server always sets
   * it; a client reading an older server treats a missing field as false.
   */
  plan: Schema.optionalKey(Schema.Boolean),
  tokens: Tokens,
  updated: Schema.Finite,
}).annotate({ identifier: "Team.Run" })
export type Run = typeof Run.Type

export const Role = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.String,
  kind: Schema.Literals(["brain", "role", "advisor"]),
  readOnly: Schema.Boolean,
  /** The model the role runs on, as `providerID/modelID`; null while it inherits the session's model. */
  model: Schema.NullOr(Schema.String),
  /**
   * The name of the model profile that applies to the role's model (see docs/molly/model-profiles.md). Null when the
   * model has none or profiles are off; absent unless the user turned `showProfile` on, so the panel stays quiet.
   */
  profile: Schema.optionalKey(Schema.NullOr(Schema.String)),
  /** Where the model comes from: the user's config, a built-in default, the parent session, or nowhere (the advisor with no model). */
  modelSource: Schema.Literals(["config", "default", "inherited", "none"]),
  /** False for the advisor while no model is available for it: a call is refused and the brain is told. */
  available: Schema.Boolean,
  state: RoleState,
  runs: Schema.Finite,
  cost: Schema.Finite,
  /**
   * The role's model works on a plan with no per-token price, so no money amount is shown for it: any of its runs when
   * it has some, else the model it would run on (the session's, when it inherits). Missing from an older server: false.
   */
  plan: Schema.optionalKey(Schema.Boolean),
  tokens: Tokens,
  children: Schema.Array(Run),
}).annotate({ identifier: "Team.Role" })
export type Role = typeof Role.Type

/** What the Team panel shows for one session of the brain. */
export const State = Schema.Struct({
  sessionID: Schema.String,
  /** The agent of the session itself; the brain when it is `molly`. */
  agent: Schema.NullOr(Schema.String),
  roles: Schema.Array(Role),
  advisor: Schema.Struct({
    calls: Schema.Finite,
    state: RoleState,
    cost: Schema.Finite,
    tokens: Tokens,
    runs: Schema.Array(Run),
  }),
  /** The brain's own spend plus every role's: what the whole session cost. */
  total: Schema.Struct({
    ...Spend.fields,
    /** Part of the spend (the brain's or a run's) is on a plan with no per-token price, so `cost` leaves it out. Missing from an older server: false. */
    plan: Schema.optionalKey(Schema.Boolean),
  }),
}).annotate({ identifier: "Team.State" })
export type State = typeof State.Type

/**
 * The Team plugin's RPC. The window reads `state` for a session of the brain and follows `changed`, which the plugin
 * publishes when one of that session's subagents starts, finishes or fails, so the panel re-reads without polling.
 * The schemas are Standard Schemas too, so Promise clients can call it.
 */
export const Definition = Rpc.define({
  id: "molly.team",
  methods: {
    state: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(State),
      errors: { notFound: Schema.toStandardSchemaV1(Schema.Struct({})) },
    },
  },
  events: {
    changed: {
      schema: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
    },
  },
})
