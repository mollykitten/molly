export * as MollyPreview from "./molly-preview.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * Preview servers: the dev servers a project names in `.molly/launch.json` (and `.claude/launch.json`), which an agent starts
 * under the session's sandbox and the person watches in the browser pane (`docs/molly/preview.md`). The page reads the list
 * and approves the files; only the person can approve, and only the hash of what the page showed.
 */

/** Which file a configuration came from. */
export const Source = Schema.Literals(["molly", "claude"]).annotate({ identifier: "MollyPreview.Source" })
export type Source = typeof Source.Type

/**
 * Something the page should say about the launch files. A code and its parts, never a sentence: the window words it in the
 * person's language, and `PreviewConfig.describe` words it in English for the agent.
 */
export const ProblemCode = Schema.Literals([
  "home",
  "folder-link",
  "unreadable",
  "link",
  "not-file",
  "too-large",
  "not-json",
  "no-list",
  "too-many",
  "not-object",
  "bad-name",
  "twice",
  "bad-executable",
  "bad-args",
  "bad-port",
  "unsupported",
  "shadowed",
  "server-port",
]).annotate({ identifier: "MollyPreview.ProblemCode" })
export type ProblemCode = typeof ProblemCode.Type

export const Problem = Schema.Struct({
  code: ProblemCode,
  /** The launch file it is about, relative to the project (`.molly/launch.json`). */
  file: Schema.optionalKey(Schema.String),
  /** The configuration it is about. */
  name: Schema.optionalKey(Schema.String),
  /** A number or a list the sentence needs (a size limit, a count, the keys that are ignored). */
  detail: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyPreview.Problem" })
export type Problem = typeof Problem.Type

/** One server a launch file declares, with the exact command Molly would run. */
export const Config = Schema.Struct({
  name: Schema.String,
  /** The command line as it is run (every part quoted), for the approval card. */
  command: Schema.String,
  port: Schema.Int,
  source: Source,
  /** Why it cannot be started (a reserved port, say). Set means the agent is refused. */
  problem: Schema.optionalKey(Problem),
}).annotate({ identifier: "MollyPreview.Config" })
export type Config = typeof Config.Type

/** `none`: no launch file. `unapproved`: never approved. `changed`: edited since. Nothing starts until `trusted`. */
export const Gate = Schema.Literals(["none", "trusted", "unapproved", "changed"]).annotate({
  identifier: "MollyPreview.Gate",
})
export type Gate = typeof Gate.Type

export const RunState = Schema.Literals(["starting", "ready", "exited", "failed"]).annotate({
  identifier: "MollyPreview.RunState",
})
export type RunState = typeof RunState.Type

/** A server that is running, or one that just stopped. */
export const Running = Schema.Struct({
  /** The id of the shell command behind it. */
  id: Schema.String,
  name: Schema.String,
  port: Schema.Int,
  /** `http://localhost:<port>`, always built by Molly. */
  url: Schema.String,
  session: Schema.optionalKey(Schema.String),
  state: RunState,
  startedAt: Schema.Number,
  exitCode: Schema.optionalKey(Schema.Number),
}).annotate({ identifier: "MollyPreview.Running" })
export type Running = typeof Running.Type

export const State = Schema.Struct({
  /** The files that exist, in the order they are read. */
  files: Schema.Array(Schema.Struct({ source: Source, path: Schema.String })),
  configs: Schema.Array(Config),
  /** Things the page should say about the files (unreadable, a symlink, an unsupported key, the folder is the home). */
  problems: Schema.Array(Problem),
  gate: Gate,
  /** What `approve` must send back: the hash of the configurations as shown. Absent without a file. */
  hash: Schema.optionalKey(Schema.String),
  running: Schema.Array(Running),
}).annotate({ identifier: "MollyPreview.State" })
export type State = typeof State.Type

const Empty = Schema.Struct({})

export const Definition = Rpc.define({
  id: "molly.preview",
  methods: {
    /** The launch files of the call's project, whether they are approved, and the servers that run. */
    state: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(State),
    },
    /**
     * Approves the launch files as the page showed them. `stale` when they changed since: nothing is written then. The only
     * way to approve; there is no command and no agent tool for it.
     */
    approve: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ hash: Schema.String })),
      output: Schema.toStandardSchemaV1(State),
      errors: {
        stale: Schema.toStandardSchemaV1(Schema.Struct({})),
        missing: Schema.toStandardSchemaV1(Schema.Struct({})),
      },
    },
    /** Stops a preview server. `unknown` when the id is not one of Molly's preview servers. */
    stop: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String })),
      output: Schema.toStandardSchemaV1(State),
      errors: { unknown: Schema.toStandardSchemaV1(Schema.Struct({})) },
    },
  },
  events: {
    /** The list changed (a server started, became ready, or ended): ask `state` again. */
    changed: { schema: Schema.toStandardSchemaV1(Empty) },
    /** A server accepts connections: the window may open it in the pane of that session. */
    ready: {
      schema: Schema.toStandardSchemaV1(
        Schema.Struct({ session: Schema.String, name: Schema.String, url: Schema.String }),
      ),
    },
  },
})
