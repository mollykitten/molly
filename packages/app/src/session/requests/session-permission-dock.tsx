import { Option, Schema } from "effect"
import type { PermissionRequest } from "@opencode/client/promise"
import { ApprovalRequestCard, type ApprovalDecision } from "@opencode/ui/approval-card"
import { useLanguage } from "@/runtime/i18n/language"
import { approvalRequest } from "./approval-request"

const decodeToolInput = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown))

const isString = Schema.is(Schema.String)

// The permission dock is the Quiet approval card: what is asked, why, and Allow once, Always for it, Deny.
export function SessionPermissionDock(props: {
  request: PermissionRequest
  responding: boolean
  onDecide: (response: "once" | "always" | "reject") => void
}) {
  const language = useLanguage()

  const toolDescription = () => {
    const key = `settings.permissions.tool.${props.request.action}.description`
    // SAFETY: an action without a curated description returns the key itself, which the check below detects.
    const value = language.t(key as Parameters<typeof language.t>[0])

    if (value === key) return undefined

    return value
  }

  // The user approves these exact arguments, so the whole input is shown; a shell command shows as itself.
  const subject = () => {
    const input = Option.match(decodeToolInput(props.request.metadata?.input), {
      onNone: () => ({}),
      onSome: (value) => value,
    })

    const command = "command" in input && isString(input.command) ? input.command : undefined

    if (command) return command

    const lines = Object.entries(input).map(([key, item]) => `${key}: ${isString(item) ? item : JSON.stringify(item)}`)

    return [...lines, ...props.request.resources].join("\n") || props.request.action
  }

  // "Run outside the sandbox" is a one-time grant: the sandbox plugin allows that exact command once.
  const decide = (decision: ApprovalDecision) => {
    if (decision === "always") return props.onDecide("always")

    if (decision === "once" || decision === "run-outside" || decision === "switch" || decision === "raise-once") return props.onDecide("once")

    props.onDecide("reject")
  }

  return (
    <ApprovalRequestCard
      disabled={props.responding}
      onDecide={decide}
      request={approvalRequest(props.request, {
        subject: subject(),
        // "Always" saves the request's patterns (`rm *`), so the button names those.
        scope: props.request.save?.join(", ") || (props.request.resources[0] ?? props.request.action),
        message: props.request.message ?? toolDescription(),
      })}
    />
  )
}
