import { For, Show } from "solid-js"
import { ApprovalRequestCard, type ApprovalDecision, type ApprovalRequest } from "@opencode/ui/approval-card"
import { Icon } from "@opencode/ui/icon"
import { StateMark, type StateMarkName } from "@opencode/ui/state-mark"
import type en from "./i18n/en"
import type { ChangeRow, SessionChrome } from "./model"

type Key = keyof typeof en

/** The plugin's translate function, or the Lab's. */
export type Translate = (key: Key, params?: Record<string, string | number>) => string

const CHECK_STATES = {
  pending: { mark: "pending", key: "status.checks.pending" },
  running: { mark: "running", key: "status.checks.running" },
  round: { mark: "running", key: "status.checks.round" },
  passed: { mark: "done", key: "status.checks.passed" },
  "needs-you": { mark: "waiting", key: "status.checks.needsYou" },
} as const satisfies Record<NonNullable<SessionChrome["checks"]>["state"], { mark: StateMarkName; key: Key }>

const checkState = (checks: NonNullable<SessionChrome["checks"]>) => CHECK_STATES[checks.state]

/**
 * The two statuses in the session header, text with an icon: the sandbox and the judge. Each is absent when it does
 * not apply to the session.
 */
export function HeaderStatus(props: { t: Translate; chrome: SessionChrome }) {
  return (
    <div data-component="quiet-status">
      <Show when={props.chrome.sandbox}>
        {(mode) => (
          <span data-slot="status-sandbox" data-state={mode() === "on" ? "on" : "warning"}>
            <Show when={mode() === "on"} fallback={<StateMark state="warning" />}>
              <Icon name="shield" size="small" />
            </Show>
            {props.t(mode() === "on" ? "status.sandbox.on" : "status.sandbox.off")}
          </span>
        )}
      </Show>
      <Show when={props.chrome.checks}>
        {(checks) => (
          <span data-slot="status-checks" data-state={checkState(checks()).mark}>
            <StateMark state={checkState(checks()).mark} />
            {props.t(checks().state === "round" && !checks().of ? "status.checks.roundOnly" : checkState(checks()).key, {
              round: checks().round ?? 0,
              of: checks().of ?? 0,
            })}
          </span>
        )}
      </Show>
    </div>
  )
}

/** Screen 07: one panel of plain sections. A section without data is left out. */
export function InspectorView(props: {
  t: Translate
  /** Sample state: the controls of sections that have no backend yet show, so the screen reads like the design. */
  demo?: boolean
  changes: readonly ChangeRow[]
  chrome: SessionChrome
  onFullDiff?: () => void
  onTeamDetails?: () => void
  onRunChecks?: () => void
  /** Rolls back one ledger entry of the learner. */
  onUndo?: (entry: string) => void
  onDecide?: (request: ApprovalRequest, decision: ApprovalDecision) => void
}) {
  return (
    <div data-component="quiet-inspector">
      <Show when={props.chrome.waiting?.length}>
        <section data-slot="inspector-section">
          <div data-slot="inspector-head">
            <h3>{props.t("waiting.title")}</h3>
            <span data-slot="inspector-count">{props.chrome.waiting?.length}</span>
          </div>
          <For each={props.chrome.waiting}>
            {(request) => (
              <ApprovalRequestCard request={request} onDecide={(decision) => props.onDecide?.(request, decision)} />
            )}
          </For>
        </section>
      </Show>

      <section data-slot="inspector-section">
        <div data-slot="inspector-head">
          <h3>{props.t("changes.title")}</h3>
          <Show when={props.changes.length > 0 && props.onFullDiff}>
            <button type="button" onClick={() => props.onFullDiff?.()}>
              {props.t("changes.full")}
            </button>
          </Show>
        </div>
        <Show when={props.changes.length > 0} fallback={<span data-slot="inspector-muted">{props.t("changes.empty")}</span>}>
          <For each={props.changes}>
            {(diff) => (
              <div data-slot="inspector-row">
                <span data-slot="inspector-file">{diff.file}</span>
                <span data-slot="inspector-counts">
                  <Show when={diff.additions > 0}>
                    <span data-kind="add">+{diff.additions}</span>
                  </Show>{" "}
                  <Show when={diff.deletions > 0}>
                    <span data-kind="del">−{diff.deletions}</span>
                  </Show>
                </span>
              </div>
            )}
          </For>
        </Show>
      </section>

      <Show when={props.chrome.checkRows?.length}>
        <section data-slot="inspector-section">
          <div data-slot="inspector-head">
            <h3>{props.t("checks.title")}</h3>
            <Show when={props.demo || props.onRunChecks}>
              <button type="button" onClick={() => props.onRunChecks?.()}>
                {props.t("checks.run")}
              </button>
            </Show>
          </div>
          <For each={props.chrome.checkRows}>
            {(row) => (
              <div data-slot="inspector-row">
                <span data-slot="inspector-check" data-state={row.state}>
                  <StateMark state={row.state} />
                  {row.name}
                </span>
                <span data-slot="inspector-muted">{row.result}</span>
              </div>
            )}
          </For>
        </section>
      </Show>

      <Show when={props.chrome.plan?.length}>
        <section data-slot="inspector-section">
          <h3>{props.t("plan.title")}</h3>
          <For each={props.chrome.plan}>
            {(item) => (
              <div data-slot="inspector-plan" data-done={item.done ? "" : undefined}>
                <StateMark state={item.done ? "done" : "pending"} size={16} />
                {item.text}
              </div>
            )}
          </For>
        </section>
      </Show>

      <Show when={props.chrome.team?.length}>
        <section data-slot="inspector-section">
          <div data-slot="inspector-head">
            <h3>{props.t("team.title")}</h3>
            <Show when={props.onTeamDetails}>
              <button type="button" onClick={() => props.onTeamDetails?.()}>
                {props.t("team.details")}
              </button>
            </Show>
          </div>
          <For each={props.chrome.team}>
            {(row) => (
              <div data-slot="inspector-row">
                <span>
                  {row.name} <span data-slot="inspector-muted">· {row.role}</span>
                </span>
                <span data-slot="inspector-team-state" data-state={row.state}>
                  <StateMark state={row.state} />
                  {props.t(`team.${row.word}`)}
                </span>
              </div>
            )}
          </For>
        </section>
      </Show>

      <Show when={props.chrome.learned?.length}>
        <section data-slot="inspector-learned">
          <h3>
            {props.t("learned.title")} <span data-slot="inspector-accent">{props.t("learned.accent")}</span>
          </h3>
          <For each={props.chrome.learned}>
            {(learned) => (
              <div data-slot="inspector-learned-item">
                <div data-slot="inspector-skill">
                  {learned.name}
                  <Show when={learned.undone}>
                    <span data-slot="inspector-muted"> · {props.t("learned.undone")}</span>
                  </Show>
                  <Show when={!learned.undone && learned.action !== "create"}>
                    <span data-slot="inspector-muted"> · {props.t(`learned.${learned.action}`)}</span>
                  </Show>
                </div>
                <Show when={learned.summary}>
                  <p>{learned.summary}</p>
                </Show>
                <Show when={props.demo || (learned.undoable && props.onUndo)}>
                  <div data-slot="inspector-learned-actions">
                    <Show
                      when={props.demo}
                      fallback={
                        <button type="button" onClick={() => props.onUndo?.(learned.entry)}>
                          {props.t("learned.undo")}
                        </button>
                      }
                    >
                      <button type="button" data-emphasis="inverse">
                        {props.t("learned.remember")}
                      </button>
                      <button type="button">{props.t("learned.forget")}</button>
                    </Show>
                  </div>
                </Show>
              </div>
            )}
          </For>
        </section>
      </Show>

      <Show when={props.chrome.context}>
        {(context) => (
          <section data-slot="inspector-meter">
            <div data-slot="inspector-bar">
              <div style={{ width: `${context().share}%` }} />
            </div>
            <div data-slot="inspector-meter-line">
              <span>{props.t("context.line", { used: context().used, limit: context().limit, cache: context().cache })}</span>
              <span>{context().cost}</span>
            </div>
          </section>
        )}
      </Show>
    </div>
  )
}
