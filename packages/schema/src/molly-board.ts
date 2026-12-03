export * as MollyBoard from "./molly-board.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

export const MAX_TITLE = 300

const Title = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_TITLE))

/** A kanban idea: a line the user jotted down for a project. */
export const Idea = Schema.Struct({
  id: Schema.String,
  title: Title,
  /** The project's name, as the board shows it. */
  project: Schema.String,
  directory: Schema.optionalKey(Schema.String),
  /** Epoch milliseconds. */
  created: Schema.Finite,
}).annotate({ identifier: "MollyBoard.Idea" })
export type Idea = typeof Idea.Type

/** One result an automation left for the user to read. */
export const InboxItem = Schema.Struct({
  id: Schema.String,
  /** Identifies the result, so adding it twice, or after it was dismissed, adds nothing. */
  key: Schema.String,
  title: Schema.String,
  /** The name of the automation that produced it. */
  source: Schema.String,
  project: Schema.String,
  body: Schema.String,
  /** Epoch milliseconds. */
  time: Schema.Finite,
  read: Schema.Boolean,
}).annotate({ identifier: "MollyBoard.InboxItem" })
export type InboxItem = typeof InboxItem.Type

export const IdeaInput = Schema.Struct({
  title: Title,
  project: Schema.String,
  directory: Schema.optionalKey(Schema.String),
}).annotate({ identifier: "MollyBoard.IdeaInput" })
export type IdeaInput = typeof IdeaInput.Type

export const InboxInput = Schema.Struct({
  key: Schema.String,
  title: Schema.String,
  source: Schema.String,
  project: Schema.String,
  body: Schema.String,
  /** Epoch milliseconds; the time of the call when left out. */
  time: Schema.optionalKey(Schema.Finite),
}).annotate({ identifier: "MollyBoard.InboxInput" })
export type InboxInput = typeof InboxInput.Type

const Id = Schema.Struct({ id: Schema.String })
const Empty = Schema.Struct({})

/**
 * The Board plugin's RPC: the kanban's ideas and the inbox of automation results, kept in one file under `MOLLY_HOME`.
 * Lists come newest first. `changed` is published after every call that changed something, so the window re-reads
 * without polling. The schemas are Standard Schemas too, so Promise clients can call it.
 */
export const Definition = Rpc.define({
  id: "molly.board",
  methods: {
    "ideas.list": {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(Schema.Array(Idea)),
    },
    "ideas.add": {
      input: Schema.toStandardSchemaV1(IdeaInput),
      output: Schema.toStandardSchemaV1(Idea),
    },
    "ideas.remove": {
      input: Schema.toStandardSchemaV1(Id),
      output: Schema.toStandardSchemaV1(Schema.Struct({ removed: Schema.Boolean })),
    },
    "inbox.list": {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(Schema.Array(InboxItem)),
    },
    /** Null when the key is already stored or was dismissed before: nothing is written then. */
    "inbox.add": {
      input: Schema.toStandardSchemaV1(InboxInput),
      output: Schema.toStandardSchemaV1(Schema.NullOr(InboxItem)),
    },
    "inbox.markRead": {
      input: Schema.toStandardSchemaV1(Id),
      output: Schema.toStandardSchemaV1(Schema.Struct({ ok: Schema.Boolean })),
    },
    /** Removes the item and remembers its key, so adding the same key again does not bring it back. */
    "inbox.dismiss": {
      input: Schema.toStandardSchemaV1(Id),
      output: Schema.toStandardSchemaV1(Schema.Struct({ removed: Schema.Boolean })),
    },
    "inbox.dismissAll": {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(Schema.Struct({ removed: Schema.Finite })),
    },
  },
  events: {
    changed: {
      schema: Schema.toStandardSchemaV1(Empty),
    },
  },
})
