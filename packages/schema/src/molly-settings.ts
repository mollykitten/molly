export * as MollySettings from "./molly-settings.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * The RPC behind molly's Safety and Developer settings pages (the Quiet settings screen). The server side lives in
 * `packages/core/src/plugin/molly/settings.ts`. It reads and writes only the user's own molly files under
 * `$MOLLY_HOME` (`sandbox/config.json`, `judge/settings.json`, `judge/trust.json`) and reads `sandbox/decisions.jsonl`
 * and `bench/runs`. A project's `.molly/*` files are read, never written. The client never names a file: the file
 * names are fixed on the server, and the project directory is the location of the call.
 */

export const SandboxMode = Schema.Literals(["off", "ask", "on"]).annotate({ identifier: "MollySettings.SandboxMode" })
export type SandboxMode = typeof SandboxMode.Type

/**
 * What the user chose for a session, as in Claude Code. The sandbox stays on in every one; the mode says who answers
 * the question a person would have been asked (see `docs/molly/sandbox.md`).
 */
export const PermissionMode = Schema.Literals(["manual", "acceptEdits", "plan", "auto", "bypass"]).annotate({
  identifier: "MollySettings.PermissionMode",
})
export type PermissionMode = typeof PermissionMode.Type

/** Who runs a command: the agent a person talks to, the built-in role subagents, or any other agent (user-defined, worktree executors). */
export const AgentClass = Schema.Literals(["brain", "roles", "executors"]).annotate({
  identifier: "MollySettings.AgentClass",
})
export type AgentClass = typeof AgentClass.Type

export const JudgeMode = Schema.Literals(["off", "executors", "always"]).annotate({
  identifier: "MollySettings.JudgeMode",
})
export type JudgeMode = typeof JudgeMode.Type

export const SandboxClass = Schema.Struct({
  class: AgentClass,
  /** The agent IDs this class covers, for display (`executors` is every agent not listed elsewhere). */
  agents: Schema.Array(Schema.String),
  mode: SandboxMode,
  network: Schema.Boolean,
})
export type SandboxClass = typeof SandboxClass.Type

export const Sandbox = Schema.Struct({
  /** False where there is no sandbox (anything but macOS): the rules still apply, the wrapping does not. */
  supported: Schema.Boolean,
  /** The permission mode a new session starts in (`permissions.defaultMode` in the user's file). */
  defaultMode: PermissionMode,
  /** The advanced setting in Developer: some agent runs with no sandbox at all. Not a permission mode. */
  sandboxOff: Schema.Boolean,
  /**
   * Whether the person allowed commands to run where there is no backend (`supported` false). Absent from a server that
   * predates the question: such a server ignores the answer, so a client must not ask it.
   */
  runWithoutBackend: Schema.optionalKey(Schema.Boolean),
  /** The mode agents with no class-specific setting follow (`mode` in the user's file). */
  mode: SandboxMode,
  network: Schema.Boolean,
  keychain: Schema.Boolean,
  /** Writable folders and never-readable paths, as the user's file and the defaults resolve them, home as `~`. */
  writable: Schema.Array(Schema.String),
  neverReadable: Schema.Array(Schema.String),
  classes: Schema.Array(SandboxClass),
  /** Production hosts, and whether a cheap model looks at the commands the rules cannot read. */
  prodHosts: Schema.Array(Schema.String),
  grayCases: Schema.Boolean,
  /** `~/.molly/sandbox/config.json`, home as `~`. */
  file: Schema.String,
}).annotate({ identifier: "MollySettings.Sandbox" })
export type Sandbox = typeof Sandbox.Type

export const Judge = Schema.Struct({
  /** What the page shows: the project's `.molly/judge.json` wins over the user's file when it sets a mode. */
  mode: JudgeMode,
  /** The mode in the user's own file (`judge/settings.json`), the one the page writes. */
  userMode: JudgeMode,
  overriddenByProject: Schema.Boolean,
  models: Schema.Array(Schema.String),
  maxRounds: Schema.Number,
}).annotate({ identifier: "MollySettings.Judge" })
export type Judge = typeof Judge.Type

export const VerifyState = Schema.Literals(["missing", "invalid", "unapproved", "changed", "trusted"]).annotate({
  identifier: "MollySettings.VerifyState",
})
export type VerifyState = typeof VerifyState.Type

export const VerifyLastRun = Schema.Struct({
  /** "passed" and "failed" carry a detail the page prints as is ("46 passed", "Failed, 2 files"). */
  status: Schema.Literals(["passed", "failed"]),
  detail: Schema.String,
}).annotate({ identifier: "MollySettings.VerifyLastRun" })

export const VerifyCommand = Schema.Struct({
  name: Schema.String,
  command: Schema.String,
  required: Schema.Boolean,
  timeoutSec: Schema.Number,
  lastRun: Schema.optionalKey(VerifyLastRun),
}).annotate({ identifier: "MollySettings.VerifyCommand" })

export const Verify = Schema.Struct({
  /** The project the profile belongs to (the location the call was made in). */
  directory: Schema.String,
  /** `.molly/verify.json` */
  file: Schema.String,
  state: VerifyState,
  /** SHA-256 of the file as read. `trust` must send the same hash back, so the user approves what they saw. */
  hash: Schema.optionalKey(Schema.String),
  commands: Schema.Array(VerifyCommand),
  /** Why the file is invalid, when it is. */
  problem: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollySettings.Verify" })
export type Verify = typeof Verify.Type

export const Safety = Schema.Struct({
  sandbox: Sandbox,
  judge: Judge,
  verify: Verify,
  /** `~/.molly/sandbox/decisions.jsonl`, home as `~`. */
  decisionsFile: Schema.String,
  /** The absolute `$MOLLY_HOME` on the server, so a local window can open the files the page names. */
  home: Schema.String,
}).annotate({ identifier: "MollySettings.Safety" })
export type Safety = typeof Safety.Type

/**
 * What changes. Every field is optional and only the ones present are written.
 * - `mode` sets the default mode and pins the brain and the role subagents to it, so one segment changes every agent.
 * - `class` changes one class (brain, roles, or executors, which writes the default) without touching the others.
 * Writing the default always pins the other classes at their current mode first: a top-level `mode` in the user's file
 * beats the built-in per-agent table, so an unpinned write would silently loosen or tighten agents nobody touched.
 */
export const SandboxPatch = Schema.Struct({
  /** The mode new sessions start in. */
  defaultMode: Schema.optionalKey(PermissionMode),
  /** `true` turns the sandbox off for every agent, `false` takes every `off` away so the built-in modes apply again. */
  sandboxOff: Schema.optionalKey(Schema.Boolean),
  /** Allows commands to run unsandboxed where there is no backend; `false` withdraws it. Only the person sends this. */
  runWithoutBackend: Schema.optionalKey(Schema.Boolean),
  mode: Schema.optionalKey(SandboxMode),
  network: Schema.optionalKey(Schema.Boolean),
  keychain: Schema.optionalKey(Schema.Boolean),
  grayCases: Schema.optionalKey(Schema.Boolean),
  class: Schema.optionalKey(
    Schema.Struct({ name: AgentClass, mode: Schema.optionalKey(SandboxMode), network: Schema.optionalKey(Schema.Boolean) }),
  ),
}).annotate({ identifier: "MollySettings.SandboxPatch" })
export type SandboxPatch = typeof SandboxPatch.Type

export const DecisionFilter = Schema.Literals(["all", "asked", "denied", "escapes"]).annotate({
  identifier: "MollySettings.DecisionFilter",
})
export type DecisionFilter = typeof DecisionFilter.Type

export const DecisionVerdict = Schema.Literals(["asked", "denied", "allowed", "escape-allowed", "escape-refused"]).annotate({
  identifier: "MollySettings.DecisionVerdict",
})
export type DecisionVerdict = typeof DecisionVerdict.Type

export const Decision = Schema.Struct({
  /** Epoch milliseconds. */
  time: Schema.Number,
  verdict: DecisionVerdict,
  /** The rule that decided (`git-force-push`), or `none`. */
  rule: Schema.String,
  /** The command or the resource, already redacted by the sandbox's log. */
  command: Schema.String,
  agent: Schema.String,
}).annotate({ identifier: "MollySettings.Decision" })
export type Decision = typeof Decision.Type

export const BenchRun = Schema.Struct({
  /** The run's directory name. */
  id: Schema.String,
  label: Schema.String,
  /** `no model` for a dry run. */
  model: Schema.String,
  prompt: Schema.Literals(["stock", "molly", "none"]),
  skills: Schema.Boolean,
  passed: Schema.Number,
  total: Schema.Number,
  /** Null when the provider reported none. */
  costUsd: Schema.NullOr(Schema.Number),
  durationSec: Schema.Number,
  /** Epoch milliseconds. */
  startedAt: Schema.Number,
  dryRun: Schema.Boolean,
}).annotate({ identifier: "MollySettings.BenchRun" })
export type BenchRun = typeof BenchRun.Type

export const BenchVerdict = Schema.Literals(["a-better", "b-better", "same", "both-fail", "one-run"]).annotate({
  identifier: "MollySettings.BenchVerdict",
})
export type BenchVerdict = typeof BenchVerdict.Type

export const BenchTask = Schema.Struct({
  pass: Schema.Boolean,
  durationSec: Schema.Number,
  toolCalls: Schema.Number,
  tokens: Schema.Number,
}).annotate({ identifier: "MollySettings.BenchTask" })
export type BenchTask = typeof BenchTask.Type

export const BenchRow = Schema.Struct({
  task: Schema.String,
  a: Schema.optionalKey(BenchTask),
  b: Schema.optionalKey(BenchTask),
  verdict: BenchVerdict,
}).annotate({ identifier: "MollySettings.BenchRow" })
export type BenchRow = typeof BenchRow.Type

export const BenchCompare = Schema.Struct({
  a: BenchRun,
  b: BenchRun,
  rows: Schema.Array(BenchRow),
  /** Totals cover the tasks both runs have. */
  totals: Schema.Struct({
    common: Schema.Number,
    aPassed: Schema.Number,
    bPassed: Schema.Number,
    aDurationSec: Schema.Number,
    bDurationSec: Schema.Number,
    aToolCalls: Schema.Number,
    bToolCalls: Schema.Number,
    aTokens: Schema.Number,
    bTokens: Schema.Number,
  }),
}).annotate({ identifier: "MollySettings.BenchCompare" })
export type BenchCompare = typeof BenchCompare.Type

const Empty = Schema.Struct({})

export const Definition = Rpc.define({
  id: "molly.settings",
  methods: {
    /** The Safety page's state for the project of the call's location. */
    safety: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(Safety),
    },
    /** Writes the user's sandbox file (never a project's) and returns the new state. */
    updateSandbox: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ patch: SandboxPatch })),
      output: Schema.toStandardSchemaV1(Safety),
      errors: { invalid: Schema.toStandardSchemaV1(Schema.Struct({ reason: Schema.String })) },
    },
    /** Writes the user's judge settings (`mode`, `maxRounds`) and returns the new state. */
    updateJudge: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({ mode: Schema.optionalKey(JudgeMode), maxRounds: Schema.optionalKey(Schema.Number) }),
      ),
      output: Schema.toStandardSchemaV1(Safety),
      errors: { invalid: Schema.toStandardSchemaV1(Schema.Struct({ reason: Schema.String })) },
    },
    /**
     * `/judge trust` for the project of the call's location: approves the profile with this hash. `stale` when the file
     * is no longer the one the page showed; nothing is written then.
     */
    trustProfile: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ hash: Schema.String })),
      output: Schema.toStandardSchemaV1(Safety),
      errors: {
        stale: Schema.toStandardSchemaV1(Schema.Struct({})),
        missing: Schema.toStandardSchemaV1(Schema.Struct({})),
      },
    },
    /** The newest decisions first, from the tail of `decisions.jsonl`. */
    decisions: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({ filter: DecisionFilter, limit: Schema.optionalKey(Schema.Number) }),
      ),
      output: Schema.toStandardSchemaV1(Schema.Struct({ items: Schema.Array(Decision) })),
    },
    /** Finished and dry runs under `$MOLLY_HOME/bench/runs`, newest first. */
    benchRuns: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(
        Schema.Struct({ /** `~/.molly/bench/runs`, home as `~`. */ dir: Schema.String, runs: Schema.Array(BenchRun) }),
      ),
    },
    /** Two runs task by task. `unknown` when a run id does not name a finished run. */
    benchCompare: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ a: Schema.String, b: Schema.String })),
      output: Schema.toStandardSchemaV1(BenchCompare),
      errors: { unknown: Schema.toStandardSchemaV1(Schema.Struct({ run: Schema.String })) },
    },
  },
  events: {},
})
