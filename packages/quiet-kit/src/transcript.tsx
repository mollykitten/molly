import { Match } from "effect"
import { createEffect, createSignal, For, on, onCleanup, onMount, Show, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"
import { CheckIcon, ChevronRightIcon, CircleCheckIcon, CircleDotIcon, CircleIcon, CircleMinusIcon, CopyIcon, WarningIcon } from "./icons"
import { copiesMessage, rovingStop, rovingTarget } from "./message-logic"
import { IconButton } from "./shell"
import { Disclosure } from "./disclosure"
import { Card, Notice } from "./surfaces"
import { LinkedText } from "./layout"
import "./transcript.css"
import "./prose.css"

// The pieces of a conversation: an ask with its answers (ActionCard), a disclosure (Collapsible), code and diffs (CodeBlock,
// DiffCard), a progress list, the person's message (Bubble) and the model's markdown (Prose). Looks are in `transcript.css` and
// `prose.css`. A screen keeps its `data-quiet` hooks through the `quiet` props.

/** A sunken block inside a card: the command of an approval, the body of a plan. `code` makes it one line of mono that scrolls. */
export function Inset(props: { children?: JSX.Element; code?: boolean; quiet?: string }) {
  return (
    <div class="qk-inset" data-code={props.code ? "" : undefined} data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

/**
 * A question put to the person with its answers: the approval of a command, a session the brain proposes, the plan to approve.
 * The head carries an icon, a title and a mono `meta`; the body is `children`; then a `hint`, an `error` (announced) and, last, the
 * `actions` (Buttons). `risky` turns the look round: the safe answer is the filled one and the usual one steps back. `busy` marks
 * the card as waiting (`aria-busy`); `state="failed"` rings it in the error colour. It comes in with a short rise, none under
 * reduced motion.
 */
export function ActionCard(props: {
  as?: "article" | "section"
  quiet?: string
  label?: string
  /** `ask` is the tinted card of a request, `card` the plain one of a next step. */
  tone?: "ask" | "card"
  risky?: boolean
  busy?: boolean
  state?: "failed"
  animate?: boolean
  icon?: JSX.Element
  title?: JSX.Element
  meta?: JSX.Element
  /** `data-quiet` of the title (icon and words). */
  titleQuiet?: string
  /** Replaces the icon, title and meta head. */
  header?: JSX.Element
  children?: JSX.Element
  hint?: JSX.Element
  hintQuiet?: string
  error?: JSX.Element
  errorQuiet?: string
  actions?: JSX.Element
  actionsQuiet?: string
}) {
  return (
    <Dynamic
      component={props.as ?? "article"}
      class="qk-card qk-action"
      data-tone={props.tone === "card" ? undefined : "ask"}
      data-edge="ring"
      data-radius="xl"
      data-padding="md"
      data-state={props.state}
      data-risky={props.risky ? "" : undefined}
      data-animate={props.animate === false ? undefined : ""}
      data-quiet={props.quiet}
      aria-label={props.label}
      aria-busy={props.busy}
    >
      <Show when={props.header ?? (props.icon || props.title || props.meta)}>
        <div class="qk-action-head">
          {props.header ?? (
            <>
              <span class="qk-action-title" data-quiet={props.titleQuiet}>
                <Show when={props.icon}>
                  <span class="qk-action-icon" aria-hidden="true">
                    {props.icon}
                  </span>
                </Show>
                {props.title}
              </span>
              <Show when={props.meta}>
                <span class="qk-action-meta">{props.meta}</span>
              </Show>
            </>
          )}
        </div>
      </Show>
      {props.children}
      <Show when={props.hint}>
        <div class="qk-action-hint" data-quiet={props.hintQuiet}>
          {props.hint}
        </div>
      </Show>
      <Show when={props.error}>
        <div class="qk-action-error" role="alert" data-quiet={props.errorQuiet}>
          {props.error}
        </div>
      </Show>
      <Show when={props.actions}>
        <div class="qk-action-actions" data-quiet={props.actionsQuiet}>
          {props.actions}
        </div>
      </Show>
    </Dynamic>
  )
}

/**
 * A trigger with a chevron and what it opens under it, on the kit's Disclosure. `open` is controlled. `bare` is a line of text
 * with the chevron before it, no border and no fill (the summary of a turn's steps); `row` is the whole width of its box with
 * the chevron at the end and an optional `trailing` mark before it (a plan's "3 of 6"). Its focus ring is the kit's.
 */
export function Collapsible(props: {
  open: boolean
  onToggle?: (open: boolean) => void
  variant?: "bare" | "row"
  label: JSX.Element
  trailing?: JSX.Element
  children?: JSX.Element
  /** `data-quiet` of the whole block. */
  quiet?: string
  /** `data-quiet` of the trigger. */
  triggerQuiet?: string
  /** `data-quiet` of what opens. */
  bodyQuiet?: string
}) {
  const variant = () => props.variant ?? "bare"

  const chevron = () => (
    <span class="qk-collapse-chevron" aria-hidden="true">
      <ChevronRightIcon size={variant() === "bare" ? 12 : 14} />
    </span>
  )

  return (
    <div class="qk-collapse" data-variant={variant()} data-open={props.open ? "" : undefined} data-quiet={props.quiet}>
      <Disclosure
        open={props.open}
        onToggle={props.onToggle}
        triggerClass="qk-collapse-trigger"
        triggerQuiet={props.triggerQuiet}
        trigger={
          <>
            <Show when={variant() === "bare"}>{chevron()}</Show>
            <span class="qk-collapse-label">{props.label}</span>
            {props.trailing}
            <Show when={variant() === "row"}>{chevron()}</Show>
          </>
        }
        bodyClass="qk-collapse-body"
        bodyQuiet={props.bodyQuiet}
        body={props.children}
      />
    </div>
  )
}

/**
 * Code in a hairline card: a head (an icon, a title, a status) and a body in mono. With `output` the body is text that keeps its
 * line breaks and scrolls past a height; with children it is whatever the caller sets (lines of a diff).
 */
export function CodeBlock(props: {
  title?: JSX.Element
  /** The title is a command or a path: mono, one line that ends in an ellipsis. */
  mono?: boolean
  icon?: JSX.Element
  status?: JSX.Element
  output?: string
  /** Name of the scrolling body, for the keyboard and for readers. */
  outputLabel?: string
  children?: JSX.Element
  quiet?: string
}) {
  return (
    <Card tone="panel" radius="xl" class="qk-code" quiet={props.quiet}>
      <Show when={props.title || props.icon || props.status}>
        <div class="qk-code-head">
          <Show when={props.icon}>
            <span class="qk-code-icon" aria-hidden="true">
              {props.icon}
            </span>
          </Show>
          <span class="qk-code-title" data-mono={props.mono ? "" : undefined}>
            {props.title}
          </span>
          <Show when={props.status}>
            <span class="qk-code-status">{props.status}</span>
          </Show>
        </div>
      </Show>
      {props.children}
      <Show when={props.output}>
        {/* The output can be long: it scrolls, so it has to take the keyboard too. */}
        <pre class="qk-code-output" tabindex="0" aria-label={props.outputLabel}>
          {props.output}
        </pre>
      </Show>
    </Card>
  )
}

/**
 * A turn that ended in an error, in place of its reply: what went wrong in a few words (`title`), then the text the server
 * sent as it came, its web addresses as links. `detail` is the whole answer behind it (a provider's response body), folded
 * under `detailLabel` until the reader opens it.
 */
export function TurnError(props: {
  title: JSX.Element
  text: string
  detail?: string
  detailLabel?: JSX.Element
  open?: boolean
  onToggle?: (open: boolean) => void
  /** Opens a web address the way the app opens pages outside it. */
  onOpen?: (href: string) => void
  quiet?: string
}) {
  return (
    <div class="qk-turn-error" data-quiet={props.quiet}>
      {/* A card in the history, not news: the line under the composer already told the reader that the turn failed. */}
      <Notice tone="danger" variant="filled" role="group" icon={<WarningIcon size={14} />} title={props.title}>
        <LinkedText text={props.text} onOpen={props.onOpen} />
      </Notice>
      <Show when={props.detail}>
        {(detail) => (
          <Collapsible label={props.detailLabel} open={!!props.open} onToggle={props.onToggle} bodyQuiet="turnErrorDetail">
            <CodeBlock output={detail()} outputLabel={typeof props.detailLabel === "string" ? props.detailLabel : undefined} />
          </Collapsible>
        )}
      </Show>
    </div>
  )
}

/**
 * One line of what the agent did: a label of a few characters ("test", "edit") and what it was, in mono. `indent` lines it up
 * under the label of the disclosure above it (the rows of a group of actions); without it the row is a line of its own in the
 * reply (a result).
 */
export function ToolRow(props: { label: JSX.Element; children: JSX.Element; indent?: boolean; quiet?: string }) {
  return (
    <div class="qk-tool-row" data-indent={props.indent ? "" : undefined} data-quiet={props.quiet}>
      <span class="qk-tool-label">{props.label}</span>
      <span class="qk-tool-detail">{props.children}</span>
    </div>
  )
}

/** Results one after the other: they sit together as one block of the reply. */
export function ToolRows(props: { children: JSX.Element; quiet?: string }) {
  return (
    <div class="qk-tool-rows" data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

export type DiffLine = { kind: "add" | "del" | "ctx"; text: string }

const MARK = { add: "+ ", del: "− ", ctx: "  " } satisfies Record<DiffLine["kind"], string>

/**
 * The changes to one file: its name, then its lines, added ones on the green tint, removed ones on the red. `wrap` breaks a
 * long line inside the card instead of cutting it at the edge: for a change the person approves, where every character of a
 * line has to be seen.
 */
export function DiffCard(props: { file: JSX.Element; lines: readonly DiffLine[]; wrap?: boolean; quiet?: string }) {
  return (
    <CodeBlock title={props.file} quiet={props.quiet}>
      <For each={props.lines}>
        {(line) => (
          <div class="qk-code-line" data-kind={line.kind} data-wrap={props.wrap ? "" : undefined}>
            {MARK[line.kind]}
            {line.text}
          </div>
        )}
      </For>
    </CodeBlock>
  )
}

export type ProgressStatus = "pending" | "in_progress" | "completed" | "skipped"

/** The mark of a step. With `label` it is an image that says its state ("Done"); without, it is decoration. */
export function ProgressIcon(props: { status: ProgressStatus; label?: string; /** `ok` draws a finished mark in the success colour (the inspector's plan and checks). */ tone?: "ok" }) {
  return (
    <span class="qk-progress-icon" data-status={props.status} data-tone={props.tone} role={props.label ? "img" : undefined} aria-label={props.label}>
      {Match.value(props.status).pipe(
        Match.when("completed", () => <CircleCheckIcon size={14} />),
        Match.when("in_progress", () => <CircleDotIcon size={14} />),
        Match.when("skipped", () => <CircleMinusIcon size={14} />),
        Match.orElse(() => <CircleIcon size={14} />),
      )}
    </span>
  )
}

/** The summary of a progress list ("3 of 6"): mono, so the digits do not jump. */
export function ProgressCount(props: { children: JSX.Element; quiet?: string }) {
  return (
    <span class="qk-progress-count" data-quiet={props.quiet}>
      {props.children}
    </span>
  )
}

export type ProgressItem = {
  text: JSX.Element
  status: ProgressStatus
  /** What the mark says to a reader: "Done", "In progress". */
  label?: string
  /** A mark at the end of the step (a child session's dot). */
  trailing?: JSX.Element
}

/** Steps with their state. The step in progress is the brightest, finished ones step back, waiting ones are dimmer, skipped ones are struck through. */
export function ProgressList(props: { items: readonly ProgressItem[]; label?: string; quiet?: string }) {
  return (
    <ol class="qk-progress" aria-label={props.label} data-quiet={props.quiet}>
      <For each={props.items}>
        {(item) => (
          <li class="qk-progress-step" data-status={item.status}>
            <ProgressIcon status={item.status} label={item.label} />
            <span class="qk-progress-text">{item.text}</span>
            <Show when={item.trailing}>
              <span class="qk-progress-trailing">{item.trailing}</span>
            </Show>
          </li>
        )}
      </For>
    </ol>
  )
}

/**
 * The keyboard copy of a focused message: ⌘C with nothing selected copies the whole message (`onCopy`); with a selection, or
 * from a field or a button inside the message, the browser copies as usual.
 */
function copyKey(onCopy: () => (() => void) | undefined) {
  return (event: KeyboardEvent) => {
    // Read on every press: a reply gets its copy only once it is written, after this handler is bound.
    const copy = onCopy()

    if (!copy) return

    const selection = document.getSelection()

    const state = { selectionEmpty: !selection || selection.isCollapsed, onMessage: event.target === event.currentTarget }

    if (!copiesMessage(event, state)) return
    event.preventDefault()
    copy()
  }
}

/**
 * The messages of a column as one stop of the keyboard: Tab lands on one message (the one focused last, else the latest),
 * ArrowUp and ArrowDown move between messages, Home and End go to the first and the last. A message is a `Bubble` or `Reply`
 * with a `label`. The keys work on a message the keyboard brought the focus to, not inside it: a field, a button or a scrolling
 * block in a message keeps its own, and a message focused by a click leaves the arrows to scroll the page. Call it from the
 * component that owns the column.
 */
export function createMessageRoving(column: () => HTMLElement | undefined) {
  onMount(() => {
    const root = column()

    if (!root) return
    let current: HTMLElement | undefined
    // The message the keyboard focused (Tab, the arrows), and whether a press is putting the focus where it lands.
    let keyed: HTMLElement | undefined
    let pressing = false
    let frame = 0

    const items = () => Array.from(root.querySelectorAll<HTMLElement>("[data-qk-message]"))

    const settle = () => {
      frame = 0
      const all = items()
      const stop = rovingStop(current ? all.indexOf(current) : -1, all.length)

      all.forEach((item, index) => {
        const tabIndex = index === stop ? 0 : -1

        if (item.tabIndex !== tabIndex) item.tabIndex = tabIndex
      })
    }

    // Messages come and go as the conversation grows: the stop is set again once per frame, not once per streamed word.
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(settle)
    }

    // A press focuses what it lands on in the same task; the flag clears after it. A press on the message that already has the
    // focus moves no focus, and still hands the arrows back to the page.
    const press = () => {
      keyed = undefined
      pressing = true
      setTimeout(() => (pressing = false))
    }

    const focus = (event: FocusEvent) => {
      const message = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-qk-message]") : null

      keyed = message && message === event.target && !pressing ? message : undefined

      if (!message || message === current || !root.contains(message)) return
      current = message
      settle()
    }

    const key = (event: KeyboardEvent) => {
      const message = event.target

      if (!(message instanceof HTMLElement) || message !== keyed) return
      const all = items()
      const next = rovingTarget(event, all.indexOf(message), all.length)

      if (next === undefined) return
      event.preventDefault()
      all[next]!.focus()
    }

    const observer = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(schedule)

    // A message whose tabindex was set again from its props (a new label) is settled too.
    observer?.observe(root, { childList: true, subtree: true, attributeFilter: ["tabindex"] })
    root.addEventListener("pointerdown", press, true)
    root.addEventListener("focusin", focus)
    root.addEventListener("keydown", key)
    settle()
    onCleanup(() => {
      observer?.disconnect()
      cancelAnimationFrame(frame)
      root.removeEventListener("pointerdown", press, true)
      root.removeEventListener("focusin", focus)
      root.removeEventListener("keydown", key)
    })
  })
}

/**
 * The person's message: a bubble at the end of the column, its text as typed. `via` names the button it came from.
 * `actions` are buttons of the message itself (copy it, rewind to it): they sit beside the bubble, out of sight until the
 * pointer is over the message or the focus is inside it, and always there on a screen that has no hover. A bubble with none
 * keeps the bare structure. `label` names the message for a screen reader ("Your message") and makes it one of the column's
 * messages the keyboard moves between (`createMessageRoving`); `onCopy` lets ⌘C on the focused message copy it whole.
 */
export function Bubble(props: {
  children: JSX.Element
  via?: JSX.Element
  quiet?: string
  viaQuiet?: string
  actions?: JSX.Element
  actionsQuiet?: string
  label?: string
  /** The id of the turn it draws: what the conversation's find keeps a match by. */
  turnId?: string
  onCopy?: () => void
}) {
  const bubble = () => (
    <div
      class="qk-bubble"
      data-quiet={props.quiet}
      data-turn-id={props.turnId}
      role={props.label ? "article" : undefined}
      aria-label={props.label}
      data-qk-message={props.label ? "" : undefined}
      tabindex={props.label ? -1 : undefined}
      onKeyDown={copyKey(() => props.onCopy)}
    >
      {props.children}
      <Show when={props.via}>
        <span class="qk-bubble-via" data-quiet={props.viaQuiet}>
          {props.via}
        </span>
      </Show>
    </div>
  )

  return (
    <Show when={props.actions} fallback={bubble()}>
      <div class="qk-bubble-row">
        <div class="qk-bubble-actions qk-message-actions" data-quiet={props.actionsQuiet}>
          {props.actions}
        </div>
        {bubble()}
      </div>
    </Show>
  )
}

/**
 * The model's reply: its blocks one under another, and under the last one the reply's own buttons (copy it). They sit in the
 * gap before the next turn, so they move nothing, and show while the pointer is over the reply or the focus is inside it;
 * `pinned` keeps them there (the last reply of the conversation). `stats` follow the buttons in the same row, one type with
 * figures of one width and a dot between them: how the turn ended, its seconds and tokens. They are text in the row, so a
 * screen reader reads them with the reply, whether the row is in sight or not. `held` keeps the row in sight too, on any
 * reply: a turn that failed or was stopped says so without a hover. `label` names the reply for a screen reader ("Molly's
 * reply") and makes it one of the column's messages (`createMessageRoving`); `onCopy` lets ⌘C on the focused reply copy it
 * whole. The root also carries `q-assistant`, the class the fidelity checks read.
 */
export function Reply(props: {
  children: JSX.Element
  actions?: JSX.Element
  stats?: readonly JSX.Element[]
  pinned?: boolean
  held?: boolean
  label?: string
  /** The id of the turn it draws: what the conversation's find keeps a match by. */
  turnId?: string
  onCopy?: () => void
  quiet?: string
  actionsQuiet?: string
  statsQuiet?: string
}) {
  const row = () => !!props.actions || !!props.stats?.length

  return (
    <div
      class="qk-reply q-assistant"
      data-quiet={props.quiet}
      data-turn-id={props.turnId}
      data-pinned={props.pinned ? "" : undefined}
      data-held={props.held ? "" : undefined}
      role={props.label ? "article" : undefined}
      aria-label={props.label}
      data-qk-message={props.label ? "" : undefined}
      tabindex={props.label ? -1 : undefined}
      onKeyDown={copyKey(() => props.onCopy)}
    >
      {props.children}
      <Show when={row()}>
        <div class="qk-reply-actions qk-message-actions" data-quiet={props.actionsQuiet}>
          {props.actions}
          <Show when={props.stats?.length}>
            <span class="qk-reply-stats" data-quiet={props.statsQuiet}>
              <For each={props.stats ?? []}>
                {(item, index) => (
                  <>
                    <Show when={index() > 0}>
                      <span class="qk-reply-dot" aria-hidden="true">
                        ·
                      </span>
                    </Show>
                    <span class="qk-reply-meta">{item}</span>
                  </>
                )}
              </For>
            </span>
          </Show>
        </div>
      </Show>
    </div>
  )
}

/**
 * The copy button of a message: a copy icon that turns into a check while `copied` (the caller holds that state, so ⌘C on the
 * message can set it too). The new icon comes in with the kit's swap; the label and the tooltip say "Copied" meanwhile.
 */
export function CopyButton(props: {
  label: string
  doneLabel: string
  copied: boolean
  onCopy: () => void
  size?: 24 | 28
  quiet?: string
}) {
  const [swapped, setSwapped] = createSignal(false)
  const label = () => (props.copied ? props.doneLabel : props.label)

  createEffect(on(() => props.copied, () => setSwapped(true), { defer: true }))

  return (
    <IconButton quiet={props.quiet} size={props.size ?? 24} label={label()} title={label()} onClick={() => props.onCopy()}>
      <span class="qk-copy-icon" data-swap={swapped() ? "" : undefined} data-copied={props.copied ? "" : undefined}>
        <Show when={props.copied} fallback={<CopyIcon size={14} />}>
          <CheckIcon size={14} />
        </Show>
      </span>
    </IconButton>
  )
}

/**
 * The model's markdown in the Quiet voice. It dresses whatever the shared Markdown component draws inside it (`children`): the
 * root carries `qk-prose` for the kit and `q-md`, the class the fidelity checks and e2e specs read. While the reply streams,
 * each word the Markdown component marks as new (`data-markdown-enter`) comes in from a blur (`prose.css`); the words already
 * on screen stay still, and under reduced motion none move.
 */
export function Prose(props: {
  children?: JSX.Element
  quiet?: string
  /** The id of the message it is text of: what a link to that message lands on. */
  message?: string
}) {
  return (
    <div class="qk-prose q-md" data-quiet={props.quiet} data-message-id={props.message}>
      {props.children}
    </div>
  )
}
