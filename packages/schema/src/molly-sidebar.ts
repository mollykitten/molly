export * as MollySidebar from "./molly-sidebar.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

export const MAX_SECTIONS = 50
export const MAX_NAME = 80
/** Sessions one call may name: a bulk move, pin or archive. */
export const MAX_SESSIONS = 200
export const MAX_QUERY = 200
export const MAX_RESULTS = 20

const Name = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_NAME))
/** A session id as the store keeps it. The same plain token the other Molly files accept. */
const SessionID = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/))
const SessionIDs = Schema.Array(SessionID).check(Schema.isMaxLength(MAX_SESSIONS))

/** A named group of sessions in the sidebar, drawn in `order` (the list's own order). */
export const Section = Schema.Struct({
  id: Schema.String,
  name: Name,
  /** Folded sections keep their rows hidden in every window. */
  collapsed: Schema.Boolean,
}).annotate({ identifier: "MollySidebar.Section" })
export type Section = typeof Section.Type

/**
 * What the sidebar keeps beyond the sessions themselves. Sections are listed in the order they are drawn. A session
 * with no entry in `placement` is in no section. `pinned` lists the sessions the person pinned, the newest pin first.
 * `unread` lists the sessions the person marked unread by hand; a session that is unread because an agent finished
 * stays in the window's notifications, which this does not replace.
 */
export const State = Schema.Struct({
  sections: Schema.Array(Section),
  placement: Schema.Record(Schema.String, Schema.String),
  pinned: Schema.Array(Schema.String),
  unread: Schema.Array(Schema.String),
}).annotate({ identifier: "MollySidebar.State" })
export type State = typeof State.Type

export const Search = Schema.Struct({
  query: Schema.String.check(Schema.isMaxLength(MAX_QUERY)),
  limit: Schema.optionalKey(Schema.Finite),
  /** Only sessions in this folder or below it. */
  directory: Schema.optionalKey(Schema.String),
  /** Sub-sessions are listed under their parents, so they are left out unless asked for. */
  subagents: Schema.optionalKey(Schema.Boolean),
}).annotate({ identifier: "MollySidebar.Search" })
export type Search = typeof Search.Type

/** Where the match is in `snippet`, as `[start, end)` offsets in UTF-16 code units, in order and not overlapping. */
export const Range = Schema.Tuple([Schema.Finite, Schema.Finite])
export type Range = typeof Range.Type

export const Match = Schema.Struct({
  /** Absent for a match in the title. */
  messageID: Schema.optionalKey(Schema.String),
  type: Schema.String,
  /** ISO time of the message, or of the session for a title. */
  time: Schema.String,
  snippet: Schema.String,
  ranges: Schema.Array(Range),
}).annotate({ identifier: "MollySidebar.Match" })
export type Match = typeof Match.Type

export const Result = Schema.Struct({
  sessionID: Schema.String,
  title: Schema.String,
  directory: Schema.String,
  updated: Schema.String,
  parentID: Schema.optionalKey(Schema.String),
  archived: Schema.Boolean,
  matches: Schema.Array(Match),
}).annotate({ identifier: "MollySidebar.Result" })
export type Result = typeof Result.Type

/**
 * `ready`: the index answered. `building`: the index is still reading history, and `progress` (0 to 1) says how far;
 * results are what it holds so far. `off`: the `sqlite_fts` flag is off or this SQLite has no FTS5, so there is no index.
 */
export const SearchStatus = Schema.Literals(["ready", "building", "off"])
export type SearchStatus = typeof SearchStatus.Type

export const SearchOutput = Schema.Struct({
  status: SearchStatus,
  progress: Schema.optionalKey(Schema.Finite),
  results: Schema.Array(Result),
  /** The result list hit its cap (`limit`, at most 20): there may be more sessions that match than are listed. */
  truncated: Schema.Boolean,
}).annotate({ identifier: "MollySidebar.SearchOutput" })
export type SearchOutput = typeof SearchOutput.Type

export const ArchiveOutcome = Schema.Struct({
  sessionID: Schema.String,
  ok: Schema.Boolean,
  /** Why it was not archived: no such session, or the server refused. */
  message: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollySidebar.ArchiveOutcome" })
export type ArchiveOutcome = typeof ArchiveOutcome.Type

const Empty = Schema.Struct({})
const Ok = Schema.Struct({ ok: Schema.Boolean })
const Invalid = Schema.toStandardSchemaV1(Schema.Struct({ message: Schema.String }))

/**
 * The sidebar plugin's RPC: sections, pins and manual unread marks (one file under `MOLLY_HOME`), a bulk archive, and
 * a search over the transcripts that the session search index answers. Nothing here is for an agent. `changed` is
 * published after every call that changed the file, so every window re-reads without polling.
 */
export const Definition = Rpc.define({
  id: "molly.sidebar",
  methods: {
    state: { input: Schema.toStandardSchemaV1(Empty), output: Schema.toStandardSchemaV1(State) },
    "section.create": {
      input: Schema.toStandardSchemaV1(Schema.Struct({ name: Name })),
      output: Schema.toStandardSchemaV1(Section),
      errors: { invalid: Invalid },
    },
    "section.rename": {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String, name: Name })),
      output: Schema.toStandardSchemaV1(Ok),
    },
    "section.collapse": {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String, collapsed: Schema.Boolean })),
      output: Schema.toStandardSchemaV1(Ok),
    },
    /** The sessions of a removed section fall back to no section. */
    "section.remove": {
      input: Schema.toStandardSchemaV1(Schema.Struct({ id: Schema.String })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ removed: Schema.Boolean })),
    },
    /** `ids` is the new order. A section left out keeps its place after the listed ones; an unknown id is ignored. */
    "section.reorder": {
      input: Schema.toStandardSchemaV1(Schema.Struct({ ids: Schema.Array(Schema.String).check(Schema.isMaxLength(MAX_SECTIONS)) })),
      output: Schema.toStandardSchemaV1(Ok),
    },
    /** Puts the sessions in a section, or in none (`sectionID` null). */
    "session.move": {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionIDs: SessionIDs, sectionID: Schema.NullOr(Schema.String) })),
      output: Schema.toStandardSchemaV1(Ok),
      errors: { invalid: Invalid },
    },
    "session.pin": {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionIDs: SessionIDs, pinned: Schema.Boolean })),
      output: Schema.toStandardSchemaV1(Ok),
    },
    "session.unread": {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionIDs: SessionIDs, unread: Schema.Boolean })),
      output: Schema.toStandardSchemaV1(Ok),
    },
    /**
     * Archives each session in turn; one that fails does not stop the rest. A worktree a session made is not touched:
     * the window decides, per worktree, whether to remove it. An archived session loses its pin and manual unread mark.
     */
    "session.archive": {
      input: Schema.toStandardSchemaV1(Schema.Struct({ sessionIDs: SessionIDs })),
      output: Schema.toStandardSchemaV1(Schema.Struct({ outcomes: Schema.Array(ArchiveOutcome) })),
    },
    search: { input: Schema.toStandardSchemaV1(Search), output: Schema.toStandardSchemaV1(SearchOutput) },
  },
  events: {
    changed: { schema: Schema.toStandardSchemaV1(Empty) },
  },
})
