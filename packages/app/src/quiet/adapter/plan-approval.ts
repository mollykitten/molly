import type { PermissionMode } from "@/composer/permission-mode"
import type { QuietPlanApprovalOutcome } from "../session/model"

/** What each answer to a plan does: approving puts the session in this mode first, "Keep planning" changes nothing. */
export const PLAN_APPROVAL_MODE = { acceptEdits: "acceptEdits", manual: "manual" } as const satisfies Record<string, PermissionMode>

export type PlanAnswer = keyof typeof PLAN_APPROVAL_MODE | "keep"

/**
 * Answers the plan request. An approval changes the session's permission mode and only after that is accepted answers the
 * request `once`: the agent then runs in the mode the user approved, never in Plan. If the mode cannot be changed nothing
 * is answered and the plan stays open, with `failed` for the card to show. "Keep planning" answers `reject`, with the
 * user's edits as the message (none when the field is empty): the agent continues to plan.
 */
export async function answerPlan(input: {
  answer: PlanAnswer
  feedback?: string
  failed: string
  setMode: (mode: PermissionMode) => Promise<void>
  reply: (decision: "once" | "reject", message?: string) => void
}): Promise<QuietPlanApprovalOutcome> {
  if (input.answer === "keep") {
    input.reply("reject", input.feedback?.trim() || undefined)

    return { ok: true }
  }

  try {
    await input.setMode(PLAN_APPROVAL_MODE[input.answer])
  } catch {
    return { ok: false, error: input.failed }
  }

  input.reply("once")

  return { ok: true }
}
