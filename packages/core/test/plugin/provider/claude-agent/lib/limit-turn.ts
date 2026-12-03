import type { SDKMessage } from "@anthropic-ai/claude-agent-sdk"
import { FakeClaude } from "./fake-claude"

/** A recorded failed turn, rewritten into the messages Claude Code sends when a subscription limit refuses it. */
export function limitTurn() {
  const turn = FakeClaude.expectTurn({ recording: "api-error" })
  const replies: SDKMessage[] = []
  for (const message of turn.replies as SDKMessage[]) {
    if (message.type === "assistant" && message.error) {
      replies.push({
        type: "rate_limit_event",
        uuid: crypto.randomUUID(),
        session_id: message.session_id,
        rate_limit_info: { status: "rejected", rateLimitType: "seven_day", resetsAt: 1792800000 },
      })
      replies.push({ ...message, error: "rate_limit" as const })
      continue
    }
    if (message.type === "result" && message.subtype === "success") {
      replies.push({
        ...message,
        is_error: true,
        result: "You've hit your weekly limit · resets Mon 12:00am",
        api_error_status: 429,
      })
      continue
    }
    replies.push(message)
  }
  return { ...turn, replies }
}
