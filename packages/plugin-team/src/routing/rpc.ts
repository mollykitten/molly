export * as Routing from "./rpc.js"

import { Schema } from "effect"
import { Rpc } from "@opencode/schema/rpc"

export const Scope = Schema.Literals(["session", "day", "month"]).annotate({ identifier: "Routing.Scope" })
export const Level = Schema.Literals(["ok", "warn", "stop"]).annotate({ identifier: "Routing.Level" })

export const Cap = Schema.Struct({
  scope: Scope,
  /** The cap in config, in dollars. */
  cap: Schema.Finite,
  /** The cap now: raised once for every "Raise the cap once" the user gave in this window. */
  limit: Schema.Finite,
  spent: Schema.Finite,
  ratio: Schema.Finite,
  level: Level,
}).annotate({ identifier: "Routing.Cap" })
export type Cap = typeof Cap.Type

/** One routing decision that was not the default: a request served by another model, or a stop. */
export const Decision = Schema.Struct({
  at: Schema.Finite,
  kind: Schema.Literals(["title", "compaction", "generate", "escalation", "cap"]),
  /** The row the transcript shows, e.g. "Titled by openrouter/foo (routing rule)". */
  text: Schema.String,
  /** The model that served it or that was offered, as `providerID/modelID`. */
  model: Schema.NullOr(Schema.String),
  /** The session it applied to, which may be a subagent of the one asked about. */
  sessionID: Schema.String,
  outcome: Schema.Literals(["applied", "skipped", "offered", "accepted", "declined", "stopped", "raised"]),
}).annotate({ identifier: "Routing.Decision" })
export type Decision = typeof Decision.Type

export const Rule = Schema.Struct({
  kind: Schema.Literals(["title", "compaction", "generate"]),
  model: Schema.NullOr(Schema.String),
  /** `active`, `off` (switched off by a project) or `unset` (no model for this kind). */
  state: Schema.Literals(["active", "off", "unset"]),
}).annotate({ identifier: "Routing.Rule" })

export const Escalation = Schema.Struct({
  model: Schema.NullOr(Schema.String),
  judgeFailures: Schema.Finite,
  toolFailures: Schema.Finite,
  auto: Schema.Boolean,
  /** Where this session's streak stands now. */
  streak: Schema.Struct({ judge: Schema.Finite, tools: Schema.Finite }),
  /** The latest offer's state in this session, or `idle` when none was made since the user last spoke. */
  state: Schema.Literals(["idle", "offered", "accepted", "declined"]),
}).annotate({ identifier: "Routing.Escalation" })

/** What the header and the Team section show for one session. Config files are read again on every call. */
export const State = Schema.Struct({
  sessionID: Schema.String,
  /** False when no cap, rule or escalation is configured: the Team section then has nothing to say. */
  configured: Schema.Boolean,
  rules: Schema.Array(Rule),
  escalation: Escalation,
  caps: Schema.Array(Cap),
  level: Level,
  /** "$0.41 of $2": the header text when a cap is set, null otherwise. */
  header: Schema.NullOr(Schema.Struct({ scope: Scope, text: Schema.String, level: Level })),
  /** Spend of calls that belong to no session today (reviews, learn), already inside the day total. */
  backgroundToday: Schema.Finite,
  /** The latest decisions of this session and of the subagents under it, oldest first. */
  decisions: Schema.Array(Decision),
  /** Notes about files that could not be read, so a typo in a cap does not pass as "no cap". */
  warnings: Schema.Array(Schema.String),
}).annotate({ identifier: "Routing.State" })
export type State = typeof State.Type

export const Definition = Rpc.define({
  id: "molly.routing",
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
