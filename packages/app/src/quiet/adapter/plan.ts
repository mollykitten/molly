import type { SessionMessageInfo } from "@opencode/client/promise"
import { Plan } from "@opencode/schema/molly-plan"
import type { SessionMetadata } from "@opencode/schema/session-metadata"
import type { QuietPlanModel, QuietPlanStatus } from "../session/model"
import { PLAN_TOOL } from "./turns"

// The plan of a session, as the window shows it. The agent edits it with `update_plan`; each completed call reports the
// whole plan as it stands in its metadata, so the latest call is the plan. Sessions keep the same plan in their own
// metadata (the sidebar reads it there), which also covers a transcript whose older messages are not loaded.

/**
 * The plan the latest completed `update_plan` call left, or none when the messages hold no such call. Messages from the
 * revert boundary on are not part of the conversation any more, so a call in them is not the plan.
 */
export function transcriptPlan(messages: readonly SessionMessageInfo[], boundary?: string): Plan.Plan | undefined {
  const end = boundary ? messages.findIndex((message) => message.id === boundary) : -1

  const call = messages
    .slice(0, end === -1 ? messages.length : end)
    .flatMap((message) => (message.type === "assistant" ? message.content : []))
    .findLast((part) => part.type === "tool" && part.name === PLAN_TOOL && part.state.status === "completed")

  if (call?.type !== "tool" || call.state.status !== "completed") return undefined

  return Plan.parse(call.state.metadata?.plan)
}

/**
 * What the window draws: the transcript's plan while it holds one, else the one stored with the session. While a revert
 * is pending the stored plan is the one the reverted turns made, so only the transcript speaks.
 */
export function sessionPlan(input: {
  messages: readonly SessionMessageInfo[]
  session: { readonly id: string; readonly metadata?: Readonly<SessionMetadata> } | undefined
  /** The message the session is reverted to, while a revert is pending. */
  boundary?: string
}): Plan.Plan {
  const found = transcriptPlan(input.messages, input.boundary)

  if (found) return found

  return input.session && !input.boundary ? Plan.read(input.session) : []
}

/** How far a session's stored plan is, for its sidebar row: only while the plan has steps left, so finished work stays quiet. */
export function sidebarProgress(
  session: { readonly id: string; readonly metadata?: Readonly<SessionMetadata> },
  /** The session is working or waits for the user; a plan left open after that shows muted. */
  live: boolean,
) {
  const plan = Plan.read(session)

  if (!Plan.isOpen(plan)) return undefined
  const { done, total } = Plan.progress(plan)

  return { done, total, live }
}

type ChildStatus = NonNullable<QuietPlanModel["steps"][number]["child"]>["status"]

/** The step the collapsed line speaks of: the one in progress, else the first waiting, else the last one done. */
const headline = (plan: Plan.Plan) =>
  plan.find((step) => step.status === "in_progress") ??
  plan.find((step) => step.status === "pending") ??
  plan.findLast((step) => step.status === "completed") ??
  plan[0]

export function planModel(input: {
  plan: Plan.Plan
  open: boolean
  onToggle: () => void
  t: (key: "title" | "count" | `status.${QuietPlanStatus}` | `child.${ChildStatus}`, params?: Record<string, string | number>) => string
  /** The state of a sub-session by id, when the window knows it. */
  childStatus: (sessionID: string) => ChildStatus | undefined
}): QuietPlanModel | undefined {
  const { plan, t } = input
  const current = headline(plan)

  if (!current) return undefined
  const { done, total } = Plan.progress(plan)

  return {
    title: t("title"),
    count: t("count", { done, total }),
    current: { text: current.content, status: current.status },
    open: input.open,
    steps: plan.map((step) => {
      const status = step.session ? input.childStatus(step.session) : undefined

      const row: QuietPlanModel["steps"][number] = {
        text: step.content,
        status: step.status,
        statusLabel: t(`status.${step.status}`),
      }

      if (status) row.child = { status, label: t(`child.${status}`) }

      return row
    }),
    onToggle: input.onToggle,
  }
}
