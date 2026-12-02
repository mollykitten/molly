import { For, Match, Show, Switch } from "solid-js"
import { CircleDotIcon, ChevronDownIcon, ChevronRightIcon, TerminalIcon } from "../shell/icons"
import type { QuietApprovalModel, QuietBlock, QuietTurn, Segment } from "./model"
import "./session.css"

function Segments(props: { value: readonly Segment[] }) {
  return (
    <For each={props.value}>
      {(segment) =>
        typeof segment === "string" ? (
          <>{segment}</>
        ) : (
          <span class={`q-tone q-tone--${segment.tone}`}>{segment.text}</span>
        )
      }
    </For>
  )
}

/** The conversation: user bubbles and the assistant's blocks, in the mockups' column. */
export function QuietTimeline(props: { turns: readonly QuietTurn[] }) {
  return (
    <For each={props.turns}>
      {(turn) => (
        <Show
          when={turn.type === "assistant" && turn}
          fallback={
            <div class="q-bubble" data-quiet="userBubble">
              {(turn as Extract<QuietTurn, { type: "user" }>).text}
            </div>
          }
        >
          {(assistant) => (
            <div class="q-assistant" data-quiet="assistant">
              <For each={(assistant() as Extract<QuietTurn, { type: "assistant" }>).blocks}>
                {(block) => <QuietBlockView block={block} />}
              </For>
            </div>
          )}
        </Show>
      )}
    </For>
  )
}

export function QuietBlockView(props: { block: QuietBlock }) {
  return (
    <Switch>
      <Match when={props.block.type === "text" && props.block}>
        {(block) => (
          <p class="q-p">
            <For each={(block() as Extract<QuietBlock, { type: "text" }>).segments}>
              {(segment) => (typeof segment === "string" ? <>{segment}</> : <code class="q-code">{segment.code}</code>)}
            </For>
          </p>
        )}
      </Match>
      <Match when={props.block.type === "actions" && props.block}>
        {(block) => <ActionsGroup block={block() as Extract<QuietBlock, { type: "actions" }>} />}
      </Match>
      <Match when={props.block.type === "row" && props.block}>
        {(block) => {
          const row = () => block() as Extract<QuietBlock, { type: "row" }>

          return (
            <div class="q-row q-row--result" data-quiet="resultRow">
              <span class="q-row-label">{row().label}</span>
              <span class="q-row-detail">
                <Segments value={row().detail} />
              </span>
            </div>
          )
        }}
      </Match>
      <Match when={props.block.type === "diff" && props.block}>
        {(block) => {
          const diff = () => block() as Extract<QuietBlock, { type: "diff" }>

          return (
            <div class="q-card q-diff" data-quiet="diffCard">
              <div class="q-card-title">{diff().file}</div>
              <For each={diff().lines}>
                {(line) => (
                  <div class="q-diff-line" data-kind={line.kind}>
                    {line.kind === "add" ? "+ " : line.kind === "del" ? "− " : "  "}
                    {line.text}
                  </div>
                )}
              </For>
            </div>
          )
        }}
      </Match>
      <Match when={props.block.type === "shell" && props.block}>
        {(block) => {
          const shell = () => block() as Extract<QuietBlock, { type: "shell" }>

          return (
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
          )
        }}
      </Match>
      <Match when={props.block.type === "approval" && props.block}>
        {(block) => <QuietApproval model={(block() as Extract<QuietBlock, { type: "approval" }>).model} />}
      </Match>
      <Match when={props.block.type === "waiting" && props.block}>
        {(block) => (
          <div class="q-waiting" data-quiet="replyWait">
            <span class="q-waiting-icon">
              <CircleDotIcon size={14} />
            </span>
            {(block() as Extract<QuietBlock, { type: "waiting" }>).label}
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
          <TerminalIcon size={16} />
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
