import { Show, type JSX } from "solid-js"
import { CircleCheckIcon, CircleDotIcon, CircleIcon } from "./icons"
import { Text } from "./layout"
import "./design.css"

// A workbench panel's own pieces: the workbench (a header, a stage and a column of sections) and a comment on the canvas. Its
// controls are the kit's (`Select`, `Button`, `Slider`, `Swatch`, `Chip`, `Toggle`, `TextField`), its sections the kit's `Section`.

type Quiet = { quiet?: string }

/**
 * A workbench: a header bar over a body that is a stage (the soft ground the work is drawn on) beside a column of sections. The
 * column keeps its width and the stage takes the rest; in a narrow host the column goes under the stage. `padded` gives the stage
 * air for boards drawn by hand; a live viewer fills it. `card` draws the frame (corner, border, fill) for a host that does not: the
 * Lab. `quiets` are the `data-quiet` keys of its parts, for the scripts that measure them.
 */
export function Workbench(
  props: Quiet & {
    label: string
    head: JSX.Element
    /** At the far end of the header: the actions (a preview, a share). */
    actions?: JSX.Element
    stage: JSX.Element
    side: JSX.Element
    padded?: boolean
    card?: boolean
    quiets?: { head?: string; body?: string; stage?: string; side?: string }
  },
) {
  return (
    <section class="qk-workbench" aria-label={props.label} data-card={props.card ? "" : undefined} data-quiet={props.quiet}>
      <div class="qk-workbench-head" data-quiet={props.quiets?.head}>
        {props.head}
        <Show when={props.actions}>
          <div class="qk-workbench-actions">{props.actions}</div>
        </Show>
      </div>
      <div class="qk-workbench-body" data-quiet={props.quiets?.body}>
        <div class="qk-workbench-stage" data-padded={props.padded ? "" : undefined} data-quiet={props.quiets?.stage}>
          {props.stage}
        </div>
        <div class="qk-workbench-side" data-quiet={props.quiets?.side}>
          {props.side}
        </div>
      </div>
    </section>
  )
}

/** The mark of a note on the canvas: its number in a round, inverse chip (the same number sits on the board). */
export function Pin(props: Quiet & { children: JSX.Element }) {
  return (
    <span class="qk-pin" data-quiet={props.quiet}>
      {props.children}
    </span>
  )
}

const STATUS_ICON = { open: CircleDotIcon, sent: CircleIcon, resolved: CircleCheckIcon } as const

/**
 * One comment on the canvas: its pin, who and when, its state (open is the accent, sent quiet, resolved ok), the text, the actions
 * under it (only while it is open, the screen decides) and, once the agent answered, the answer.
 */
export function CommentItem(
  props: Quiet & {
    pin: JSX.Element
    meta: JSX.Element
    status: "open" | "sent" | "resolved"
    statusLabel: string
    children: JSX.Element
    actions?: JSX.Element
    reply?: JSX.Element
  },
) {
  const Icon = () => {
    const Component = STATUS_ICON[props.status]

    return <Component size={13} />
  }

  return (
    <div class="qk-comment" data-status={props.status} data-quiet={props.quiet}>
      <div class="qk-comment-head">
        <Pin>{props.pin}</Pin>
        <Text size="small" tone="muted">
          {props.meta}
        </Text>
        <Text size="small" tone={props.status === "open" ? "accent" : props.status === "resolved" ? "ok" : "muted"} class="qk-comment-status">
          <Icon />
          {props.statusLabel}
        </Text>
      </div>
      <Text as="div" size="small" class="qk-comment-text">
        {props.children}
      </Text>
      <Show when={props.actions}>
        <div class="qk-comment-actions">{props.actions}</div>
      </Show>
      <Show when={props.reply}>
        <Text as="div" size="small" tone="muted" class="qk-comment-text qk-comment-reply">
          {props.reply}
        </Text>
      </Show>
    </div>
  )
}
