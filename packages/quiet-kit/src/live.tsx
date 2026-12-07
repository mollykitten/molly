import { createUniqueId, For, Show, type JSX } from "solid-js"
import { CheckIcon, ChevronRightIcon, CloseIcon } from "./icons"
import "./live.css"

// The live turn: what the agent does right now and what it has done. A spinner and a shimmering verb on the step in progress
// (LiveLine), the steps done folded into one line that opens into the list (Steps, StepRow), the last lines of a long command
// with a test run's progress (TailBox), the bar that runs along the composer's edge (ProgressHairline) and the status line over
// the composer (TurnStatus). Looks in `live.css`, motion tokens in `tokens.css`; under reduced motion nothing moves and the
// shimmer is plain text.

/** A ring that turns: work in progress. Decoration unless it is given a `label`. */
export function Spinner(props: { size?: "sm" | "md"; label?: string }) {
  return (
    <span
      class="qk-spinner"
      data-size={props.size ?? "md"}
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
    >
      <svg viewBox="0 0 14 14" fill="none">
        <circle class="qk-spinner-track" cx="7" cy="7" r="5.5" />
        <path class="qk-spinner-arc" d="M7 1.5a5.5 5.5 0 0 1 5.5 5.5" />
      </svg>
    </span>
  )
}

/** Text with a light that runs across it while `active` (the default): the verb of what is being done now. */
export function Shimmer(props: { children: JSX.Element; active?: boolean }) {
  return (
    <span class="qk-shimmer" data-active={props.active === false ? undefined : ""}>
      {props.children}
    </span>
  )
}

/**
 * The step in progress, one line: a spinner, the verb (shimmering) and its target in mono. A new `step` (its key) rises into
 * the line, so each step is seen to arrive; the same step updating its target does not move. With `expand` the line is a
 * button that opens `children` under it (the reasoning behind "Thinking").
 */
export function LiveLine(props: {
  step: string
  verb: JSX.Element
  target?: JSX.Element
  expand?: { open: boolean; onToggle: () => void }
  children?: JSX.Element
  quiet?: string
}) {
  const id = createUniqueId()

  const line = () => (
    <>
      <Spinner />
      <Shimmer>{props.verb}</Shimmer>
      <Show when={props.target}>
        <span class="qk-live-target">{props.target}</span>
      </Show>
      <Show when={props.expand}>
        <span class="qk-live-chevron" data-open={props.expand?.open ? "" : undefined} aria-hidden="true">
          <ChevronRightIcon size={12} />
        </span>
      </Show>
    </>
  )

  return (
    <div class="qk-live" data-quiet={props.quiet}>
      <div class="qk-live-frame">
        {/* Keyed by the step: a new one is a new element, which plays the rise; the same one updates in place. */}
        <For each={[props.step]}>
          {() => (
            <Show when={props.expand} fallback={<div class="qk-live-step">{line()}</div>}>
              {(expand) => (
                <button
                  type="button"
                  class="qk-live-step"
                  aria-expanded={expand().open}
                  aria-controls={expand().open ? id : undefined}
                  onClick={() => expand().onToggle()}
                >
                  {line()}
                </button>
              )}
            </Show>
          )}
        </For>
      </div>
      <Show when={props.expand?.open && props.children}>
        <div class="qk-live-body" id={id}>
          {props.children}
        </div>
      </Show>
    </div>
  )
}

/**
 * The steps of a turn: the ones done folded into a `summary` line with a chevron (no border, no fill), which opens into the list
 * (`children`, StepRows). While the list is closed, `live` (the LiveLine of the step in progress and its tail) stands under the
 * summary. Without a summary (nothing done yet) only `live` shows.
 */
export function Steps(props: {
  summary?: JSX.Element
  open: boolean
  onToggle?: (open: boolean) => void
  children?: JSX.Element
  live?: JSX.Element
  /** The turn is live: the summary rises in when it first shows. An old turn draws it in place. */
  fresh?: boolean
  /** `data-quiet` of the whole block, of the summary and of the list. */
  quiet?: string
  summaryQuiet?: string
  listQuiet?: string
}) {
  const id = createUniqueId()

  return (
    <div
      class="qk-steps"
      data-open={props.open ? "" : undefined}
      data-fresh={props.fresh ? "" : undefined}
      data-quiet={props.quiet}
    >
      <Show when={props.summary}>
        <button
          type="button"
          class="qk-steps-summary"
          data-quiet={props.summaryQuiet}
          aria-expanded={props.open}
          aria-controls={props.open ? id : undefined}
          onClick={() => props.onToggle?.(!props.open)}
        >
          <span class="qk-steps-chevron" aria-hidden="true">
            <ChevronRightIcon size={12} />
          </span>
          <span class="qk-steps-label">{props.summary}</span>
        </button>
      </Show>
      <Show when={props.open && props.summary}>
        <div class="qk-steps-list" id={id} data-quiet={props.listQuiet}>
          {props.children}
        </div>
      </Show>
      <Show when={!(props.open && props.summary) && props.live}>{props.live}</Show>
    </div>
  )
}

export type StepStatus = "running" | "done" | "failed"

/**
 * One step of the list: its mark (a spinner while it runs, a check when done, a cross when it failed), the verb, the target in
 * mono and a `note` at the end (`+4 −2`, `214/214 ✓`). `children` stand under the row: the tail of a running command. With
 * `expand` the row is a button that shows `detail` under it (the diff of an edit, the output of a command).
 */
export function StepRow(props: {
  status: StepStatus
  verb: JSX.Element
  target?: JSX.Element
  note?: JSX.Element
  noteTone?: "ok" | "del"
  /** What the mark says to a reader: "Done", "Failed". */
  statusLabel?: string
  expand?: { open: boolean; onToggle: () => void }
  detail?: JSX.Element
  children?: JSX.Element
  quiet?: string
}) {
  const id = createUniqueId()

  const mark = () => (
    <Show
      when={props.status !== "running"}
      fallback={<Spinner size="sm" label={props.statusLabel} />}
    >
      <span
        class="qk-step-mark"
        data-status={props.status}
        role={props.statusLabel ? "img" : undefined}
        aria-label={props.statusLabel}
        aria-hidden={props.statusLabel ? undefined : "true"}
      >
        {props.status === "failed" ? <CloseIcon size={12} /> : <CheckIcon size={12} />}
      </span>
    </Show>
  )

  const content = () => (
    <>
      {mark()}
      <span class="qk-step-verb">
        <Shimmer active={props.status === "running"}>{props.verb}</Shimmer>
      </span>
      <Show when={props.target}>
        <span class="qk-step-target">{props.target}</span>
      </Show>
      <Show when={props.note}>
        <span class="qk-step-note" data-tone={props.noteTone}>
          {props.note}
        </span>
      </Show>
    </>
  )

  return (
    <div class="qk-step" data-status={props.status} data-quiet={props.quiet}>
      <Show when={props.expand} fallback={<div class="qk-step-row">{content()}</div>}>
        {(expand) => (
          <button
            type="button"
            class="qk-step-row"
            aria-expanded={expand().open}
            aria-controls={expand().open ? id : undefined}
            onClick={() => expand().onToggle()}
          >
            {content()}
          </button>
        )}
      </Show>
      {props.children}
      <Show when={props.expand?.open && props.detail}>
        <div class="qk-step-detail" id={id}>
          {props.detail}
        </div>
      </Show>
    </div>
  )
}

export type TailLine = { text: string; /** A test the runner reported: its mark goes before the text. */ mark?: "pass" | "fail" }

/**
 * The last lines a long command printed, in mono in a hairline box, under its step. A test run adds its progress: a bar and
 * `passed/total` (`meter.fraction` unknown: the bar runs without an end). Any other command shows how long it has run (`time`).
 * `place` lines the box up under the live line or under a row of the list.
 */
export function TailBox(props: {
  lines: readonly TailLine[]
  meter?: { fraction?: number; label: JSX.Element }
  time?: JSX.Element
  place?: "live" | "list"
  quiet?: string
}) {
  return (
    <div class="qk-tail" data-place={props.place ?? "live"} data-quiet={props.quiet}>
      <For each={props.lines}>
        {(line) => (
          <div class="qk-tail-line">
            <Show when={line.mark}>
              <span class="qk-tail-mark" data-mark={line.mark} aria-hidden="true">
                {line.mark === "fail" ? "✗ " : "✓ "}
              </span>
            </Show>
            {line.text}
          </div>
        )}
      </For>
      <Show when={props.meter ?? props.time}>
        <div class="qk-tail-foot">
          <Show when={props.meter}>
            {(meter) => (
              <span class="qk-tail-bar" data-unknown={meter().fraction === undefined ? "" : undefined} aria-hidden="true">
                <span
                  class="qk-tail-fill"
                  style={meter().fraction === undefined ? undefined : { transform: `scaleX(${meter().fraction})` }}
                />
              </span>
            )}
          </Show>
          <span class="qk-tail-count">{props.meter?.label ?? props.time}</span>
        </div>
      </Show>
    </div>
  )
}

/**
 * The bar that runs along the top edge of its box while `active`: work goes on, with no end to show. The box is its
 * positioned, clipping parent (the composer's card).
 */
export function ProgressHairline(props: { active: boolean; quiet?: string }) {
  return (
    <span class="qk-hairline-track" aria-hidden="true">
      <span class="qk-hairline" data-active={props.active ? "" : undefined} data-quiet={props.quiet} />
    </span>
  )
}

/**
 * The line over the composer: what the agent does now (shimmering while `live`), then `meta` (the turn's seconds, its tokens) in
 * mono, and, while live, the key that stops it. After the turn it says it is done and keeps the turn's numbers.
 */
export function TurnStatus(props: {
  live: boolean
  action: JSX.Element
  meta?: readonly JSX.Element[]
  stop?: { key: string; label: JSX.Element }
  quiet?: string
}) {
  return (
    <div class="qk-turn-status" data-live={props.live ? "" : undefined} data-quiet={props.quiet}>
      <span class="qk-turn-action" role="status">
        <Shimmer active={props.live}>{props.action}</Shimmer>
      </span>
      <For each={props.meta ?? []}>
        {(item) => (
          <>
            <span class="qk-turn-dot" aria-hidden="true">
              ·
            </span>
            <span class="qk-turn-meta">{item}</span>
          </>
        )}
      </For>
      <Show when={props.live && props.stop}>
        {(stop) => (
          <span class="qk-turn-stop">
            <kbd class="qk-kbd">{stop().key}</kbd>
            {stop().label}
          </span>
        )}
      </Show>
    </div>
  )
}
