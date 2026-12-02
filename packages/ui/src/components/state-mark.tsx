import { Match, Switch } from "solid-js"

/** The states of anything that runs or waits: the circle family of the Quiet design. */
export type StateMarkName = "pending" | "running" | "waiting" | "done" | "failed" | "paused" | "warning"

/**
 * One state icon: a circle with an arc, a dot, a check, a cross or two bars, or a triangle for a warning. It is
 * decorative, drawn in `currentColor`, and always sits next to the word that names the state.
 */
export function StateMark(props: { state: StateMarkName; size?: number }) {
  const size = () => props.size ?? 14

  return (
    <svg
      data-component="state-mark"
      data-state={props.state}
      width={size()}
      height={size()}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <Switch>
        <Match when={props.state === "warning"}>
          <path d="M12 4l9 16H3z" />
          <path d="M12 10v4M12 17.4v.2" />
        </Match>
        <Match when={props.state === "running"}>
          <circle cx="12" cy="12" r="9" opacity="0.3" />
          <path d="M12 3a9 9 0 019 9" />
        </Match>
        <Match when={true}>
          <circle cx="12" cy="12" r="9" />
          <Switch>
            <Match when={props.state === "done"}>
              <path d="M8 12l3 3 5-6" />
            </Match>
            <Match when={props.state === "failed"}>
              <path d="M9 9l6 6M15 9l-6 6" />
            </Match>
            <Match when={props.state === "paused"}>
              <path d="M10 9v6M14 9v6" />
            </Match>
            <Match when={props.state === "waiting"}>
              <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
            </Match>
          </Switch>
        </Match>
      </Switch>
    </svg>
  )
}
