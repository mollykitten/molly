export * as Sandbox from "./rpc.js"

import { Rpc } from "@opencode/schema/rpc"
import { Schema } from "effect"

export const Mode = Schema.Literals(["off", "ask", "on"]).annotate({ identifier: "Sandbox.Mode" })
export type Mode = typeof Mode.Type

/** How shell commands of one session run: the resolved mode for its agent, and whether they may reach the network. */
export const Status = Schema.Struct({ mode: Mode, network: Schema.Boolean }).annotate({ identifier: "Sandbox.Status" })
export type Status = typeof Status.Type

/**
 * The sandbox plugin's RPC. It only reads: the window shows the resolved mode in the session header. The mode itself is
 * changed in `$MOLLY_HOME/sandbox/config.json`, which the plugin re-reads on every command; nothing here writes it.
 */
export const Definition = Rpc.define({
  id: "molly.sandbox",
  methods: {
    status: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(Status),
      errors: { notFound: Schema.toStandardSchemaV1(Schema.Struct({})) },
    },
  },
  events: {},
})
