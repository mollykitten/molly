export * as Subsessions from "./rpc.js"

import { Schema } from "effect"
import { Rpc } from "@opencode/schema/rpc"

/** A sub-session proposed by the parent on its own initiative: the card waits for the user, and nothing has started. */
export const Proposal = Schema.Struct({
  id: Schema.String,
  parentID: Schema.String,
  title: Schema.String,
  name: Schema.String,
  /** The brief, as the parent wrote it. */
  prompt: Schema.String,
  worktree: Schema.Boolean,
  context: Schema.Literals(["fresh", "fork"]),
  model: Schema.NullOr(Schema.String),
  created: Schema.Finite,
  /** When the card stops being offered. */
  expires: Schema.Finite,
}).annotate({ identifier: "Subsessions.Proposal" })
export type Proposal = typeof Proposal.Type

export const Started = Schema.Struct({ sessionID: Schema.String, name: Schema.String }).annotate({
  identifier: "Subsessions.Started",
})
export type Started = typeof Started.Type

const Fail = { failed: Schema.toStandardSchemaV1(Schema.Struct({ message: Schema.String })) }

/**
 * The sub-sessions plugin's RPC. The sidebar and the Inspector need no call of their own: a sub-session is a session,
 * with its status and its link in `metadata`. What the window cannot read from a session is the parent's proposals,
 * and answering one: `start` begins the session as the user's own click, `dismiss` drops the card.
 */
export const Definition = Rpc.define({
  id: "molly.subsessions",
  methods: {
    proposals: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Array(Proposal)),
      errors: {},
    },
    start: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ proposalID: Schema.String })),
      output: Schema.toStandardSchemaV1(Started),
      errors: Fail,
    },
    dismiss: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ proposalID: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({})),
      errors: {},
    },
  },
  events: {
    changed: {
      schema: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
    },
  },
})
