export * as MollyExtensions from "./molly-extensions.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * The RPC behind molly's Settings > Extensions page (MCP servers, plugins and skills). The server side lives in
 * `packages/core/src/plugin/molly/extensions.ts`.
 *
 * It never returns a secret. A server's header and environment values are written by the page and read only by the
 * server that starts it; the answer carries their names. Editing a secret means typing it again. The user's own servers
 * and the on/off switches are kept in `$MOLLY_HOME/mcp` and `$MOLLY_HOME/extensions`, files an agent may not write.
 *
 * A project's MCP servers (`opencode.json` in the repository) never start by themselves. They wait until the user
 * approves the exact set the page showed (`approveProject` sends its hash back, like `trustProfile`); any edit to the
 * file asks again.
 */

/** Where a server's definition comes from: the user's config files, the project's, molly's own store, or a live add. */
export const McpScope = Schema.Literals(["global", "project", "molly", "runtime"]).annotate({
  identifier: "MollyExtensions.McpScope",
})
export type McpScope = typeof McpScope.Type

export const McpState = Schema.Literals(["connected", "pending", "disabled", "failed", "needs_auth", "waiting"]).annotate({
  identifier: "MollyExtensions.McpState",
})
export type McpState = typeof McpState.Type

export const McpTool = Schema.Struct({ name: Schema.String, description: Schema.optionalKey(Schema.String) }).annotate({
  identifier: "MollyExtensions.McpTool",
})

export const McpRow = Schema.Struct({
  name: Schema.String,
  /** `waiting` is a project server the user has not approved: it is not running and nothing connects it. */
  state: McpState,
  /** Why it failed or needs a sign-in. Never carries a header or environment value. */
  error: Schema.optionalKey(Schema.String),
  /** `unknown` for a server added while running, whose definition the page does not have. */
  transport: Schema.Literals(["stdio", "http", "unknown"]),
  /** The command line (values after `--token`, `--key`, `--password`, `--secret` and `NAME=value` hidden), or the URL with its credentials and query removed. */
  target: Schema.String,
  /** How many argument values `target` shows as bullets (secret-looking ones). Absent when none. */
  hiddenValues: Schema.optionalKey(Schema.Number),
  headerNames: Schema.Array(Schema.String),
  envNames: Schema.Array(Schema.String),
  scope: McpScope,
  /** The file the definition is in, home as `~`; `runtime` has none. */
  source: Schema.optionalKey(Schema.String),
  /** The first tools the server lists, and how many it lists in all. */
  tools: Schema.Array(McpTool),
  toolTotal: Schema.Number,
  title: Schema.optionalKey(Schema.String),
  /** The user set it off in Settings (kept across restarts). */
  switchedOff: Schema.Boolean,
  /** Only the user's own servers (the molly store) can be edited and removed here; a config file is edited by hand. */
  editable: Schema.Boolean,
}).annotate({ identifier: "MollyExtensions.McpRow" })
export type McpRow = typeof McpRow.Type

export const ApprovalState = Schema.Literals(["none", "unapproved", "changed", "trusted"]).annotate({
  identifier: "MollyExtensions.ApprovalState",
})
export type ApprovalState = typeof ApprovalState.Type

/** What a project's server would run, for the card that asks for the approval. Names of headers and variables, never values. */
export const ApprovalServer = Schema.Struct({
  name: Schema.String,
  transport: Schema.Literals(["stdio", "http"]),
  /** The command exactly as the project writes it (the user decides on it, so nothing is hidden), or the URL without credentials and query. */
  target: Schema.String,
  headerNames: Schema.Array(Schema.String),
  envNames: Schema.Array(Schema.String),
  /** The project config file that defines it, home as `~`. */
  file: Schema.optionalKey(Schema.String),
  /** The file where a server of the same name that this one would replace is defined (yours, or another config file). */
  replaces: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyExtensions.ApprovalServer" })
export type ApprovalServer = typeof ApprovalServer.Type

export const Approval = Schema.Struct({
  /** `none` when the project defines no MCP server. */
  state: ApprovalState,
  /** SHA-256 of the project's server definitions as read. `approveProject` must send it back. */
  hash: Schema.optionalKey(Schema.String),
  /** The project's config files that define servers, home as `~`. */
  files: Schema.Array(Schema.String),
  /** Every server the project defines, as it would run once approved. */
  servers: Schema.Array(ApprovalServer),
}).annotate({ identifier: "MollyExtensions.Approval" })
export type Approval = typeof Approval.Type

export const PluginRow = Schema.Struct({
  id: Schema.String,
  source: Schema.Literals(["builtin", "package", "local", "sdk"]),
  /** The package name or the path, when the plugin has one. */
  target: Schema.optionalKey(Schema.String),
  state: Schema.Literals(["active", "failed", "off"]),
  error: Schema.optionalKey(Schema.String),
  /** Built-in plugins that enforce safety (the sandbox, policy) cannot be switched off. */
  locked: Schema.Boolean,
}).annotate({ identifier: "MollyExtensions.PluginRow" })
export type PluginRow = typeof PluginRow.Type

export const SkillScope = Schema.Literals(["global", "project", "builtin", "remote"]).annotate({
  identifier: "MollyExtensions.SkillScope",
})
export type SkillScope = typeof SkillScope.Type

export const SkillRow = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  description: Schema.optionalKey(Schema.String),
  scope: SkillScope,
  /** `SKILL.md`, home as `~`; a built-in or remote skill has a `skill://` address instead. */
  path: Schema.String,
  /** The file the editor opens; absent for a skill that is not a file on this machine. */
  file: Schema.optionalKey(Schema.String),
  enabled: Schema.Boolean,
  /** False when another skill with the same id is loaded instead of this one. */
  wins: Schema.Boolean,
  /** The path of the skill that wins over this one. */
  shadowedBy: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyExtensions.SkillRow" })
export type SkillRow = typeof SkillRow.Type

/** A file of the user's own that could not be read whole. The page shows it; nothing writes over it until the user starts over. */
export const Problem = Schema.Struct({
  file: Schema.Literals(["servers", "disabled"]),
  message: Schema.String,
  /** The whole file is unreadable, so writes to it are refused until it is moved aside (`repairStore`). */
  damaged: Schema.Boolean,
}).annotate({ identifier: "MollyExtensions.Problem" })
export type Problem = typeof Problem.Type

/** What an extension is: a skill folder or an agent file in `$MOLLY_HOME`, or a server the user keeps in `servers.json`. */
export const IntegrityKind = Schema.Literals(["skill", "agent", "mcp"]).annotate({ identifier: "MollyExtensions.IntegrityKind" })
export type IntegrityKind = typeof IntegrityKind.Type

/**
 * `approved`: the content is the one the user approved. `changed`: it was approved and its content is different now, so it
 * is not loaded. `new`: it was never approved (put there by hand after the first start), so it is not loaded either.
 */
export const IntegrityState = Schema.Literals(["approved", "changed", "new"]).annotate({ identifier: "MollyExtensions.IntegrityState" })
export type IntegrityState = typeof IntegrityState.Type

/** How the approval was given: through an import, by saving a server on the page, by reviewing it here, or when this check first ran. */
export const IntegrityHow = Schema.Literals(["import", "page", "review", "adopted"]).annotate({ identifier: "MollyExtensions.IntegrityHow" })
export type IntegrityHow = typeof IntegrityHow.Type

/**
 * Why an extension is held, when "changed" or "not approved" does not say it all. `registry`: the file with the approvals
 * is damaged or gone, so nothing counts as approved until each item is reviewed. `link`: a skill holds a symbolic link
 * that leaves its folder (or loops), so its content cannot be pinned. `path`: two of a skill's files have one name once
 * it is normalized. `keyUnavailable`: the key the server fingerprints are made with cannot be read or created.
 * `keyChanged`: that key is not the one the approvals were made with, so every server differs. The first three after
 * `registry` cannot be approved from the page; the rest can.
 */
export const IntegrityReason = Schema.Literals(["registry", "link", "path", "keyUnavailable", "keyChanged"]).annotate({
  identifier: "MollyExtensions.IntegrityReason",
})
export type IntegrityReason = typeof IntegrityReason.Type

/** One extension and whether it is the one the user approved. Digests are shortened (12 hex characters); the full one stays on the server. */
export const IntegrityRow = Schema.Struct({
  kind: IntegrityKind,
  id: Schema.String,
  state: IntegrityState,
  /** Of the content that is there now. */
  digest: Schema.String,
  /** Of the content that was approved; absent for `new`. */
  approvedDigest: Schema.optionalKey(Schema.String),
  approvedAt: Schema.optionalKey(Schema.Number),
  how: Schema.optionalKey(IntegrityHow),
  reason: Schema.optionalKey(IntegrityReason),
}).annotate({ identifier: "MollyExtensions.IntegrityRow" })
export type IntegrityRow = typeof IntegrityRow.Type

/**
 * One part of an extension that differs from what was approved. A skill's or an agent's part is a file path. A server's part
 * is `command`, `cwd`, `url`, `options`, `oauth`, `env:NAME` or `header:NAME`: its value is never carried, only that it differs.
 */
export const IntegrityChange = Schema.Struct({
  part: Schema.String,
  change: Schema.Literals(["added", "removed", "changed"]),
}).annotate({ identifier: "MollyExtensions.IntegrityChange" })
export type IntegrityChange = typeof IntegrityChange.Type

/** What the card for "Review and approve" shows. `digest` is the full one the approval must send back. */
export const IntegrityReview = Schema.Struct({
  kind: IntegrityKind,
  id: Schema.String,
  state: IntegrityState,
  digest: Schema.String,
  approvedDigest: Schema.optionalKey(Schema.String),
  approvedAt: Schema.optionalKey(Schema.Number),
  how: Schema.optionalKey(IntegrityHow),
  changes: Schema.Array(IntegrityChange),
  /** A server's command or address as the page prints it (secret-looking values hidden). */
  target: Schema.optionalKey(Schema.String),
  reason: Schema.optionalKey(IntegrityReason),
}).annotate({ identifier: "MollyExtensions.IntegrityReview" })
export type IntegrityReview = typeof IntegrityReview.Type

export const Overview = Schema.Struct({
  /** The project the call is for. */
  directory: Schema.String,
  mcp: Schema.Array(McpRow),
  approval: Approval,
  /** Plugins switched off in Settings; they stay off after a restart and are listed here because the server's own list omits them. */
  pluginsOff: Schema.Array(Schema.String),
  /** Plugin ids that cannot be switched off. */
  pluginsLocked: Schema.Array(Schema.String),
  skills: Schema.Array(SkillRow),
  /** The skills, agents and servers kept in `$MOLLY_HOME`, each against the content the user approved. */
  integrity: Schema.Array(IntegrityRow),
  problems: Schema.Array(Problem),
  /** The absolute `$MOLLY_HOME` on the server, so a local window can open files the page names. */
  home: Schema.String,
}).annotate({ identifier: "MollyExtensions.Overview" })
export type Overview = typeof Overview.Type

/** A server the user adds: a command to run, or a URL. Header and environment values are written, never read back. */
export const McpInput = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("stdio"),
    command: Schema.String,
    args: Schema.Array(Schema.String),
    env: Schema.Record(Schema.String, Schema.String),
  }),
  Schema.Struct({
    type: Schema.Literal("http"),
    url: Schema.String,
    headers: Schema.Record(Schema.String, Schema.String),
  }),
]).annotate({ identifier: "MollyExtensions.McpInput" })
export type McpInput = typeof McpInput.Type

/** A value the person types on a settings card (`molly_settings`): an MCP server's environment variable or header. */
export const SettingsField = Schema.Struct({
  name: Schema.String,
  kind: Schema.Literals(["env", "header"]),
  /** The server has a value for it now: left empty, that value stays. It is never sent back to be shown. */
  keep: Schema.Boolean,
}).annotate({ identifier: "MollyExtensions.SettingsField" })
export type SettingsField = typeof SettingsField.Type

/** A server on a settings card: the whole command or the address, the values that are not secrets, and the fields to fill. */
export const SettingsServer = Schema.Struct({
  transport: Schema.Literals(["stdio", "http"]),
  target: Schema.String,
  values: Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
  fields: Schema.Array(SettingsField),
  /** For a change of a server that is there: its command or address now, with what looks like a secret hidden. */
  previousTarget: Schema.optionalKey(Schema.String),
  /** Names of stored values the change does not mention: they stay as they are. Names only, a value is never shown. */
  kept: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Names of stored values the change deletes: asked for by name, or not carried to a new command or address. */
  removed: Schema.optionalKey(Schema.Array(Schema.String)),
}).annotate({ identifier: "MollyExtensions.SettingsServer" })
export type SettingsServer = typeof SettingsServer.Type

export const SettingsChange = Schema.Literals([
  "mcp_save",
  "mcp_remove",
  "mcp_enable",
  "skill_enable",
  "plugin_enable",
  "skill_save",
  "agent_save",
  "instructions_save",
]).annotate({ identifier: "MollyExtensions.SettingsChange" })
export type SettingsChange = typeof SettingsChange.Type

/** What a settings card shows: one change to Molly's own settings, as it would be written. */
export const SettingsCardBody = Schema.Struct({
  change: SettingsChange,
  /** The server, skill, role or plugin it is about (checked against the names Settings allows), or `AGENTS.md`. */
  subject: Schema.String,
  /** True when it adds something new rather than changing what is there. */
  creates: Schema.Boolean,
  /** For a switch: on or off. */
  enabled: Schema.optionalKey(Schema.Boolean),
  server: Schema.optionalKey(SettingsServer),
  /** For a text (a skill, a role, the global instructions): the text now ("" when new) and the text it would be. */
  before: Schema.optionalKey(Schema.String),
  after: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyExtensions.SettingsCardBody" })
export type SettingsCardBody = typeof SettingsCardBody.Type

/**
 * The card of a `molly_settings` proposal, in the permission request's `metadata.settings`. `id` and `hash` go back with
 * `settingsApply`: the change is written by that call, never by the answer to the permission request alone.
 */
export const SettingsCard = Schema.Struct({
  ...SettingsCardBody.fields,
  id: Schema.String,
  hash: Schema.String,
}).annotate({ identifier: "MollyExtensions.SettingsCard" })
export type SettingsCard = typeof SettingsCard.Type

const Empty = Schema.Struct({})
const invalid = { invalid: Schema.toStandardSchemaV1(Schema.Struct({ reason: Schema.String })) }

export const Definition = Rpc.define({
  id: "molly.extensions",
  methods: {
    /** Everything the page shows, for the project of the call's location. */
    overview: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(Overview),
    },
    /** Adds or replaces one of the user's own servers (`$MOLLY_HOME/mcp/servers.json`) and connects it. */
    mcpSave: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String, server: McpInput })),
      output: Schema.toStandardSchemaV1(Overview),
      errors: {
        ...invalid,
        /**
         * The server was saved and connects only once reviewed: its content cannot be pinned (`keyUnavailable`, or another
         * of the reasons on the review card), so the save did not approve it. The page looks again after this.
         */
        blocked: Schema.toStandardSchemaV1(Schema.Struct({ reason: IntegrityReason })),
      },
    },
    /** Removes one of the user's own servers. A server from a config file is not removed here. */
    mcpRemove: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String })),
      output: Schema.toStandardSchemaV1(Overview),
      errors: invalid,
    },
    /** Switches a server on or off, kept across restarts, for any server by name. */
    mcpSetEnabled: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String, enabled: Schema.Boolean })),
      output: Schema.toStandardSchemaV1(Overview),
      errors: invalid,
    },
    /** Disconnects a server and connects it again. */
    mcpRestart: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String })),
      output: Schema.toStandardSchemaV1(Overview),
      errors: invalid,
    },
    /**
     * Approves the project's MCP servers as the page showed them. `stale` when the files changed since: nothing is
     * written then. The only way to approve; there is no command and no agent tool for it.
     */
    approveProject: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ hash: Schema.String })),
      output: Schema.toStandardSchemaV1(Overview),
      errors: {
        stale: Schema.toStandardSchemaV1(Schema.Struct({})),
        missing: Schema.toStandardSchemaV1(Schema.Struct({})),
      },
    },
    /**
     * What differs between an extension's content now and the content the user approved: the parts, never a value. `unknown`
     * when there is no such extension in `$MOLLY_HOME`.
     */
    integrityReview: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ kind: IntegrityKind, id: Schema.String })),
      output: Schema.toStandardSchemaV1(IntegrityReview),
      errors: { unknown: Schema.toStandardSchemaV1(Schema.Struct({})) },
    },
    /**
     * Approves an extension as the card showed it: the full digest of the review comes back. `stale` when the content changed
     * since, nothing is written then. Like `approveProject` it is the only way (no command, no agent tool), and it loads the
     * extension at once.
     */
    integrityApprove: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ kind: IntegrityKind, id: Schema.String, digest: Schema.String })),
      output: Schema.toStandardSchemaV1(Overview),
      errors: {
        stale: Schema.toStandardSchemaV1(Schema.Struct({})),
        unknown: Schema.toStandardSchemaV1(Schema.Struct({})),
        /** Its content cannot be pinned (`link`, `path`, `keyUnavailable`), so there is nothing to approve. */
        blocked: Schema.toStandardSchemaV1(Schema.Struct({})),
      },
    },
    /** Switches a plugin on or off. It applies when the server starts next. */
    pluginSetEnabled: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String, enabled: Schema.Boolean })),
      output: Schema.toStandardSchemaV1(Overview),
      errors: invalid,
    },
    /**
     * Moves a damaged file of the user's own (`servers.json`, `disabled.json`) aside as `<name>.broken-<time>`, so the page
     * can write again. Only when the user asks for it: nothing else replaces a file it could not read.
     */
    repairStore: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ file: Schema.Literals(["servers", "disabled"]) })),
      output: Schema.toStandardSchemaV1(Overview),
      errors: invalid,
    },
    /** Switches a skill on or off. It applies at once: an off skill is not listed to any agent. */
    skillSetEnabled: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String, enabled: Schema.Boolean })),
      output: Schema.toStandardSchemaV1(Overview),
      errors: invalid,
    },
    /**
     * Applies a `molly_settings` proposal as its card showed it: the card's `id` and `hash`, and the values the person typed
     * into its fields (by field name; nothing else is accepted). The only way such a proposal is written: there is no agent
     * tool for it. `stale` when the setting changed since the card was shown, `unknown` when there is no such pending
     * proposal; nothing is written then.
     */
    settingsApply: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({ id: Schema.String, hash: Schema.String, values: Schema.Record(Schema.String, Schema.String) }),
      ),
      output: Schema.toStandardSchemaV1(Empty),
      errors: {
        ...invalid,
        stale: Schema.toStandardSchemaV1(Schema.Struct({})),
        unknown: Schema.toStandardSchemaV1(Schema.Struct({})),
        blocked: Schema.toStandardSchemaV1(Schema.Struct({ reason: IntegrityReason })),
      },
    },
  },
  events: {},
})
