import { For, Match, Show, Switch, type JSX } from "solid-js"
import { Icon, type IconProps } from "@opencode/ui/icon"
import { useI18n } from "../context/i18n"
import { StateMark, type StateMarkName } from "./state-mark"
import "./approval-card.css"

/**
 * How an action looks. One filled accent button per card, an outline for the scoped alternative, plain text for the
 * refusal; a risky card flips it: the refusal is the inverse-filled default and the allowance is an outline.
 */
export type ApprovalEmphasis = "accent" | "inverse" | "outline" | "text"

export interface ApprovalAction<Id extends string = string> {
  readonly id: Id
  readonly label: string
  readonly emphasis: ApprovalEmphasis
}

/** The shell of every approval card: the kind line, the subject, the reason and the actions, in that order. */
export function ApprovalCard<Id extends string>(props: {
  icon: IconProps["name"]
  title: string
  /** Where the card comes from, such as `build · sandbox on`; muted, on the right of the kind line. */
  source?: string
  /** What exactly is being decided. */
  children: JSX.Element
  /** Why it asks, in one line; the warning tone carries the risk, never a banner. */
  reason?: string
  reasonTone?: "muted" | "warn"
  actions: readonly ApprovalAction<Id>[]
  disabled?: boolean
  onAction: (id: Id) => void
}) {
  return (
    <article data-component="approval-card">
      <div data-slot="approval-kind">
        <span data-slot="approval-title">
          <Icon name={props.icon} />
          {props.title}
        </span>
        <Show when={props.source}>
          <span data-slot="approval-source">{props.source}</span>
        </Show>
      </div>
      {props.children}
      <Show when={props.reason}>
        <div data-slot="approval-reason" data-tone={props.reasonTone ?? "muted"}>
          {props.reason}
        </div>
      </Show>
      <div data-slot="approval-actions">
        <For each={props.actions}>
          {(action) => (
            <button
              type="button"
              data-emphasis={action.emphasis}
              disabled={props.disabled}
              onClick={() => props.onAction(action.id)}
            >
              {action.label}
            </button>
          )}
        </For>
      </div>
    </article>
  )
}

export interface ApprovalCheck {
  readonly name: string
  readonly state: Extract<StateMarkName, "done" | "failed" | "warning">
  readonly text?: string
}

/**
 * Every moment the agent stops for a decision. The first four come from the sandbox, the permission dock, the
 * classifier and the learner; the last two from the judge and from the brain.
 */
export type ApprovalRequest =
  | { type: "command"; command: string; scope: string; source: string; sandbox: boolean; message?: string }
  | { type: "permission"; subject: string; scope: string; source: string; message?: string }
  | { type: "sandbox-escape"; command: string; agentReason: string; source: string }
  | { type: "risky"; command: string; reason: string; source: string }
  /** The agent's plan (markdown), waiting for approval. Only the Quiet transcript draws it; the dock has no copy of it. */
  | { type: "plan"; plan: string; source: string }
  | {
      type: "learn"
      name: string
      summary: string
      from: string
      /** Risk flags from the learner's scan. A flagged candidate is read first, so Remember is not the primary action. */
      flags?: readonly string[]
      /** The learner can edit a candidate before it applies. Without that, Edit is not offered. */
      editable?: boolean
      /** The full text of the skill, shown on request, so what is remembered can be read first. */
      detail?: string
      /** What the host maps the card back to, such as a candidate id; the card never reads it. */
      ref?: string
    }
  | { type: "judge"; checks: readonly ApprovalCheck[]; reason: string }
  | { type: "brain"; question: string; context: string; source: string; answers: readonly [string, string] }
  /** The next main turn offers a stronger model after the work failed again and again. Nothing switches until the user says so. */
  | { type: "escalate"; model: string; from: string; reason: string; source: string }
  /** A spend cap is reached. Stop is the default: spending more is the user's decision, every time. */
  | { type: "spend-cap"; scope: string; text: string; reason: string; source: string }

/** The decision ids a card reports through `onDecide`. */
export type ApprovalDecision =
  | "once"
  | "always"
  | "deny"
  | "run-outside"
  | "remember"
  | "edit"
  | "forget"
  | "accept"
  | "send-back"
  | "open-checks"
  | "answer-1"
  | "answer-2"
  | "open-advice"
  | "switch"
  | "keep"
  | "raise-once"
  | "stop"

function isType<Type extends ApprovalRequest["type"]>(
  request: ApprovalRequest,
  type: Type,
): request is Extract<ApprovalRequest, { type: Type }> {
  return request.type === type
}

/**
 * One approval card for every source (screen 12 of the Quiet design). Pass the request; the card picks the kind
 * line, the subject, the reason and the action order for it, and reports the decision.
 */
export function ApprovalRequestCard(props: {
  request: ApprovalRequest
  disabled?: boolean
  onDecide: (decision: ApprovalDecision) => void
}) {
  const i18n = useI18n()
  const decide = (id: ApprovalDecision) => props.onDecide(id)

  const pick = <Type extends ApprovalRequest["type"]>(type: Type) => {
    const request = props.request

    return isType(request, type) ? request : undefined
  }

  const code = (value: string, multiline?: boolean) => (
    <div data-slot="approval-code" data-multiline={multiline ? "" : undefined}>
      {value}
    </div>
  )

  return (
    <Switch>
      <Match when={pick("command")}>
        {(item) => (
          <ApprovalCard
            icon="terminal"
            title={i18n.t("ui.approval.kind.command")}
            source={item().source}
            reason={item().sandbox ? i18n.t("ui.approval.reason.sandbox") : item().message}
            disabled={props.disabled}
            actions={[
              { id: "once", label: i18n.t("ui.permission.allowOnce"), emphasis: "accent" },
              { id: "always", label: i18n.t("ui.approval.action.always", { scope: item().scope }), emphasis: "outline" },
              { id: "deny", label: i18n.t("ui.permission.deny"), emphasis: "text" },
            ]}
            onAction={decide}
          >
            {code(item().command)}
          </ApprovalCard>
        )}
      </Match>
      <Match when={pick("permission")}>
        {(item) => (
          <ApprovalCard
            icon="shield"
            title={i18n.t("ui.approval.kind.permission")}
            source={item().source}
            reason={item().message}
            disabled={props.disabled}
            actions={[
              { id: "once", label: i18n.t("ui.permission.allowOnce"), emphasis: "accent" },
              { id: "always", label: i18n.t("ui.approval.action.always", { scope: item().scope }), emphasis: "outline" },
              { id: "deny", label: i18n.t("ui.permission.deny"), emphasis: "text" },
            ]}
            onAction={decide}
          >
            {code(item().subject, true)}
          </ApprovalCard>
        )}
      </Match>
      <Match when={pick("sandbox-escape")}>
        {(item) => (
          <ApprovalCard
            icon="shield"
            title={i18n.t("ui.approval.kind.sandbox")}
            source={item().source}
            reason={i18n.t("ui.approval.reason.escape")}
            disabled={props.disabled}
            actions={[
              { id: "run-outside", label: i18n.t("ui.approval.action.runOutside"), emphasis: "accent" },
              { id: "deny", label: i18n.t("ui.permission.deny"), emphasis: "text" },
            ]}
            onAction={decide}
          >
            {code(item().command)}
            <div data-slot="approval-note">{i18n.t("ui.approval.agentSays", { reason: item().agentReason })}</div>
          </ApprovalCard>
        )}
      </Match>
      <Match when={pick("risky")}>
        {(item) => (
          <ApprovalCard
            icon="warning"
            title={i18n.t("ui.approval.kind.risky")}
            source={item().source}
            reason={item().reason}
            reasonTone="warn"
            disabled={props.disabled}
            actions={[
              { id: "deny", label: i18n.t("ui.permission.deny"), emphasis: "inverse" },
              { id: "once", label: i18n.t("ui.permission.allowOnce"), emphasis: "outline" },
            ]}
            onAction={decide}
          >
            {code(item().command)}
          </ApprovalCard>
        )}
      </Match>
      <Match when={pick("learn")}>
        {(item) => (
          <ApprovalCard
            icon="brain"
            title={i18n.t("ui.approval.kind.learn")}
            source={i18n.t("ui.approval.source.learn")}
            reason={i18n.t("ui.approval.reason.learn", { from: item().from })}
            disabled={props.disabled}
            actions={[
              {
                id: "remember",
                label: i18n.t("ui.approval.action.remember"),
                emphasis: item().flags?.length ? "outline" : "accent",
              },
              ...(item().editable ? [{ id: "edit" as const, label: i18n.t("ui.approval.action.edit"), emphasis: "outline" as const }] : []),
              { id: "forget", label: i18n.t("ui.approval.action.forget"), emphasis: "text" },
            ]}
            onAction={decide}
          >
            <div data-slot="approval-skill">
              <span data-slot="approval-skill-name">{item().name}</span>
              <div data-slot="approval-note">{item().summary}</div>
              <Show when={item().detail}>
                <details data-slot="approval-detail">
                  <summary>{i18n.t("ui.approval.showText")}</summary>
                  <pre>{item().detail}</pre>
                </details>
              </Show>
              <Show when={item().flags?.length}>
                <div data-slot="approval-note" data-tone="warn">
                  {i18n.t("ui.approval.flags", { flags: item().flags?.join(", ") ?? "" })}
                </div>
              </Show>
            </div>
          </ApprovalCard>
        )}
      </Match>
      <Match when={pick("judge")}>
        {(item) => (
          <ApprovalCard
            icon="circle-check"
            title={i18n.t("ui.approval.kind.judge")}
            source={i18n.t("ui.approval.source.judge")}
            reason={item().reason}
            reasonTone="warn"
            disabled={props.disabled}
            actions={[
              { id: "accept", label: i18n.t("ui.approval.action.accept"), emphasis: "accent" },
              { id: "send-back", label: i18n.t("ui.approval.action.sendBack"), emphasis: "outline" },
              { id: "open-checks", label: i18n.t("ui.approval.action.openChecks"), emphasis: "text" },
            ]}
            onAction={decide}
          >
            <div data-slot="approval-checks">
              <For each={item().checks}>
                {(check) => (
                  <div data-slot="approval-check" data-state={check.state}>
                    <StateMark state={check.state} />
                    <span>
                      <Show when={check.text} fallback={check.name}>
                        <span data-slot="approval-check-name">{check.name}</span> <span data-slot="approval-muted">{check.text}</span>
                      </Show>
                    </span>
                  </div>
                )}
              </For>
            </div>
          </ApprovalCard>
        )}
      </Match>
      <Match when={pick("brain")}>
        {(item) => (
          <ApprovalCard
            icon="comment"
            title={i18n.t("ui.approval.kind.brain")}
            source={item().source}
            reason={i18n.t("ui.approval.reason.brain")}
            disabled={props.disabled}
            actions={[
              { id: "answer-1", label: item().answers[0], emphasis: "accent" },
              { id: "answer-2", label: item().answers[1], emphasis: "outline" },
              { id: "open-advice", label: i18n.t("ui.approval.action.openAdvice"), emphasis: "text" },
            ]}
            onAction={decide}
          >
            <div data-slot="approval-question">
              <div>{item().question}</div>
              <div data-slot="approval-note">{item().context}</div>
            </div>
          </ApprovalCard>
        )}
      </Match>
      <Match when={pick("escalate")}>
        {(item) => (
          <ApprovalCard
            icon="brain"
            title={i18n.t("ui.approval.kind.escalate", { model: item().model })}
            source={item().source}
            reason={item().reason}
            disabled={props.disabled}
            actions={[
              { id: "switch", label: i18n.t("ui.approval.action.switch"), emphasis: "accent" },
              { id: "keep", label: i18n.t("ui.approval.action.keep", { model: item().from }), emphasis: "text" },
            ]}
            onAction={decide}
          >
            {code(`${item().from}  →  ${item().model}`)}
          </ApprovalCard>
        )}
      </Match>
      <Match when={pick("spend-cap")}>
        {(item) => (
          <ApprovalCard
            icon="warning"
            title={i18n.t("ui.approval.kind.spendCap")}
            source={item().source}
            reason={item().reason}
            reasonTone="warn"
            disabled={props.disabled}
            actions={[
              { id: "stop", label: i18n.t("ui.approval.action.stop"), emphasis: "inverse" },
              { id: "raise-once", label: i18n.t("ui.approval.action.raiseOnce"), emphasis: "outline" },
            ]}
            onAction={decide}
          >
            {code(item().text)}
          </ApprovalCard>
        )}
      </Match>
    </Switch>
  )
}
