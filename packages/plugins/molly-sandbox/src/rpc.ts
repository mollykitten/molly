export * as Sandbox from "./rpc.js"

import { Rpc } from "@opencode/schema/rpc"
import { Schema } from "effect"

export const Mode = Schema.Literals(["off", "ask", "on"]).annotate({ identifier: "Sandbox.Mode" })
export type Mode = typeof Mode.Type

/**
 * What the user chose for a session, as in Claude Code: `manual` asks by the rules, `acceptEdits` lets file changes inside
 * the session's folders through, `plan` only reads (the agent submits a plan and the user approves it), `auto` has a model answer the questions, `bypass` asks nothing. The sandbox and the
 * classifier's deny rules hold in every one.
 */
export const PermissionMode = Schema.Literals(["manual", "acceptEdits", "plan", "auto", "bypass"]).annotate({ identifier: "Sandbox.PermissionMode" })
export type PermissionMode = typeof PermissionMode.Type

/** How shell commands of one session run, and the permission mode the session is in. */
export const Status = Schema.Struct({ mode: Mode, network: Schema.Boolean, permissionMode: PermissionMode }).annotate({ identifier: "Sandbox.Status" })
export type Status = typeof Status.Type

/**
 * The sandbox plugin's RPC. `status` reads: the window shows the resolved sandbox mode and the permission mode in the
 * session header and the composer. `setPermissionMode` is the only way a session's permission mode changes, and only the
 * window calls it: it is a plugin RPC route, which Code Mode's route allowlist does not include and an agent's shell cannot
 * authenticate to (docs/molly/security-boundary.md). The sandbox mode itself is changed in `$MOLLY_HOME/sandbox/config.json`.
 */
export const Definition = Rpc.define({
  id: "molly.sandbox",
  methods: {
    status: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(Status),
      errors: { notFound: Schema.toStandardSchemaV1(Schema.Struct({})) },
    },
    setPermissionMode: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String, mode: PermissionMode })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ permissionMode: PermissionMode })),
      errors: { notFound: Schema.toStandardSchemaV1(Schema.Struct({})), invalid: Schema.toStandardSchemaV1(Schema.Struct({})) },
    },
  },
  events: {},
})
