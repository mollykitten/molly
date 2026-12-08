export * as RoutingRules from "./rules.js"

import { refText, type Config, type Kind, type Ref } from "./config.js"

/** Why a rule did not change the model of a request. Shown to the user, so each is a plain phrase. */
export type Skipped = "different-provider" | "off" | "user-model"

export type Decision =
  /**
   * The request is served by `model` instead of `from`. `instead` is the rule's own model when it belongs to another
   * provider and `model` is the session provider's model of the same line.
   */
  | { readonly type: "routed"; readonly kind: Kind; readonly model: Ref; readonly from: Ref; readonly instead?: Ref }
  /** A rule matched but could not be applied. Recorded so a route that silently never works does not stay hidden. */
  | { readonly type: "skipped"; readonly kind: Kind; readonly model: Ref; readonly from: Ref; readonly why: Skipped }
  /** No rule for this request, or it already uses the routed model: nothing to say. */
  | { readonly type: "none" }

/** A model of the catalog, as much of it as the choice below reads. */
export interface Listed {
  readonly providerID: string
  readonly id: string
  /** What the model produces; unset means chat. */
  readonly type?: string
  readonly enabled?: boolean
  readonly status?: string
  readonly cost?: ReadonlyArray<{ readonly input: number; readonly output: number }>
  readonly time?: { readonly released: number }
}

const same = (a: Ref, b: Ref) => a.providerID === b.providerID && a.id === b.id

/** The model a kind is routed to: its own route, else the cheap model. */
export function target(config: Config, kind: Kind): Ref | undefined {
  return config.routes[kind] ?? config.cheap
}

// The cheap lines of the model makers. A model id carries its line as a word: `claude-haiku-5-5`, `gemini-3-flash`.
const LINES = ["haiku", "flash", "mini", "nano", "lite", "air"]
const name = (id: string) => id.slice(id.lastIndexOf("/") + 1).toLowerCase()
const words = (id: string) => name(id).split(/[^a-z0-9]+/)
/** The words that name a model's maker and line, without its version: `deepseek-v4.1-flash` -> deepseek, flash. */
const names = (id: string) => words(id).filter((word) => /^[a-z]+$/.test(word))
const lineOf = (id: string) => words(id).find((word) => LINES.includes(word))
/** Per million tokens, input and output together. 0 for a model that is free, not priced or not in the catalog. */
const price = (model: Listed | undefined) => {
  const first = model?.cost?.[0]
  return first ? Math.max(first.input + first.output, 0) : 0
}
// A fixed locale and a total order: the same catalog always gives the same pick, whatever the machine's locale.
const collator = new Intl.Collator("en", { numeric: true })
const byID = (a: string, b: string) => collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)

/**
 * The session provider's own model standing in for a rule's model of another provider: the same model under this
 * provider (`claude-agent/haiku` -> `subq/haiku`), else a model of its line (`claude-agent/haiku` ->
 * `subq/claude-haiku-5-5`). A model of the line carries every word of the rule model's name, so on a gateway a
 * `deepseek-v4-flash` rule never lands on another maker's `glm-5.3-flash`; the one with the fewest other words wins (the
 * plain model over its `-abliterated` or `-fast` kin), then the cheaper, then the newest. Only a chat model the catalog
 * lists, enabled and not deprecated, and never one that costs more than the session's model: a model that is free, not
 * priced or not in the catalog counts as 0, so a free session never gets a paid stand-in. Undefined when there is none:
 * a guess by price alone could pick anything.
 */
export function sameProvider(model: Ref, current: Ref, available: ReadonlyArray<Listed>): Ref | undefined {
  const session = available.find((item) => same(item, current))
  const ceiling = price(session)
  const pool = available.filter(
    (item) =>
      item.providerID === current.providerID &&
      item.id !== current.id &&
      (item.type === undefined || item.type === "chat") &&
      item.enabled !== false &&
      item.status !== "deprecated" &&
      price(item) <= ceiling,
  )
  const wanted = names(model.id)
  const extra = (item: Listed) => names(item.id).filter((word) => !wanted.includes(word)).length
  const pick = (items: ReadonlyArray<Listed>) => {
    const found = [...items].sort(
      (a, b) =>
        extra(a) - extra(b) ||
        price(a) - price(b) ||
        (b.time?.released ?? 0) - (a.time?.released ?? 0) ||
        byID(b.id, a.id),
    )[0]
    return found && { providerID: found.providerID, id: found.id }
  }
  const exact = pool.filter((item) => name(item.id) === name(model.id))
  if (exact.length > 0) return pick(exact)
  const line = lineOf(model.id)
  // The session's model already is of that line: it is as cheap as the rule asks for.
  if (line === undefined || words(current.id).includes(line)) return undefined
  return pick(pool.filter((item) => wanted.every((word) => words(item.id).includes(word))))
}

/**
 * What to do with a request of this kind. The main turn (`primary`) is never routed: it uses the model the user
 * picked, and only an escalation the user accepts changes that. `explicit` is true when the user named a model for
 * this kind themselves (an `agents.title.model`), which a rule must not override.
 *
 * The resolve hook can only choose a model of the same provider as the request's own, because the credentials and
 * hooks of the selection stay with it. A rule that points at another provider is served by the session provider's
 * model of the same line when `available` lists one (see {@link sameProvider}), else it is reported as skipped.
 */
export function decide(input: {
  readonly kind: "primary" | Kind
  readonly current: Ref
  readonly config: Config
  readonly explicit?: boolean
  /** The catalog, read only when the rule's model belongs to another provider. */
  readonly available?: ReadonlyArray<Listed>
}): Decision {
  if (input.kind === "primary") return { type: "none" }
  const kind = input.kind
  const model = target(input.config, kind)
  if (model === undefined || same(model, input.current)) return { type: "none" }
  if (input.config.off.includes(kind)) return { type: "none" }
  if (input.explicit) return { type: "skipped", kind, model, from: input.current, why: "user-model" }
  if (model.providerID !== input.current.providerID) {
    const local = input.available && sameProvider(model, input.current, input.available)
    if (local === undefined) return { type: "skipped", kind, model, from: input.current, why: "different-provider" }
    return { type: "routed", kind, model: local, from: input.current, instead: model }
  }
  return { type: "routed", kind, model, from: input.current }
}

/** Whether a decision needs the catalog: its rule points at another provider than the request's. */
export function needsCatalog(config: Config, kind: "primary" | Kind, current: Ref): boolean {
  if (kind === "primary") return false
  const model = target(config, kind)
  return model !== undefined && model.providerID !== current.providerID
}

/**
 * Whether the decision is left out of the transcript and only listed in the Team section. A skip for another
 * provider says the same thing in every session of that provider, and the session's own model did the work.
 */
export function quiet(decision: Decision): boolean {
  return decision.type === "skipped" && decision.why === "different-provider"
}

const KIND_ROW: Record<Kind, string> = { title: "Titled by", compaction: "Summarized by", generate: "Answered by" }

const WHY: Record<Skipped, string> = {
  "different-provider":
    "another provider than the session's, and the session's provider has no model like it, so the session's model did it",
  off: "switched off",
  "user-model": "you chose a model for it",
}

/** The one-line transcript row for a decision, or undefined when there is nothing to show. */
export function row(decision: Decision): string | undefined {
  if (decision.type === "none") return undefined
  if (decision.type === "routed")
    return decision.instead
      ? `${KIND_ROW[decision.kind]} ${refText(decision.model)} (routing rule, in place of ${refText(decision.instead)} of another provider)`
      : `${KIND_ROW[decision.kind]} ${refText(decision.model)} (routing rule)`
  return `Not routed to ${refText(decision.model)}: ${WHY[decision.why]}`
}
