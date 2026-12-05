import { Show } from "solid-js"
import { Icon } from "@opencode/ui/icon"
import { StateMark, type StateMarkName } from "@opencode/ui/state-mark"
import type en from "./i18n/en"
import type { SessionChrome } from "./model"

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

const PERMISSION_LABELS = {
  manual: "status.permission.manual",
  acceptEdits: "status.permission.acceptEdits",
  plan: "status.permission.plan",
  auto: "status.permission.auto",
  bypass: "status.permission.bypass",
} as const satisfies Record<NonNullable<SessionChrome["permission"]>, Key>

const PERMISSION_STATES = {
  manual: "muted",
  acceptEdits: "on",
  plan: "on",
  auto: "on",
  bypass: "warning",
} as const satisfies Record<NonNullable<SessionChrome["permission"]>, string>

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
      <Show when={props.chrome.permission}>
        {(mode) => (
          <span
            data-slot="status-permission"
            data-mode={mode()}
            data-state={PERMISSION_STATES[mode()]}
            title={props.t("status.permission.title")}
          >
            {mode() === "bypass" ? <StateMark state="warning" /> : null}
            {props.t(PERMISSION_LABELS[mode()])}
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
