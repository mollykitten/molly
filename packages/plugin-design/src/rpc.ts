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

/** One artboard of an export, with the self-contained document the desktop renders (`canvas/src/export.js`). */
export const ExportBoard = Schema.Struct({
  /** The artboard's file, its key in canvas.json. */
  key: Schema.String,
  title: Schema.String,
  /** Size in CSS pixels. */
  width: Schema.Number,
  height: Schema.Number,
  paper: Schema.optionalKey(Schema.Literals(["a4", "letter"])),
  /** A printed artboard of running text over several pages. */
  flow: Schema.Boolean,
  html: Schema.String,
}).annotate({ identifier: "Design.ExportBoard" })
export type ExportBoard = typeof ExportBoard.Type

/** What the window needs to export the panel's canvas. `issues` is set, and the rest empty, when the canvas cannot be exported. */
export const ExportPlan = Schema.Struct({
  title: Schema.String,
  boards: Schema.Array(ExportBoard),
  /** The static viewer: every artboard in one HTML file that opens offline. Only when asked for. */
  viewer: Schema.optionalKey(Schema.String),
  issues: Schema.Array(Schema.String),
}).annotate({ identifier: "Design.ExportPlan" })
export type ExportPlan = typeof ExportPlan.Type

/** A picture the agent asked for with `design_export`, which a desktop window renders. */
export const RenderJob = Schema.Struct({
  format: Schema.Literals(["png", "pdf"]),
  scale: Schema.Number,
  transparent: Schema.Boolean,
  board: ExportBoard,
}).annotate({ identifier: "Design.RenderJob" })
export type RenderJob = typeof RenderJob.Type

/** The largest rendered file a window may send back, in base64 characters (about 24 MB of bytes). */
export const MAX_RENDER_BASE64 = 32 * 1024 * 1024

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
    /** The panel canvas's artboards for an export, each with its render document, and the static viewer when `html`. */
    export: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({
          boards: Schema.optionalKey(Schema.Array(Schema.String)),
          html: Schema.optionalKey(Schema.Boolean),
        }),
      ),
      output: Schema.toStandardSchemaV1(ExportPlan),
    },
    /** Takes a render job `render` announced. Only the first window to ask gets it; the others get null. */
    job: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ requestID: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.NullOr(RenderJob)),
    },
    /** The window's answer to a job it took: the file as base64, or why it could not render. */
    rendered: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({
          requestID: Schema.String,
          data: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(MAX_RENDER_BASE64))),
          /** The device pixels per CSS pixel the PNG got, which a very large artboard lowers. */
          scale: Schema.optionalKey(Schema.Number),
          /** Errors the artboard showed while it rendered. */
          errors: Schema.optionalKey(Schema.Array(Schema.String)),
          error: Schema.optionalKey(Schema.String),
        }),
      ),
      output: Schema.toStandardSchemaV1(Schema.Struct({ accepted: Schema.Boolean })),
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
    /** The agent asked for a picture of an artboard: a desktop window takes the job with `job` and answers with `rendered`. */
    render: {
      schema: Schema.toStandardSchemaV1(
        Schema.Struct({
          directory: Schema.String,
          requestID: Schema.String,
          sessionID: Schema.optionalKey(Schema.String),
        }),
      ),
    },
  },
})
