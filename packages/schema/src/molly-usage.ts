export * as MollyUsage from "./molly-usage.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * Usage limits and spend, one shape for every provider (`docs/molly/usage-limits.md`). A `Window` is one meter: the
 * share of a subscription's 5-hour window that is used, the dollars a key has left, the dollars a session or a day cost.
 * Each provider has its own adapter on the server; the window of the app draws every meter the same way and knows no
 * provider. Only the window reads this; it is not in Code Mode's route list.
 */

/** A share of a limit (0 to 1), or dollars. */
export const Unit = Schema.Literals(["fraction", "usd"]).annotate({ identifier: "MollyUsage.Unit" })
export type Unit = typeof Unit.Type

/** `warning` is the provider's own "close to the limit"; `rejected` is the limit itself. */
export const Status = Schema.Literals(["ok", "warning", "rejected"]).annotate({ identifier: "MollyUsage.Status" })
export type Status = typeof Status.Type

/** Where a number came from, so the page can say so: what the SDK reported, what a key's endpoint said, what Molly counted. */
export const Source = Schema.Literals(["sdk-stream", "openrouter-key", "spend-ledger"]).annotate({
  identifier: "MollyUsage.Source",
})
export type Source = typeof Source.Type

export const Window = Schema.Struct({
  /** The provider id the meter belongs to (`claude-agent`, `openrouter`), or `molly` for what Molly counted itself. */
  provider: Schema.String,
  /**
   * Which meter of the provider: `five_hour`, `seven_day`, `seven_day_opus`, `seven_day_sonnet`, `overage`, `key` for a
   * key's credit limit; `session`, `day`, `month` for what Molly counted.
   */
  window: Schema.String,
  unit: Unit,
  /** A fraction of the limit when the unit is `fraction`; dollars spent when it is `usd`. Absent when the source gave none. */
  used: Schema.optionalKey(Schema.Finite),
  /** Dollars. Absent for a fraction (the limit is 1) and for a key without a limit. */
  limit: Schema.optionalKey(Schema.Finite),
  /** Dollars left. */
  remaining: Schema.optionalKey(Schema.Finite),
  /** When the window starts over, ms since epoch. */
  resetsAt: Schema.optionalKey(Schema.Finite),
  status: Schema.optionalKey(Status),
  source: Source,
  /** When Molly learned the number, ms since epoch. */
  updatedAt: Schema.Finite,
}).annotate({ identifier: "MollyUsage.Window" })
export type Window = typeof Window.Type

/**
 * What the server knows about one provider. `unknown` is not an error: the source has not said anything yet (the
 * Claude SDK reports its limits only with a reply). `error` says the source could not be asked; `note` is the reason,
 * never a key or a header.
 */
export const Row = Schema.Struct({
  provider: Schema.String,
  state: Schema.Literals(["ready", "unknown", "error"]),
  note: Schema.optionalKey(Schema.String),
  windows: Schema.Array(Window),
}).annotate({ identifier: "MollyUsage.Row" })
export type Row = typeof Row.Type

export const Day = Schema.Struct({
  /** The user's local calendar day, `YYYY-MM-DD`. */
  day: Schema.String,
  cost: Schema.Finite,
}).annotate({ identifier: "MollyUsage.Day" })
export type Day = typeof Day.Type

export const SessionCost = Schema.Struct({
  /** The root session: its subagents are counted into it. */
  sessionID: Schema.String,
  title: Schema.optionalKey(Schema.String),
  cost: Schema.Finite,
  /** The last time the session spent, ms since epoch. */
  at: Schema.Finite,
}).annotate({ identifier: "MollyUsage.SessionCost" })
export type SessionCost = typeof SessionCost.Type

export const State = Schema.Struct({
  /** Subscription and key meters, one row per provider that has something to say. */
  rows: Schema.Array(Row),
  /** What Molly counted in its own ledger (all providers, as `docs/molly/routing-and-spend.md` counts), newest day first. */
  days: Schema.Array(Day),
  /** The sessions that spent most in the last days, most recent spend first. */
  sessions: Schema.Array(SessionCost),
  today: Schema.Finite,
  month: Schema.Finite,
  /** The server's clock, ms since epoch: what a countdown is measured against. */
  now: Schema.Finite,
}).annotate({ identifier: "MollyUsage.State" })
export type State = typeof State.Type

/** The shares of a window at which the app warns, once per window. */
export const WARN_LEVELS = [0.8, 0.95] as const

const Empty = Schema.Struct({})

export const Definition = Rpc.define({
  id: "molly.usage",
  methods: {
    /** Everything above, from what the server holds now. The key's endpoint is asked at most once a minute. */
    state: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(State),
    },
    /** The same, asking the key's endpoint again even if the last answer is younger than a minute. */
    refresh: {
      input: Schema.toStandardSchemaV1(Empty),
      output: Schema.toStandardSchemaV1(State),
    },
  },
  events: {
    /** A meter moved: ask `state` again. */
    changed: { schema: Schema.toStandardSchemaV1(Empty) },
  },
})
