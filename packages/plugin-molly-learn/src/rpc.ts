export * as Learn from "./rpc.js"

import { Schema } from "effect"
import { Rpc } from "@opencode/schema/rpc"

/** A staged candidate the user has not decided yet: what the window shows as one approval card. */
export const Candidate = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  kind: Schema.Literals(["create", "patch", "file", "fact"]),
  /** For a skill of one project: that project's key in the store layout. */
  projectKey: Schema.optionalKey(Schema.String),
  /** For a support file: its path in the skill, and whether the candidate removes it. */
  file: Schema.optionalKey(Schema.String),
  remove: Schema.optionalKey(Schema.Boolean),
  /** The skill's one-line description from the SKILL.md the candidate would write; for a fact, the fact. */
  summary: Schema.String,
  /** The whole SKILL.md the candidate would write: what the user is asked to accept. */
  content: Schema.String,
  /** The general lesson, in the proposer's words. */
  why: Schema.String,
  /** Who wrote the text: the session review, or the assistant (a proposal or an explicit request it could not confirm). */
  source: Schema.Literals(["review", "assistant"]),
  /** Risk flags from the scan and lint errors. A candidate with flags is read, not approved on sight. */
  flags: Schema.Array(Schema.String),
  created: Schema.Finite,
}).annotate({ identifier: "Learn.Candidate" })
export type Candidate = typeof Candidate.Type

/** One change to the learned skills made today, as the ledger records it. */
export const Learned = Schema.Struct({
  entry: Schema.String,
  name: Schema.String,
  action: Schema.Literals(["create", "patch", "delete"]),
  /** The one-line description of the skill (for a create or patch), when known. */
  summary: Schema.String,
  ts: Schema.Finite,
  /** The ledger entry can still be undone: it is the newest of its skill and nothing has rolled it back. */
  undoable: Schema.Boolean,
  /** A rollback has undone this entry. */
  undone: Schema.Boolean,
}).annotate({ identifier: "Learn.Learned" })
export type Learned = typeof Learned.Type

/** A change from this session that was applied without the user's approval. */
export const Applied = Schema.Struct({
  entry: Schema.String,
  ts: Schema.Finite,
  kind: Schema.Literals(["fact", "create", "patch", "file"]),
  /** The fact's text, or the skill's name. */
  name: Schema.String,
  file: Schema.optionalKey(Schema.String),
  undoable: Schema.Boolean,
  undone: Schema.Boolean,
}).annotate({ identifier: "Learn.Applied" })
export type Applied = typeof Applied.Type

export const State = Schema.Struct({
  /** Automatic changes that came from this session, oldest first. */
  applied: Schema.Array(Applied),
  /** Staged candidates that came from this session. */
  staged: Schema.Array(Candidate),
  /** Today's changes to the learned skills, newest first. */
  today: Schema.Array(Learned),
}).annotate({ identifier: "Learn.State" })
export type State = typeof State.Type

export const Decision = Schema.Literals(["approve", "reject"]).annotate({ identifier: "Learn.Decision" })
export type Decision = typeof Decision.Type

const Refused = Schema.toStandardSchemaV1(Schema.Struct({}))

// --- the Memory screen ---------------------------------------------------------------------------------------------

export const Store = Schema.Literals(["user", "environment", "project"]).annotate({ identifier: "Learn.Store" })
export type Store = typeof Store.Type

/** A session something was learned from. The title is read when the screen asks and is absent for a session that is gone. */
export const Source = Schema.Struct({
  id: Schema.String,
  title: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "Learn.Source" })
export type Source = typeof Source.Type

/** A staged candidate from any session: what "Waiting for you" on the Memory screen lists. */
export const Pending = Schema.Struct({
  id: Schema.String,
  kind: Schema.Literals(["create", "patch", "file", "fact"]),
  /** For a skill of one project: that project's key in the store layout. */
  projectKey: Schema.optionalKey(Schema.String),
  /** For a support file: its path in the skill, and whether the candidate removes it. */
  file: Schema.optionalKey(Schema.String),
  remove: Schema.optionalKey(Schema.Boolean),
  /** The skill's name, or the fact's text. */
  name: Schema.String,
  /** The skill's one-line description; for a fact, the fact. */
  summary: Schema.String,
  /** The whole SKILL.md, or the fact's text: what an edit starts from. */
  content: Schema.String,
  why: Schema.String,
  store: Schema.optionalKey(Store),
  /** The project a fact belongs to (its folder name), or the project the session ran in. */
  project: Schema.optionalKey(Schema.String),
  sessions: Schema.Array(Source),
  source: Schema.Literals(["review", "assistant"]),
  flags: Schema.Array(Schema.String),
  edited: Schema.Boolean,
  created: Schema.Finite,
}).annotate({ identifier: "Learn.Pending" })
export type Pending = typeof Pending.Type

export const SkillRow = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  /** The project the session that taught it ran in, when known. */
  project: Schema.optionalKey(Schema.String),
  /** Set for a skill of one project; what a change names it by, together with `name`. */
  projectKey: Schema.optionalKey(Schema.String),
  /** How many times the `skill` tool loaded it since usage is counted. */
  uses: Schema.Finite,
  pinned: Schema.Boolean,
  locked: Schema.Boolean,
  /** Learned in the last seven days. */
  isNew: Schema.Boolean,
  /** A rollback removed it; `restore` is the ledger entry whose rollback brings it back. */
  rolledBack: Schema.Boolean,
  restore: Schema.optionalKey(Schema.String),
  /** The curator found it unused for a while. */
  stale: Schema.optionalKey(Schema.Boolean),
  /** It is in the archive; `unarchive` brings it back. */
  archived: Schema.optionalKey(Schema.Boolean),
  sessions: Schema.Array(Source),
}).annotate({ identifier: "Learn.SkillRow" })
export type SkillRow = typeof SkillRow.Type

export const FactRow = Schema.Struct({
  store: Store,
  project: Schema.optionalKey(Schema.String),
  /** The project's key in the store layout; what an edit or a removal names the file by. */
  projectKey: Schema.optionalKey(Schema.String),
  text: Schema.String,
  sessions: Schema.Array(Source),
}).annotate({ identifier: "Learn.FactRow" })
export type FactRow = typeof FactRow.Type

export const HistoryRow = Schema.Struct({
  entry: Schema.String,
  ts: Schema.Finite,
  action: Schema.Literals(["create", "patch", "delete", "rollback", "restore", "archive", "unarchive", "pin", "unpin", "lock", "unlock"]),
  subject: Schema.Literals(["skill", "fact"]),
  /** The skill's name, or the store a fact went to (`user`, `environment` or the project's folder name). */
  name: Schema.String,
  actor: Schema.Literals(["user", "review", "agent", "system"]),
  /** The change was applied without the user's approval. */
  auto: Schema.optionalKey(Schema.Boolean),
  /** What the row offers: undo this entry, restore what it undid, or nothing. */
  mode: Schema.Literals(["roll-back", "restore", "none"]),
}).annotate({ identifier: "Learn.HistoryRow" })
export type HistoryRow = typeof HistoryRow.Type

export const Settings = Schema.Struct({
  enabled: Schema.Boolean,
  auto: Schema.Boolean,
  apply: Schema.Literals(["auto", "ask"]),
  /** `provider/model`, or absent when the host's default model does the review. */
  model: Schema.optionalKey(Schema.String),
  dailyTokens: Schema.Finite,
  usedTokens: Schema.Finite,
  folders: Schema.Finite,
  factInterval: Schema.Finite,
  skillInterval: Schema.Finite,
  curator: Schema.optionalKey(
    Schema.Struct({ enabled: Schema.Boolean, staleDays: Schema.Finite, archiveDays: Schema.Finite, intervalHours: Schema.Finite }),
  ),
}).annotate({ identifier: "Learn.Settings" })
export type Settings = typeof Settings.Type

export const Overview = Schema.Struct({
  waiting: Schema.Array(Pending),
  skills: Schema.Array(SkillRow),
  facts: Schema.Array(FactRow),
  history: Schema.Array(HistoryRow),
  snapshots: Schema.Array(Schema.Struct({ id: Schema.String, ts: Schema.Finite, label: Schema.String })),
  settings: Settings,
  /** When the last review finished, and how the last one that did not run ended. */
  lastReview: Schema.optionalKey(Schema.Finite),
  lastSkipped: Schema.optionalKey(Schema.Literals(["budget", "off", "interrupted", "failed"])),
}).annotate({ identifier: "Learn.Overview" })
export type Overview = typeof Overview.Type

const Ok = Schema.toStandardSchemaV1(Schema.Struct({}))

/**
 * The learner's RPC. The window reads `state` for a session and follows `changed`. `decide` and `undo` call the same
 * engine functions as `/learn approve`, `/learn reject` and `/learn rollback`, with the same refusals (a locked skill, a
 * candidate that went stale), reported as the typed error `refused` with the engine's message.
 */
export const Definition = Rpc.define({
  id: "molly.learn",
  methods: {
    state: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionID: Schema.String })),
      output: Schema.toStandardSchemaV1(State),
      errors: { unavailable: Refused },
    },
    decide: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String, decision: Decision })),
      output: Schema.toStandardSchemaV1(Schema.Struct({})),
      errors: { refused: Refused },
    },
    undo: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ entry: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({})),
      errors: { refused: Refused },
    },
    // The Memory screen: everything the learner holds, and the decisions the screen offers. Each is the engine call the
    // matching `/learn` subcommand makes, with the same refusals (a locked skill, a candidate that went stale).
    overview: {
      input: Ok,
      output: Schema.toStandardSchemaV1(Overview),
      errors: { unavailable: Refused },
    },
    preferences: {
      input: Ok,
      output: Schema.toStandardSchemaV1(Schema.Struct({ apply: Schema.Literals(["auto", "ask"]) })),
      errors: { unavailable: Refused },
    },
    skill: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String, projectKey: Schema.optionalKey(Schema.String) })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ content: Schema.String })),
      errors: { refused: Refused },
    },
    edit: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String, content: Schema.String })),
      output: Ok,
      errors: { refused: Refused },
    },
    saveSkill: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String, projectKey: Schema.optionalKey(Schema.String), content: Schema.String })),
      output: Ok,
      errors: { refused: Refused },
    },
    flag: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String, projectKey: Schema.optionalKey(Schema.String), flag: Schema.Literals(["pinned", "locked"]), value: Schema.Boolean })),
      output: Ok,
      errors: { refused: Refused },
    },
    forget: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String, projectKey: Schema.optionalKey(Schema.String) })),
      output: Ok,
      errors: { refused: Refused },
    },
    unarchive: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String, projectKey: Schema.optionalKey(Schema.String) })),
      output: Ok,
      errors: { refused: Refused },
    },
    dismiss: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Schema.String, projectKey: Schema.optionalKey(Schema.String) })),
      output: Ok,
      errors: { refused: Refused },
    },
    saveFact: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ store: Store, projectKey: Schema.optionalKey(Schema.String), old: Schema.String, text: Schema.String })),
      output: Ok,
      errors: { refused: Refused },
    },
    removeFact: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ store: Store, projectKey: Schema.optionalKey(Schema.String), text: Schema.String })),
      output: Ok,
      errors: { refused: Refused },
    },
    restore: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ snapshot: Schema.String })),
      output: Ok,
      errors: { refused: Refused },
    },
    configure: {
      input: Schema.toStandardSchemaV1(
        Schema.Struct({
          enabled: Schema.optionalKey(Schema.Boolean),
          auto: Schema.optionalKey(Schema.Boolean),
          apply: Schema.optionalKey(Schema.Literals(["auto", "ask"])),
          reviewModel: Schema.optionalKey(Schema.String),
          dailyTokens: Schema.optionalKey(Schema.Finite),
          disabledDirectories: Schema.optionalKey(Schema.Array(Schema.String)),
          curator: Schema.optionalKey(
            Schema.Struct({
              enabled: Schema.optionalKey(Schema.Boolean),
              staleDays: Schema.optionalKey(Schema.Finite),
              archiveDays: Schema.optionalKey(Schema.Finite),
            }),
          ),
          curatorIntervalHours: Schema.optionalKey(Schema.Finite),
        }),
      ),
      output: Ok,
      errors: { refused: Refused },
    },
  },
  events: {
    changed: { schema: Schema.toStandardSchemaV1(Schema.Struct({})) },
  },
})
