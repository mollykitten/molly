import { Option, Schema } from "effect"
import type { ApprovalRequest } from "@opencode/ui/approval-card"

/** The part of a permission request the card needs. */
export type PermissionLike = {
  readonly action: string
  readonly resources: readonly string[]
  readonly message?: string | undefined
  readonly metadata?: unknown
}

/** The two fields of a request's metadata the cards read: the agent's reason to leave the sandbox, and the judge flag. */
const Metadata = Schema.Struct({ reason: Schema.optionalKey(Schema.Unknown), judge: Schema.optionalKey(Schema.Unknown) })

const isString = Schema.is(Schema.String)

const decodeMetadata = Schema.decodeUnknownOption(Metadata)

const EMPTY: typeof Metadata.Type = {}

/** The prefix the sandbox plugin puts on the reason of every request its classifier raised. */
export const SANDBOX_PREFIX = "[molly-sandbox]"

/** The action of the sandbox plugin's `sandbox_escape` tool. */
export const SANDBOX_ESCAPE = "sandbox.escape"

/**
 * Which card a permission request is. The sandbox plugin and the judge raise ordinary permission requests; what marks
 * them is the action (`sandbox.escape`), the `[molly-sandbox]` prefix on the message (the classifier raised the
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
