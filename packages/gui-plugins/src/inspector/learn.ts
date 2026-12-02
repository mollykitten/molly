import type { Learn } from "@opencode/plugin-molly-learn/rpc"
import type { ApprovalRequest } from "@opencode/ui/approval-card"
import type { SessionChrome } from "./model"

/** Where a candidate came from, as the key of the inspector's own strings. */
const FROM = { review: "learned.from.review", assistant: "learned.from.assistant" } as const

/**
 * The learner's data as the parts of the session chrome it fills: staged candidates wait for the user as approval
 * cards (Remember applies, Forget discards), and today's changes to the skills are the Learned today section.
 * Each card carries its candidate's id in `ref`, so a decision reaches the card's own candidate whatever the order.
 */
export function learnChrome(
  state: Learn.State,
  from: (key: (typeof FROM)[keyof typeof FROM]) => string,
): Pick<SessionChrome, "learned"> & { waiting: ApprovalRequest[] } {
  return {
    waiting: state.staged.map((candidate) => ({
      type: "learn",
      name: candidate.name,
      summary: candidate.summary || candidate.why,
      from: from(FROM[candidate.source]),
      flags: candidate.flags,
      detail: candidate.content,
      ref: candidate.id,
    })),
    learned: state.today.map((item) => ({
      entry: item.entry,
      name: item.name,
      summary: item.summary,
      action: item.action,
      undoable: item.undoable,
      undone: item.undone,
    })),
  }
}
