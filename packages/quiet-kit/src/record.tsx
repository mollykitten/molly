import { children, Show, type JSX } from "solid-js"
import { Panel } from "./overlay"
import "./record.css"

// Records on a page that is read and edited in place: a row with a name, a line under it, its usage and its actions, and a
// timeline of events.

/**
 * A record in a list: the name (with its marks) over a line of text, the usage after it (mono, muted), the actions at the end, and
 * what opens under it (an editor) across the full width. The parts wrap before they squeeze. `textQuiet`, `metaQuiet` and
 * `actionsQuiet` are the `data-quiet` keys of the three blocks, for the scripts that measure them.
 */
export function RecordRow(props: {
  title: JSX.Element
  description?: JSX.Element
  /** The usage or the origin: mono, muted, one line. */
  meta?: JSX.Element
  /** Links or buttons after the text. */
  actions?: JSX.Element
  /** Opens under the row (an editor with its own actions). */
  children?: JSX.Element
  /** A row that is set aside (a rolled-back skill): its line of text turns muted. */
  dim?: boolean
  quiet?: string
  textQuiet?: string
  metaQuiet?: string
  actionsQuiet?: string
}) {
  // Resolved, so a slot that holds a `Show` with nothing to show leaves no empty block (and no gap) behind.
  const body = children(() => props.children)

  return (
    <div class="qk-record" data-dim={props.dim ? "" : undefined} data-quiet={props.quiet}>
      <div class="qk-record-text" data-quiet={props.textQuiet}>
        <div class="qk-record-title">{props.title}</div>
        <Show when={props.description}>
          <div class="qk-record-description">{props.description}</div>
        </Show>
      </div>
      <Show when={props.meta}>
        <div class="qk-record-meta" data-quiet={props.metaQuiet}>
          {props.meta}
        </div>
      </Show>
      <Show when={props.actions}>
        <div class="qk-record-actions" data-quiet={props.actionsQuiet}>
          {props.actions}
        </div>
      </Show>
      <Show when={body()}>
        <div class="qk-record-body">{body()}</div>
      </Show>
    </div>
  )
}

/**
 * One line of a timeline: the time in a column of its own (mono, muted), what happened, and an action at the end. `dim` draws a
 * line that is a reaction (a rollback) in the muted color. Without `time` it is a line of text and an action (a snapshot).
 */
export function TimelineRow(props: { time?: string; dim?: boolean; action?: JSX.Element; quiet?: string; children?: JSX.Element }) {
  return (
    <div class="qk-event" data-dim={props.dim ? "" : undefined} data-quiet={props.quiet}>
      <Show when={props.time}>
        <span class="qk-event-time">{props.time}</span>
      </Show>
      <span class="qk-event-text">{props.children}</span>
      {props.action}
    </div>
  )
}

/**
 * The quiet line that closes a block: a summary in small muted text and its link, set a little apart from what it closes
 * (Memory's review settings under the page, the snapshots under its history). `between` puts the link at the far end.
 */
export function FootLine(props: { justify?: "between"; quiet?: string; children?: JSX.Element }) {
  return (
    <div class="qk-footline" data-justify={props.justify} data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

/** Cards that sit side by side while each keeps a readable width, and stack when the column is narrow. */
export function CardGrid(props: { quiet?: string; children?: JSX.Element }) {
  return (
    <div class="qk-cardgrid" data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

/**
 * The panel at the right of a page, as tall as the page and scrolling inside itself:
 * the kit's panel surface in a column that takes about 360px and never more than a line's measure.
 */
export function AsidePanel(props: { label: string; quiet?: string; children?: JSX.Element }) {
  return (
    <div class="qk-aside">
      <Panel as="aside" label={props.label} quiet={props.quiet}>
        {props.children}
      </Panel>
    </div>
  )
}
