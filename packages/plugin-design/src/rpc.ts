export * as Design from "./rpc.js"

import { Schema } from "effect"
import { Rpc } from "@opencode/schema/rpc"

/** What the Design panel shows for a project directory. */
export const State = Schema.Struct({
  /** The live viewer page, with its token. Valid until the server restarts. */
  viewerUrl: Schema.String,
  /** The canvas folder the viewer serves; null for the demo board. */
  root: Schema.NullOr(Schema.String),
  /** The viewer shows the packaged demo board because the project has no canvas yet. */
  demo: Schema.Boolean,
}).annotate({ identifier: "Design.State" })
export type State = typeof State.Type

/** One comment the user sent from the viewer, as the chat composer takes it: a note chip (see `composerNote` in the canvas). */
export const Note = Schema.Struct({
  commentID: Schema.String,
  label: Schema.String,
  subject: Schema.String,
  comment: Schema.String,
}).annotate({ identifier: "Design.Note" })
export type Note = typeof Note.Type

/** One comment of the panel's canvas, for the comment column. */
export const Thread = Schema.Struct({
  id: Schema.String,
  /** The number on the pin, counted from the oldest comment. */
  pin: Schema.Number,
  /** "local": the user wrote it here. "imported": it came with the folder and is not the user's request. */
  source: Schema.Literals(["local", "imported"]),
  status: Schema.Literals(["open", "sent", "resolved"]),
  createdAt: Schema.String,
  text: Schema.String,
  reply: Schema.optionalKey(Schema.String),
  replyAuthor: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "Design.Thread" })
export type Thread = typeof Thread.Type

/**
 * The Design plugin's RPC. The window reads the panel's `state` for a project directory and follows `opened`, which
 * the plugin publishes when the agent starts or takes over a canvas, so the panel can open and re-point itself. The
 * viewer's "Send to agent" arrives as `comments`: the window puts each one in the chat composer as a note chip, and the
 * user sends it.
 * The schemas are Standard Schemas too, so Promise clients can call it.
 */
export const Definition = Rpc.define({
  id: "molly.design",
  methods: {
    /** The comments of the canvas the panel shows. */
    comments: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(Schema.Struct({ items: Schema.Array(Thread) })),
    },
    /** Puts these comments in the chat composer as note chips, as the viewer's "Send to agent" does. */
    send: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ ids: Schema.Array(Schema.String) })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ queued: Schema.Number })),
    },
    /** Deletes a comment. */
    remove: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ removed: Schema.Boolean })),
    },
    state: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(State),
    },
  },
  events: {
    comments: {
      schema: Schema.toStandardSchemaV1(
        Schema.Struct({
          directory: Schema.String,
          sessionID: Schema.optionalKey(Schema.String),
          notes: Schema.Array(Note),
        }),
      ),
    },
    opened: {
      schema: Schema.toStandardSchemaV1(
        Schema.Struct({ directory: Schema.String, sessionID: Schema.optionalKey(Schema.String) }),
      ),
    },
  },
})
