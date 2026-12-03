export * as RoutingRules from "./rules.js"

import { refText, type Config, type Kind, type Ref } from "./config.js"

/** Why a rule did not change the model of a request. Shown to the user, so each is a plain phrase. */
export type Skipped = "different-provider" | "off" | "user-model"

export type Decision =
  /** The request is served by `model` instead of `from`. */
  | { readonly type: "routed"; readonly kind: Kind; readonly model: Ref; readonly from: Ref }
  /** A rule matched but could not be applied. Recorded so a route that silently never works does not stay hidden. */
  | { readonly type: "skipped"; readonly kind: Kind; readonly model: Ref; readonly from: Ref; readonly why: Skipped }
  /** No rule for this request, or it already uses the routed model: nothing to say. */
  | { readonly type: "none" }

const same = (a: Ref, b: Ref) => a.providerID === b.providerID && a.id === b.id

/** The model a kind is routed to: its own route, else the cheap model. */
export function target(config: Config, kind: Kind): Ref | undefined {
  return config.routes[kind] ?? config.cheap
}

/**
 * What to do with a request of this kind. The main turn (`primary`) is never routed: it uses the model the user
 * picked, and only an escalation the user accepts changes that. `explicit` is true when the user named a model for
 * this kind themselves (an `agents.title.model`), which a rule must not override.
 *
 * The resolve hook can only choose a model of the same provider as the request's own, because the credentials and
 * hooks of the selection stay with it. A rule that points at another provider is reported as skipped.
 */
export function decide(input: {
  readonly kind: "primary" | Kind
  readonly current: Ref
  readonly config: Config
  readonly explicit?: boolean
}): Decision {
  if (input.kind === "primary") return { type: "none" }
  const kind = input.kind
  const model = target(input.config, kind)
  if (model === undefined || same(model, input.current)) return { type: "none" }
  if (input.config.off.includes(kind)) return { type: "none" }
  if (input.explicit) return { type: "skipped", kind, model, from: input.current, why: "user-model" }
  if (model.providerID !== input.current.providerID)
    return { type: "skipped", kind, model, from: input.current, why: "different-provider" }
  return { type: "routed", kind, model, from: input.current }
}

const KIND_ROW: Record<Kind, string> = { title: "Titled by", compaction: "Summarized by", generate: "Answered by" }

const WHY: Record<Skipped, string> = {
  "different-provider": "another provider than the session's, which a request cannot switch to",
  off: "switched off",
  "user-model": "you chose a model for it",
}

/** The one-line transcript row for a decision, or undefined when there is nothing to show. */
export function row(decision: Decision): string | undefined {
  if (decision.type === "none") return undefined
  if (decision.type === "routed") return `${KIND_ROW[decision.kind]} ${refText(decision.model)} (routing rule)`
  return `Not routed to ${refText(decision.model)}: ${WHY[decision.why]}`
}
