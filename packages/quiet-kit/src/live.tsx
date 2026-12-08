import { children, createEffect, createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { Disclosure } from "./disclosure"
import { CheckIcon, ChevronRightIcon, CloseIcon } from "./icons"
import { createSwapTracker, elapsedSeconds } from "./live-logic"
import { Collapsible } from "./transcript"
import "./live.css"

// The live turn: what the agent does right now and what it has done. A spinner and a shimmering verb on the step in progress
// (LiveLine), the steps done folded into one line that opens into the list (Steps, StepRow), the last lines of a long command
// with a test run's progress (TailBox), the bar that runs along the composer's edge (ProgressHairline) and the status line over
// the composer (TurnStatus), the seconds of a step (Elapsed) and the Send/Stop swap (watchIconSwap). Every disclosure stands
// on the kit's Disclosure; the summary is its Collapsible. Looks in `live.css`, motion tokens in `tokens.css`; under reduced
// motion nothing moves and the shimmer is plain text.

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
  return (
    <div class="qk-live" data-quiet={props.quiet}>
      <Disclosure
        expandable={!!props.expand}
        open={!!props.expand?.open}
        onToggle={() => props.expand?.onToggle()}
        triggerClass="qk-live-step"
        trigger={
          // Keyed by the step: a new one is a new element, which plays the rise; the same one updates in place.
          <For each={[props.step]}>
            {() => (
              <span class="qk-live-rise">
                <Spinner />
                <Shimmer>{props.verb}</Shimmer>
                <Show when={props.target}>{(target) => <span class="qk-live-target">{target()}</span>}</Show>
                <Show when={props.expand}>
                  <span class="qk-live-chevron" data-open={props.expand?.open ? "" : undefined} aria-hidden="true">
                    <ChevronRightIcon size={12} />
                  </span>
                </Show>
              </span>
            )}
          </For>
        }
        bodyClass="qk-live-body"
        body={props.children}
      />
    </div>
  )
}

/**
 * The steps of a turn: the ones done folded into a `summary` line, the kit's bare Collapsible, which opens into the list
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
  return (
    <div class="qk-steps" data-fresh={props.fresh ? "" : undefined} data-quiet={props.quiet}>
      <Show when={props.summary}>
        <Collapsible
          variant="bare"
          open={props.open}
          onToggle={props.onToggle}
          label={props.summary}
          triggerQuiet={props.summaryQuiet}
          bodyQuiet={props.listQuiet}
        >
          {props.children}
        </Collapsible>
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
  const mark = () => (
    <Show when={props.status !== "running"} fallback={<Spinner size="sm" label={props.statusLabel} />}>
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

  return (
    <div class="qk-step" data-status={props.status} data-quiet={props.quiet}>
      <Disclosure
        expandable={!!props.expand}
        open={!!props.expand?.open}
        onToggle={() => props.expand?.onToggle()}
        triggerClass="qk-step-row"
        trigger={
          <>
            {mark()}
            <span class="qk-step-verb">
              <Shimmer active={props.status === "running"}>{props.verb}</Shimmer>
            </span>
            {/* The callback's value, not the prop again: a prop read twice would build its element twice (a second clock). */}
            <Show when={props.target}>{(target) => <span class="qk-step-target">{target()}</span>}</Show>
            <Show when={props.note}>
              {(note) => (
                <span class="qk-step-note" data-tone={props.noteTone}>
                  {note()}
                </span>
              )}
            </Show>
          </>
        }
        between={props.children}
        bodyClass="qk-step-detail"
        body={props.detail}
      />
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
  // Resolved once: the foot reads it twice, and a clock built twice would tick twice.
  const time = children(() => props.time)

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
      <Show when={props.meter ?? time()}>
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
          <span class="qk-tail-count">{props.meter?.label ?? time()}</span>
        </div>
      </Show>
    </div>
  )
}

/**
 * The bar that runs along the top edge of its box while `active`: work goes on, with no end to show. The box is its
 * positioned, clipping parent. `inset="card"` starts and ends it where a card's rounded corners do (the composer's card).
 */
export function ProgressHairline(props: { active: boolean; inset?: "card"; quiet?: string }) {
  return (
    <span class="qk-hairline-track" data-inset={props.inset} aria-hidden="true">
      <span class="qk-hairline" data-active={props.active ? "" : undefined} data-quiet={props.quiet} />
    </span>
  )
}

/**
 * The frame round the composer's card. The card is upstream's form (`[data-component="composer"]`), the way a reply's markdown is
 * upstream's under `Prose`: the frame dresses its edge. While `live` (a turn runs) the edge breathes from its line to a hint of
 * the accent with a faint glow, and stands lit without the pulse under reduced motion. With the focus in the field the line
 * is stronger, so the person sees where their keys go.
 */
export function ComposerFrame(props: { live: boolean; quiet?: string; children: JSX.Element }) {
  return (
    <div class="qk-composer-frame" data-live={props.live ? "" : undefined} data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

/**
 * Whole seconds from `from` (epoch milliseconds) to `to`, or to now while `to` is not known: then it counts on, once a second.
 * `format` words it ("12 s"); the kit has no strings of its own.
 */
export function Elapsed(props: { from: number; to?: number; format: (seconds: number) => JSX.Element }) {
  const [now, setNow] = createSignal(Date.now())

  createEffect(() => {
    if (props.to !== undefined) return
    const timer = setInterval(() => setNow(Date.now()), 1000)

    onCleanup(() => clearInterval(timer))
  })

  return <>{props.format(elapsedSeconds(props.from, props.to ?? now()))}</>
}

/**
 * A button under `root` that changes its job in place (Send turning into Stop, and back) plays the kit's swap: its new icon
 * comes in from a blur and the button itself stays. It is found by `selector` on every change under `root`, since its owner
 * may build it late or anew, and told apart by its `aria-label`. `quiet` names it (`data-quiet`) wherever it turns up.
 * Returns the stop.
 */
export function watchIconSwap(root: HTMLElement, selector: string, quiet?: string) {
  const swap = createSwapTracker()

  const sync = () => {
    const button = root.querySelector<HTMLElement>(selector)

    if (button && quiet) button.setAttribute("data-quiet", quiet)

    if (!swap.seen(button?.getAttribute("aria-label") ?? null) || !button) return
    button.removeAttribute("data-swap")
    // A read of the layout between the two writes plays the animation again.
    void button.getBoundingClientRect()
    button.setAttribute("data-swap", "")
  }

  sync()
  const observer = new MutationObserver(sync)
  observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["aria-label"] })

  return () => observer.disconnect()
}

/**
 * The line over the composer: what the agent does now (shimmering while `live`), then `meta` (a test run's count, the turn's
 * seconds, its tokens) in the same type with figures of one width, so a count that ticks does not shake the line, and, while live, the key that stops it (`stop`: pass it only while that key does stop the turn).
 * Once the turn is over the line leaves the composer: its numbers go under the reply (`Reply`'s `stats`).
 *
 * A screen reader hears `announce` alone, from a live region of its own: the phase of the turn (working, writing the reply, done),
 * which changes seldom. The action, its count and the seconds change every moment, so they are shown and not announced. The
 * region stays after the turn, so how it ended ("Done", "Failed") is still heard.
 */
export function TurnStatus(props: {
  live: boolean
  action: JSX.Element
  announce?: string
  meta?: readonly JSX.Element[]
  stop?: { key: string; label: JSX.Element }
  quiet?: string
}) {
  return (
    <div class="qk-turn-status" data-live={props.live ? "" : undefined} data-quiet={props.quiet}>
      <span class="qk-visually-hidden" role="status">
        {props.announce}
      </span>
      <Show when={props.live}>
        <span class="qk-turn-action">
          <Shimmer active>{props.action}</Shimmer>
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
        <Show when={props.stop}>
          {(stop) => (
            <span class="qk-turn-stop">
              <kbd class="qk-kbd">{stop().key}</kbd>
              {stop().label}
            </span>
          )}
        </Show>
      </Show>
    </div>
  )
}
