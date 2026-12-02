export * as Learn from "./rpc.js"

import { Schema } from "effect"
import { Rpc } from "@opencode/schema/rpc"

/** A staged candidate the user has not decided yet: what the window shows as one approval card. */
export const Candidate = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  kind: Schema.Literals(["create", "patch"]),
  /** The skill's one-line description from the SKILL.md the candidate would write. */
  summary: Schema.String,
  /** The whole SKILL.md the candidate would write: what the user is asked to accept. */
  content: Schema.String,
  /** The general lesson, in the proposer's words. */
  why: Schema.String,
  /** Who wrote the text: the session review, or the assistant (a proposal or an explicit request it could not confirm). */
  source: Schema.Literals(["review", "assistant"]),
  /** Risk flags from the scan and lint errors. A candidate with flags is read, not approved on sight. */
  flags: Schema.Array(Schema.String),
  created: Schema.Finite,
}).annotate({ identifier: "Learn.Candidate" })
export type Candidate = typeof Candidate.Type

/** One change to the learned skills made today, as the ledger records it. */
export const Learned = Schema.Struct({
  entry: Schema.String,
  name: Schema.String,
  action: Schema.Literals(["create", "patch", "delete"]),
  /** The one-line description of the skill (for a create or patch), when known. */
  summary: Schema.String,
  ts: Schema.Finite,
  /** The ledger entry can still be undone: it is the newest of its skill and nothing has rolled it back. */
  undoable: Schema.Boolean,
  /** A rollback has undone this entry. */
  undone: Schema.Boolean,
}).annotate({ identifier: "Learn.Learned" })
export type Learned = typeof Learned.Type

export const State = Schema.Struct({
  /** Staged candidates that came from this session. */
  staged: Schema.Array(Candidate),
  /** Today's changes to the learned skills, newest first. */
  today: Schema.Array(Learned),
}).annotate({ identifier: "Learn.State" })
export type State = typeof State.Type

export const Decision = Schema.Literals(["approve", "reject"]).annotate({ identifier: "Learn.Decision" })
export type Decision = typeof Decision.Type

const Refused = Schema.toStandardSchemaV1(Schema.Struct({}))

/**
 * The learner's RPC. The window reads `state` for a session and follows `changed`. `decide` and `undo` call the same
 * engine functions as `/learn approve`, `/learn reject` and `/learn rollback`, with the same refusals (a locked skill, a
 * candidate that went stale), reported as the typed error `refused` with the engine's message.
 */
export const Definition = Rpc.define({
  id: "molly.learn",
  methods: {
    state: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(State),
      errors: { unavailable: Refused },
    },
    decide: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String, decision: Decision })),
      output: Schema.toStandardSchemaV1(Schema.Struct({})),
      errors: { refused: Refused },
    },
    undo: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ entry: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({})),
      errors: { refused: Refused },
    },
  },
  events: {
    changed: { schema: Schema.toStandardSchemaV1(Schema.Struct({})) },
  },
})
