import { Predicate } from "effect"
import { For, Index, Match, Show, Switch } from "solid-js"
import { ChatIcon, CircleDotIcon, ChevronDownIcon, ChevronRightIcon, MeterIcon, TerminalIcon } from "../shell/icons"
import type { QuietApprovalModel, QuietBlock, QuietDiffLine, QuietProposalModel, QuietTurn, Segment } from "./model"
import { QuietMarkdown } from "./markdown"
import { QuietPlan } from "./plan"
import { QuietWrapUp } from "../git/wrapup"
import "./session.css"
import "./subsessions.css"

const DIFF_MARK = { add: "+ ", del: "− ", ctx: "  " } satisfies Record<QuietDiffLine["kind"], string>

/** The member of a discriminated union that has the given `type`, or nothing, for a `<Match when>`. */
function narrow<T extends { type: string }, K extends T["type"]>(value: T, type: K): Extract<T, { type: K }> | undefined {
  // SAFETY: `value.type === type` is checked, and `type` is the discriminant of the member `Extract` selects.
  return value.type === type ? (value as Extract<T, { type: K }>) : undefined
}

function Segments(props: { value: readonly Segment[] }) {
  return (
    <For each={props.value}>
      {(segment) =>
        Predicate.isString(segment) ? (
          <>{segment}</>
        ) : (
          <span class={`q-tone q-tone--${segment.tone}`}>{segment.text}</span>
        )
      }
    </For>
  )
}

/**
 * The conversation: user bubbles and the assistant's blocks, in the mockups' column. `Index`, not `For`: the turns are
 * rebuilt on every streamed delta, and `For` keys by object, so it would mount every reply's Markdown again per token.
 */
export function QuietTimeline(props: { turns: readonly QuietTurn[] }) {
  return (
    <Index each={props.turns}>
      {(turn) => (
        <Switch>
          <Match when={narrow(turn(), "user")}>
            {(user) => (
              <div class="q-bubble" data-quiet="userBubble">
                {user().text}
                <Show when={user().via}>
                  {(via) => (
                    <span class="q-bubble-via" data-quiet="userBubbleVia">
                      {via()}
                    </span>
                  )}
                </Show>
              </div>
            )}
          </Match>
          <Match when={narrow(turn(), "assistant")}>
            {(assistant) => (
              <div class="q-assistant" data-quiet="assistant">
                <Index each={assistant().blocks}>{(block) => <QuietBlockView block={block()} />}</Index>
              </div>
            )}
          </Match>
        </Switch>
      )}
    </Index>
  )
}

export function QuietBlockView(props: { block: QuietBlock }) {
  return (
    <Switch>
      <Match when={narrow(props.block, "text")}>
        {(block) => (
          <p class="q-p">
            <For each={block().segments}>
              {(segment) => (Predicate.isString(segment) ? <>{segment}</> : <code class="q-code">{segment.code}</code>)}
            </For>
          </p>
        )}
      </Match>
      <Match when={narrow(props.block, "markdown")}>{(block) => <QuietMarkdown block={block()} />}</Match>
      <Match when={narrow(props.block, "actions")}>{(block) => <ActionsGroup block={block()} />}</Match>
      <Match when={narrow(props.block, "row")}>
        {(row) => (
          <div class="q-row q-row--result" data-quiet="resultRow">
            <span class="q-row-label">{row().label}</span>
            <span class="q-row-detail">
              <Segments value={row().detail} />
            </span>
          </div>
        )}
      </Match>
      <Match when={narrow(props.block, "diff")}>
        {(diff) => (
          <div class="q-card q-diff" data-quiet="diffCard">
            <div class="q-card-title">{diff().file}</div>
            <For each={diff().lines}>
              {(line) => (
                <div class="q-diff-line" data-kind={line.kind}>
                  {DIFF_MARK[line.kind]}
                  {line.text}
                </div>
              )}
            </For>
          </div>
        )}
      </Match>
      <Match when={narrow(props.block, "shell")}>
        {(shell) => (
          <div class="q-card q-shell" data-quiet="shellCard">
            <div class="q-card-title q-shell-head">
              <TerminalIcon size={14} />
              <span class="q-shell-command">{shell().command}</span>
              <Show when={shell().status}>
                <span class="q-shell-status">{shell().status}</span>
              </Show>
            </div>
            <Show when={shell().output}>
              <pre class="q-shell-output">{shell().output}</pre>
            </Show>
          </div>
        )}
      </Match>
      <Match when={narrow(props.block, "approval")}>{(block) => <QuietApproval model={block().model} />}</Match>
      <Match when={narrow(props.block, "proposal")}>{(block) => <QuietProposal model={block().model} />}</Match>
      <Match when={narrow(props.block, "wrapup")}>{(block) => <QuietWrapUp model={block().model} />}</Match>
      <Match when={narrow(props.block, "note")}>
        {(note) => (
          <div class="q-note" data-quiet="sessionNote">
            <span class="q-note-icon">
              <ChatIcon size={14} />
            </span>
            <span class="q-note-text">
              <span class="q-note-label">{note().label}</span>
              {note().text}
            </span>
            <Show when={note().open}>
              {(open) => (
                <button type="button" class="q-note-open" onClick={() => open().onSelect?.()}>
                  {open().label}
                </button>
              )}
            </Show>
          </div>
        )}
      </Match>
      <Match when={narrow(props.block, "plan")}>{(block) => <QuietPlan model={block().model} />}</Match>
      <Match when={narrow(props.block, "waiting")}>
        {(block) => (
          <div class="q-waiting" data-quiet="replyWait">
            <span class="q-waiting-icon">
              <CircleDotIcon size={14} />
            </span>
            {block().label}
          </div>
        )}
      </Match>
    </Switch>
  )
}

function ActionsGroup(props: { block: Extract<QuietBlock, { type: "actions" }> }) {
  return (
    <div class="q-group" data-quiet="toolGroup">
      <button
        type="button"
        class="q-group-toggle"
        data-quiet="toolSummary"
        aria-expanded={props.block.open}
        onClick={() => props.block.onToggle?.()}
      >
        <Show when={props.block.open} fallback={<ChevronRightIcon size={14} />}>
          <ChevronDownIcon size={14} />
        </Show>
        {props.block.label}
      </button>
      <Show when={props.block.open}>
        <For each={props.block.rows}>
          {(row) => (
            <div class="q-row q-row--action">
              <span class="q-row-label">{row.label}</span>
              <span class="q-row-detail">
                <Segments value={row.detail} />
              </span>
            </div>
          )}
        </For>
      </Show>
    </div>
  )
}

/** The inline approval card of the mockups: the command, what it may touch, and the answers. */
export function QuietApproval(props: { model: QuietApprovalModel }) {
  const m = () => props.model

  return (
    <article class="q-approval" data-quiet="approval" data-risky={m().risky ? "" : undefined}>
      <div class="q-approval-head">
        <span class="q-approval-title">
          <Switch fallback={<TerminalIcon size={16} />}>
            <Match when={m().icon === "meter"}>
              <MeterIcon size={16} />
            </Match>
            <Match when={m().icon === "session"}>
              <ChatIcon size={16} />
            </Match>
          </Switch>
          {m().title}
        </span>
        <Show when={m().meta}>
          <span class="q-approval-meta">{m().meta}</span>
        </Show>
      </div>
      <Show when={m().command}>
        <div class="q-approval-command">{m().command}</div>
      </Show>
      <Show when={m().hint}>
        <div class="q-approval-hint">{m().hint}</div>
      </Show>
      <div class="q-approval-actions" data-quiet="approvalActions">
        <button type="button" class="q-btn q-btn--primary" onClick={() => m().primary.onSelect?.()}>
          {m().primary.label}
        </button>
        <Show when={m().secondary}>
          {(secondary) => (
            <button type="button" class="q-btn q-btn--outline" onClick={() => secondary().onSelect?.()}>
              {secondary().label}
            </button>
          )}
        </Show>
        <Show when={m().deny}>
          {(deny) => (
            <button type="button" class="q-btn q-btn--ghost" onClick={() => deny().onSelect?.()}>
              {deny().label}
            </button>
          )}
        </Show>
      </div>
    </article>
  )
}

/**
 * A session the brain suggested: its name, the first line of its brief (all of it on hover), how it would run, and the two
 * answers. Same skeleton as the approval card, which it sits next to. While "Start it" runs, both answers wait.
 */
export function QuietProposal(props: { model: QuietProposalModel }) {
  const m = () => props.model
  const busy = () => m().state === "starting"

  return (
    <article class="q-approval q-proposal" data-quiet="proposal" data-state={m().state} aria-busy={busy()}>
      <div class="q-approval-head">
        <span class="q-approval-title">
          <ChatIcon size={16} />
          {m().title}
        </span>
        <Show when={m().meta}>
          <span class="q-approval-meta">{m().meta}</span>
        </Show>
      </div>
      <div class="q-proposal-body">
        <div class="q-proposal-name">{m().name}</div>
        <Show when={m().brief}>
          <div class="q-proposal-brief" title={m().briefFull}>
            {m().brief}
          </div>
        </Show>
        <Show when={m().params}>
          <div class="q-approval-hint">{m().params}</div>
        </Show>
      </div>
      <Show when={m().error}>
        <div class="q-proposal-error" role="alert">
          {m().error}
        </div>
      </Show>
      <div class="q-approval-actions" data-quiet="proposalActions">
        <button type="button" class="q-btn q-btn--primary" disabled={busy()} onClick={() => m().start.onSelect?.()}>
          {m().start.label}
        </button>
        <button type="button" class="q-btn q-btn--ghost" disabled={busy()} onClick={() => m().dismiss.onSelect?.()}>
          {m().dismiss.label}
        </button>
      </div>
    </article>
  )
}
