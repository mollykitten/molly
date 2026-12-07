export * as MollyClaudeImport from "./molly-claude-import.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * Bringing a Claude Code setup over to Molly: the user's global `CLAUDE.md`, subagents, skills (their own and those of
 * enabled plugins) and MCP servers. Everything here is a copy: nothing in Molly points at a Claude file afterwards.
 *
 * Nothing is read until `scan` is called, and `scan` and `apply` are the only ways in; both are for the window the user
 * is looking at, never for an agent. A secret (an environment value or a header of an MCP server) is never part of an
 * answer: an item only names the variables and headers that hold one.
 */

export const Kind = Schema.Literals(["instructions", "agent", "skill", "mcp"]).annotate({
  identifier: "MollyClaudeImport.Kind",
})
export type Kind = typeof Kind.Type

/**
 * How an item relates to what Molly already has under the same name:
 * - `none`: nothing there;
 * - `same`: Molly has an identical copy (this import, or the same text typed by hand);
 * - `changed`: an earlier import of this item is there, and Claude's file has changed since;
 * - `exists`: something of the user's own with that name, not from an import;
 * - `builtin`: a built-in agent, skill or role of Molly with that name.
 */
export const Conflict = Schema.Literals(["none", "same", "changed", "exists", "builtin"]).annotate({
  identifier: "MollyClaudeImport.Conflict",
})
export type Conflict = typeof Conflict.Type

/** What the user decides for an item that is ticked. An item that is not ticked is not in `apply` at all. */
export const Action = Schema.Literals(["import", "replace", "keep-both"]).annotate({
  identifier: "MollyClaudeImport.Action",
})
export type Action = typeof Action.Type

export const ModelMapping = Schema.Struct({
  /** What the Claude file says: `sonnet`, `opus`, `haiku`, a full id, `inherit`. */
  claude: Schema.String,
  /** The Molly model it becomes, `provider/model`; absent when it was left empty. */
  mapped: Schema.optionalKey(Schema.String),
  /** Why it was mapped that way, or left empty. */
  note: Schema.String,
}).annotate({ identifier: "MollyClaudeImport.ModelMapping" })
export type ModelMapping = typeof ModelMapping.Type

export const Item = Schema.Struct({
  /** Stable for a source and a name: `instructions`, `agent:<file>`, `skill:<origin>:<dir>`, `mcp:<origin>:<name>`. */
  key: Schema.String,
  kind: Kind,
  name: Schema.String,
  /** Where it was read, as a label with `~` (never an absolute path of the user's home). */
  source: Schema.String,
  /** A hash of what would be copied. `apply` must send the one the screen showed; a source that changed since is skipped. */
  hash: Schema.String,
  /**
   * The short digest (12 hex characters) of the content Molly would keep: a skill's files, the agent file as Molly writes it, a
   * server's command, arguments and the names and keyed fingerprints of its variables. Molly checks it each time it loads the
   * extension, so a change after the import shows as "changed" on the Extensions page. Absent for the instructions.
   */
  digest: Schema.optionalKey(Schema.String),
  /** The first lines of the text, or the shape of a server, with secrets hidden. */
  preview: Schema.String,
  /** Bytes that would be copied. */
  size: Schema.Number,
  conflict: Conflict,
  /** For `changed`: when it was imported, ms since epoch. */
  importedAt: Schema.optionalKey(Schema.Number),
  /** What Molly would do or lose, in a sentence each (a model left empty, a field that does not carry over). */
  notes: Schema.Array(Schema.String),
  /** The names of environment variables and headers whose values are secrets. Values are never sent. */
  secrets: Schema.Array(Schema.String),
  model: Schema.optionalKey(ModelMapping),
  /** A skill: how many files come with it. */
  files: Schema.optionalKey(Schema.Number),
  /** An MCP server of a project: the folder of the project, and whether it is there. */
  project: Schema.optionalKey(Schema.Struct({ directory: Schema.String, exists: Schema.Boolean })),
  /** Set when the item cannot be imported as it is; the reason. It is listed but cannot be ticked. */
  blocked: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyClaudeImport.Item" })
export type Item = typeof Item.Type

/** A source that could not be read, or a part of one that is not usable. Fixed words: a parse error never quotes the file. */
export const Problem = Schema.Struct({
  source: Schema.String,
  message: Schema.String,
}).annotate({ identifier: "MollyClaudeImport.Problem" })
export type Problem = typeof Problem.Type

export const Scan = Schema.Struct({
  items: Schema.Array(Item),
  problems: Schema.Array(Problem),
  /** The sources that were looked at in this scan. A source not asked for is not read. */
  scanned: Schema.Array(Kind),
}).annotate({ identifier: "MollyClaudeImport.Scan" })
export type Scan = typeof Scan.Type

export const Choice = Schema.Struct({
  key: Schema.String,
  hash: Schema.String,
  action: Action,
}).annotate({ identifier: "MollyClaudeImport.Choice" })
export type Choice = typeof Choice.Type

export const Done = Schema.Struct({
  key: Schema.String,
  kind: Kind,
  name: Schema.String,
  action: Action,
  /** Where it went in Molly, as a label. */
  into: Schema.String,
  /** Anything the user should know: a model left empty, files that will not run. */
  notes: Schema.Array(Schema.String),
  /**
   * Set when it was written but its content cannot be pinned (a link that leaves a skill, two files with one name, no key
   * for a server), so it was not approved and waits for review instead of loading.
   */
  held: Schema.optionalKey(Schema.Literals(["link", "path", "keyUnavailable"])),
}).annotate({ identifier: "MollyClaudeImport.Done" })

export const Left = Schema.Struct({
  key: Schema.String,
  kind: Kind,
  name: Schema.String,
  reason: Schema.String,
}).annotate({ identifier: "MollyClaudeImport.Left" })

export const Report = Schema.Struct({
  imported: Schema.Array(Done),
  skipped: Schema.Array(Left),
}).annotate({ identifier: "MollyClaudeImport.Report" })
export type Report = typeof Report.Type

const Invalid = Schema.toStandardSchemaV1(Schema.Struct({ message: Schema.String }))

export const Definition = Rpc.define({
  id: "molly.claude-import",
  methods: {
    /** Reads the asked sources of the Claude Code setup now (all four when `only` is absent) and lists what could come over. */
    scan: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ only: Schema.optionalKey(Schema.Array(Kind)) })),
      output: Schema.toStandardSchemaV1(Scan),
    },
    /** Copies the ticked items. It reads the sources again; an item whose `hash` no longer matches is skipped with a reason. */
    apply: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ choices: Schema.Array(Choice) })),
      output: Schema.toStandardSchemaV1(Report),
      errors: { invalid: Invalid },
    },
  },
  events: {
    /** Something was imported: the agents, skills and servers lists of the other pages are stale. */
    changed: { schema: Schema.toStandardSchemaV1(Schema.Struct({})) },
  },
})
