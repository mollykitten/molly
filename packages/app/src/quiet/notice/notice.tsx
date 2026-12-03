import { For, Show, type JSX } from "solid-js"
import { useTheme } from "@opencode/ui/theme/context"
import { QuietMascot } from "../mascot/mascot"
import "../shell/tokens.css"
import "./notice.css"

export type QuietNoticeAction = {
  label: string
  /** `primary` is the one thing to do next; there is at most one. */
  kind?: "primary" | "secondary" | "text"
  disabled?: boolean
  onSelect: () => void
}

/**
 * A state that is not a screen of its own: something went wrong, or nothing is set up yet. It says in one plain
 * sentence what happened and offers the next step, as text and hairlines on the Quiet background. Molly sits still;
 * she never reacts to the news. It fills whatever it is placed in.
 */
export function QuietNotice(props: {
  title: string
  body: string
  actions: readonly QuietNoticeAction[]
  /** Hides the cat, for places that are already short. */
  plain?: boolean
  /** The cat at full size, for a front door rather than a problem. */
  large?: boolean
  /** Something went wrong (announced to assistive technology) or just needs doing (not). */
  tone?: "problem" | "info"
  /** A form or any content between the sentence and the actions. */
  children?: JSX.Element
  /** A muted mono line under the actions: which server, which version. */
  footnote?: string
  /** A report the user can open before they copy it. */
  details?: { label: string; text: string; note?: string }
  /** What the fidelity suite and the tests call this state. */
  state?: string
}) {
  return (
    <section
      class="q-notice"
      role={props.tone === "info" ? undefined : "alert"}
      data-large={props.large ? "" : undefined}
      data-quiet="notice"
      data-state={props.state}
    >
      <Show when={!props.plain}>
        <div class="q-notice-mark" aria-hidden="true">
          <QuietMascot still />
        </div>
      </Show>
      <div class="q-notice-text">
        <h1 data-quiet="noticeTitle">{props.title}</h1>
        <p data-quiet="noticeBody">{props.body}</p>
      </div>
      {props.children}
      <Show when={props.actions.length > 0}>
        <div class="q-notice-actions" data-quiet="noticeActions">
          <For each={props.actions}>
            {(action) => (
              <button
                type="button"
                data-kind={action.kind ?? "secondary"}
                disabled={action.disabled}
                onClick={() => action.onSelect()}
              >
                {action.label}
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={props.footnote}>{(footnote) => <div class="q-notice-foot">{footnote()}</div>}</Show>
      <Show when={props.details}>
        {(details) => (
          <details class="q-notice-details">
            <summary>{details().label}</summary>
            <Show when={details().note}>{(note) => <p>{note()}</p>}</Show>
            <pre tabindex="0">{details().text}</pre>
          </details>
        )}
      </Show>
    </section>
  )
}

/**
 * The notice with the Quiet background of its own, for places outside the shell (a crash takes the shell with it, the
 * server may not be there to build one). The empty strip on top moves the window.
 */
export function QuietNoticeScreen(props: { children: JSX.Element }) {
  const theme = useTheme()

  return (
    <div class="q-root q-notice-screen" data-th={theme.mode()} data-quiet="root" data-screen="notice">
      <div class="q-notice-drag" data-tauri-drag-region />
      <main class="q-notice-main" data-quiet="main">
        {props.children}
      </main>
    </div>
  )
}
