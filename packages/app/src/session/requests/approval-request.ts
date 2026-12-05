import { Option, Schema } from "effect"
import type { ApprovalRequest } from "@opencode/ui/approval-card"

/** The part of a permission request the card needs. */
export type PermissionLike = {
  readonly action: string
  readonly resources: readonly string[]
  readonly message?: string | undefined
  readonly metadata?: unknown
}

/**
 * The fields of a request's metadata the cards read: the agent's reason to leave the sandbox, the judge flag, and the plan
 * (markdown) the agent submitted for approval.
 */
const Metadata = Schema.Struct({
  reason: Schema.optionalKey(Schema.Unknown),
  judge: Schema.optionalKey(Schema.Unknown),
  plan: Schema.optionalKey(Schema.Unknown),
})

const isString = Schema.is(Schema.String)

const decodeMetadata = Schema.decodeUnknownOption(Metadata)

const EMPTY: typeof Metadata.Type = {}

/** The prefix the sandbox plugin puts on the reason of every request its classifier raised. */
export const SANDBOX_PREFIX = "[molly-sandbox]"

/** The actions of molly's routing cards: offer a stronger model, and a spend cap that was reached. */
export const ROUTING_ESCALATE = "molly.routing.escalate"

export const ROUTING_CAP = "molly.routing.cap"

const Routing = Schema.Struct({
  type: Schema.String,
  model: Schema.optionalKey(Schema.String),
  from: Schema.optionalKey(Schema.String),
  why: Schema.optionalKey(Schema.String),
  scope: Schema.optionalKey(Schema.String),
  text: Schema.optionalKey(Schema.String),
})

const decodeRouting = Schema.decodeUnknownOption(Schema.Struct({ routing: Routing }))

/** The action of the sandbox plugin's `sandbox_escape` tool. */
export const SANDBOX_ESCAPE = "sandbox.escape"

/** The action of the sandbox plugin's `submit_plan` tool: the agent's plan, waiting for the user's approval. */
export const PLAN_APPROVE = "plan.approve"

/**
 * Which card a permission request is. The sandbox plugin and the judge raise ordinary permission requests; what marks
 * them is the action (`sandbox.escape`, `plan.approve`), the `[molly-sandbox]` prefix on the message (the classifier raised the
 * request) and `metadata.judge` (the judge asks to run one of its checks). Everything else is a plain permission.
 */
export function approvalRequest(
  request: PermissionLike,
  fallback: { subject: string; scope: string; message?: string | undefined },
): ApprovalRequest {
  const metadata = Option.getOrElse(decodeMetadata(request.metadata), () => EMPTY)

  if (request.action === SANDBOX_ESCAPE) {
    return {
      type: "sandbox-escape",
      command: request.resources[0] ?? fallback.subject,
      agentReason: isString(metadata.reason) ? metadata.reason : "",
      source: request.action,
    }
  }

  if (request.action === PLAN_APPROVE) {
    return { type: "plan", plan: isString(metadata.plan) ? metadata.plan : "", source: request.action }
  }

  if (request.action === ROUTING_ESCALATE || request.action === ROUTING_CAP) {
    const routing = Option.getOrUndefined(Option.map(decodeRouting(request.metadata), (value) => value.routing))

    if (request.action === ROUTING_ESCALATE) {
      return {
        type: "escalate",
        model: routing?.model ?? request.resources[0] ?? fallback.subject,
        from: routing?.from ?? "",
        reason: routing?.why ?? fallback.message ?? "",
        source: "routing",
      }
    }

    const scope = routing?.scope ?? request.resources[0] ?? "session"

    return {
      type: "spend-cap",
      scope,
      text: routing?.text ? `${routing.text} this ${scope}` : fallback.subject,
      reason: `New model calls in this ${scope} stop until you raise the cap. Background work stays stopped.`,
      source: `routing · ${scope}`,
    }
  }

  const message = request.message?.trimStart()

  if (message?.startsWith(SANDBOX_PREFIX)) {
    return {
      type: "risky",
      command: fallback.subject,
      reason: message.slice(SANDBOX_PREFIX.length).trim(),
      source: request.action,
    }
  }

  return {
    type: "permission",
    subject: fallback.subject,
    scope: fallback.scope,
    source: metadata.judge === true ? `${request.action} · judge` : request.action,
    message: fallback.message,
  }
}
