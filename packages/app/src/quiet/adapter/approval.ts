import { Option, Schema } from "effect"
import type { PermissionRequest } from "@opencode/client/promise"
import type { PermissionMode } from "@/composer/permission-mode"
import { approvalRequest } from "@/session/requests/approval-request"
import type { QuietApprovalModel } from "../session/model"
import { answerPlan } from "./plan-approval"
import { settingsApproval, settingsCard } from "./settings-approval"

const decodeToolInput = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Unknown))

const isString = Schema.is(Schema.String)

/** The action the sub-sessions plugin raises to offer a session of its own (`packages/plugin-team/src/sessions`). */
export const SUBSESSION_OFFER = "molly.subsession.offer"

const decodeOffer = Schema.decodeUnknownOption(
  Schema.Struct({
    subsession: Schema.Struct({
      type: Schema.Literal("offer"),
      title: Schema.String,
      worktree: Schema.optionalKey(Schema.Boolean),
      context: Schema.optionalKey(Schema.Literals(["fresh", "fork"])),
      model: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  }),
)

/** What the offer says about the session it would start, or nothing when the request is not a readable offer. */
export function subsessionOffer(request: Pick<PermissionRequest, "action" | "metadata">) {
  if (request.action !== SUBSESSION_OFFER) return undefined

  return Option.getOrUndefined(Option.map(decodeOffer(request.metadata), (value) => value.subsession))
}

type Translate = (key: string, params?: Record<string, string | number>) => string

/** The human names of Molly's team roles; another agent shows as its id. */
const ROLE_KEYS = new Map([
  ["scout", "quiet.role.scout"],
  ["researcher", "quiet.role.researcher"],
  ["implementer", "quiet.role.implementer"],
  ["verifier", "quiet.role.verifier"],
  ["code-reviewer", "quiet.role.codeReviewer"],
  ["advisor", "quiet.role.advisor"],
  ["explore", "quiet.role.explore"],
  ["general", "quiet.role.general"],
])

// The scope names what "always" covers, and it can be a whole message; a button shows its start.
const SCOPE_LABEL = 40

const shorten = (scope: string) => {
  const line = scope.split("\n")[0] ?? scope

  return line.length > SCOPE_LABEL ? `${line.slice(0, SCOPE_LABEL - 1).trimEnd()}…` : line
}

/** What the user approves: a shell command as itself, anything else as its arguments, then the resources. */
export function permissionSubject(request: Pick<PermissionRequest, "action" | "resources" | "metadata">) {
  const offer = subsessionOffer(request)

  if (offer) return offer.title

  const input = Option.match(decodeToolInput(request.metadata?.input), {
    onNone: () => ({}),
    onSome: (value) => value,
  })

  const command = "command" in input && isString(input.command) ? input.command : undefined

  if (command) return command

  const lines = Object.entries(input).map(([key, item]) => `${key}: ${isString(item) ? item : JSON.stringify(item)}`)

  return [...lines, ...request.resources].join("\n") || request.action
}

/**
 * The inline approval card of the Quiet conversation for a permission request: the same request, subject and answers
 * as the dock's unified card (which kind it is comes from `approvalRequest`), in the mockup's layout.
 */
export function quietApproval(input: {
  request: PermissionRequest
  t: Translate
  /** `message` goes with a refusal only: the user's words to the agent. */
  decide: (response: "once" | "always" | "reject", message?: string) => void
  /** Puts the session in a permission mode, for the plan card's approvals. Only the conversation can; elsewhere an approval changes nothing. */
  setMode?: (mode: PermissionMode) => Promise<void>
  /** An answer to the request is in flight (the plan card waits for it). */
  responding?: boolean
  /** Writes a proposed change to Molly's settings (the app's `settingsApply` call). Only the conversation can; elsewhere the card can only be rejected. */
  applySettings?: (card: { id: string; hash: string }, values: Record<string, string>) => Promise<void>
  /** The open session. A request from another one (a subagent of it) names the role that asks. */
  sessionID?: string
  /** The agent a session runs, for the role of a subagent that asks. */
  agentOf?: (sessionID: string) => string | undefined
  /** The open session's permission mode, when it is known. */
  mode?: PermissionMode
}): QuietApprovalModel {
  const { request, t } = input
  const subject = permissionSubject(request)
  const offer = subsessionOffer(request)
  const settings = settingsCard(request)

  // A change to Molly's own settings is applied by the person only: Apply writes it, then answers. The card has no primary
  // answer for the board to offer, and no "Always".
  if (settings) {
    return {
      title: t("quiet.settingsApproval.title"),
      meta: "molly_settings",
      hint: t("quiet.settingsApproval.hint"),
      primary: { label: t("quiet.settingsApproval.apply") },
      settings: settingsApproval({
        card: settings,
        requestID: request.id,
        t,
        decide: input.decide,
        apply: input.applySettings,
        responding: input.responding ?? false,
      }),
    }
  }

  // The brain offers a session of its own. The answer is "New session" (once) or "Do it here" (reject, a normal answer and
  // not a refusal); the server never approves an offer ahead of time, so there is no "always".
  if (offer) {
    return {
      title: t("quiet.subsessions.offer.title"),
      meta: offer.model ?? undefined,
      command: offer.title,
      hint: [
        t(offer.worktree === false ? "quiet.subsessions.offer.shared" : "quiet.subsessions.offer.worktree"),
        offer.context === "fork" ? t("quiet.subsessions.offer.fork") : undefined,
      ]
        .filter(Boolean)
        .join(" "),
      primary: { label: t("quiet.subsessions.offer.start"), onSelect: () => input.decide("once") },
      deny: { label: t("quiet.subsessions.offer.here"), onSelect: () => input.decide("reject") },
      icon: "session",
    }
  }

  const scope = request.resources[0] ?? request.action

  const card = approvalRequest(request, { subject, scope, message: request.message })

  const once = { label: t("ui.permission.allowOnce"), onSelect: () => input.decide("once") }
  // "Always" saves the request's patterns (`rm *`), not the one command, so the button names those; with none it would save nothing.
  const saved = request.save?.join(", ")

  const always = saved
    ? { label: t("ui.approval.action.always", { scope: shorten(saved) }), onSelect: () => input.decide("always") }
    : undefined

  const deny = { label: t("ui.permission.deny"), onSelect: () => input.decide("reject") }

  // A subagent's question shows in this session's card. It says which role asks, and in Bypass permissions why the mode did not
  // answer: the mode answers for this session only, and roles that only read or run in the sandbox ask the person themselves.
  const agent = input.sessionID && request.sessionID !== input.sessionID ? input.agentOf?.(request.sessionID) : undefined
  const roleKey = agent && ROLE_KEYS.get(agent)
  const role = roleKey ? t(roleKey) : agent
  const asked = role ? t("quiet.approval.askedBy", { role }) : undefined
  const bypass = role && input.mode === "bypass" ? t("quiet.approval.subagentBypass") : undefined

  const fromSubagent = (model: QuietApprovalModel): QuietApprovalModel =>
    asked
      ? {
          ...model,
          meta: [asked, model.meta].filter(Boolean).join(" · "),
          hint: [model.hint, bypass].filter(Boolean).join(" ") || undefined,
        }
      : model

  // A plan is approved into a mode the user picks (Accept edits or Manual), so it has no "Always"; the card has no primary
  // answer for the board to offer either: the plan is read in the conversation.
  if (card.type === "plan") {
    const answer = (choice: "acceptEdits" | "manual" | "keep", feedback?: string) =>
      answerPlan({
        answer: choice,
        feedback,
        failed: t("quiet.planApproval.modeFailed"),
        setMode: input.setMode ?? (async () => undefined),
        reply: input.decide,
      })

    return {
      title: t("quiet.planApproval.title"),
      primary: { label: t("quiet.planApproval.approveAcceptEdits") },
      plan: {
        id: request.id,
        text: card.plan,
        responding: input.responding ?? false,
        acceptEdits: { label: t("quiet.planApproval.approveAcceptEdits"), onSelect: () => answer("acceptEdits") },
        manual: { label: t("quiet.planApproval.approveManual"), onSelect: () => answer("manual") },
        keep: {
          label: t("quiet.planApproval.keep"),
          placeholder: t("quiet.planApproval.keep.placeholder"),
          send: t("quiet.planApproval.keep.send"),
          onSend: (feedback) => answer("keep", feedback),
        },
      },
    }
  }

  if (card.type === "sandbox-escape") {
    return fromSubagent({
      title: t("ui.approval.kind.sandbox"),
      meta: card.source,
      command: card.command,
      hint: [t("ui.approval.reason.escape"), card.agentReason && t("ui.approval.agentSays", { reason: card.agentReason })]
        .filter(Boolean)
        .join(" "),
      primary: { label: t("ui.approval.action.runOutside"), onSelect: () => input.decide("once") },
      deny,
    })
  }

  if (card.type === "escalate") {
    return fromSubagent({
      title: t("ui.approval.kind.escalate", { model: card.model }),
      meta: card.source,
      command: `${card.from}  →  ${card.model}`,
      hint: card.reason,
      primary: { label: t("ui.approval.action.switch"), onSelect: () => input.decide("once") },
      deny: { label: t("ui.approval.action.keep", { model: card.from }), onSelect: () => input.decide("reject") },
    })
  }

  // A spend cap stops by default: raising it is the user's call every time, so Stop is the filled answer.
  if (card.type === "spend-cap") {
    return fromSubagent({
      title: t("ui.approval.kind.spendCap"),
      meta: card.source,
      command: card.text,
      hint: card.reason,
      primary: { label: t("ui.approval.action.raiseOnce"), onSelect: () => input.decide("once") },
      deny: { label: t("ui.approval.action.stop"), onSelect: () => input.decide("reject") },
      risky: true,
      icon: "meter",
    })
  }

  if (card.type === "risky") {
    return fromSubagent({
      title: t("ui.approval.kind.risky"),
      meta: card.source,
      command: card.command,
      hint: card.reason,
      primary: once,
      deny,
      risky: true,
    })
  }

  const shell = request.action === "bash" || request.action === "shell"

  return fromSubagent({
    title: shell ? t("ui.approval.kind.command") : t("ui.approval.kind.permission"),
    meta: card.type === "permission" ? card.source : undefined,
    command: subject,
    hint: card.type === "permission" ? card.message : undefined,
    primary: once,
    secondary: always,
    deny,
  })
}

/**
 * The primary action of a waiting card on the board: the inline card's own primary answer (its label, its variant), given
 * through the same `decide`. A card that has no primary answer to give has no action on the board either.
 */
export function waitingAction(input: Parameters<typeof quietApproval>[0]) {
  const primary = quietApproval(input).primary

  return primary.onSelect ? { label: primary.label, onSelect: primary.onSelect } : undefined
}
