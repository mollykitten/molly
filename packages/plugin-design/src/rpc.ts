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

/**
 * The Design plugin's RPC. The window reads the panel's `state` for a project directory and follows `opened`, which
 * the plugin publishes when the agent starts or takes over a canvas, so the panel can open and re-point itself.
 * The schemas are Standard Schemas too, so Promise clients can call it.
 */
export const Definition = Rpc.define({
  id: "molly.design",
  methods: {
    state: {
      input: Schema.toStandardSchemaV1(Schema.Struct({})),
      output: Schema.toStandardSchemaV1(State),
    },
  },
  events: {
    opened: {
      schema: Schema.toStandardSchemaV1(
        Schema.Struct({ directory: Schema.String, sessionID: Schema.optionalKey(Schema.String) }),
      ),
    },
  },
})
