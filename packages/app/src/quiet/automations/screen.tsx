import { For, Show, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { CalendarIcon, CircleCrossIcon, CircleIcon, CirclePauseIcon, CircleRunIcon } from "../shell/icons"
import type {
  AutomationRow,
  AutomationRunCard,
  AutomationRunColumn,
  AutomationsModel,
  AutomationStatusIcon,
  InboxEntry,
  InboxModel,
} from "./model"
import "./automations.css"

const statusIcons: Record<AutomationStatusIcon, () => JSX.Element> = {
  run: () => <CircleRunIcon size={13} />,
  idle: () => <CircleIcon size={13} />,
  fail: () => <CircleCrossIcon size={13} />,
  pause: () => <CirclePauseIcon size={13} />,
}

/**
 * The page of the automations screen (mockup 14): the automations list, then what their runs look like on the board.
 * The inbox is the aside next to it (`QuietInbox`).
 */
export function QuietAutomations(props: { model: AutomationsModel }) {
  const language = useLanguage()

  return (
    <>
      <div class="qa-heading" data-quiet="heading">
        <h1>{language.t("quiet.automations.title")}</h1>
        <div class="qa-lead">
          {language.t("quiet.automations.summary", { active: props.model.active, paused: props.model.paused })}
          <Show when={props.model.next}>
            {(next) => (
              <>
                {" "}
                {language.t("quiet.automations.next.before")}{" "}
                <span class="qa-tn qa-strong">{next()}</span>
                {language.t("quiet.automations.next.after")}
              </>
            )}
          </Show>
        </div>
      </div>

      <section class="qa-list" data-quiet="list">
        <For each={props.model.rows}>{(row, index) => <Row row={row} index={index()} />}</For>
      </section>

      <section class="qa-board" data-quiet="runs">
        <div class="qa-board-head">
          <h2>{language.t("quiet.automations.board.title")}</h2>
          <div>{language.t("quiet.automations.board.hint")}</div>
        </div>
        <div class="qa-board-columns" data-quiet="runColumns">
          <For each={props.model.columns}>{(column, index) => <RunColumn column={column} index={index()} />}</For>
        </div>
      </section>
    </>
  )
}

function Row(props: { row: AutomationRow; index: number }) {
  return (
    <div class="qa-row" data-quiet={`row${props.index}`}>
      <div class="qa-row-name">
        <span class="qa-row-title">{props.row.name}</span>
        <span class="qa-row-where">{props.row.where}</span>
      </div>
      <div class="qa-row-status">
        <span class="qa-status" data-tone={props.row.status.tone}>
          {statusIcons[props.row.status.icon]()}
          {props.row.status.text}
        </span>
        <span class="qa-row-detail">{props.row.detail}</span>
      </div>
      <div class="qa-row-actions">
        <For each={props.row.actions}>
          {(action) => (
            <a
              href="#"
              classList={{ "qa-muted": action.muted }}
              onClick={(event) => {
                event.preventDefault()
                action.onSelect()
              }}
            >
              {action.label}
            </a>
          )}
        </For>
      </div>
    </div>
  )
}

function RunColumn(props: { column: AutomationRunColumn; index: number }) {
  return (
    <section class="qa-column" data-quiet={`runCol${props.index}`}>
      <div class="qa-column-head">
        <h3 data-emphasis={props.column.emphasis}>{props.column.name}</h3>
        <span class="qa-count qa-tn">{props.column.count}</span>
      </div>
      <For each={props.column.cards}>{(card, row) => <RunCard card={card} waiting={props.column.id === "waiting"} id={`runCard${props.index}${row()}`} />}</For>
    </section>
  )
}

function RunCard(props: { card: AutomationRunCard; waiting: boolean; id: string }) {
  return (
    <article class="qa-card" classList={{ "qa-card--wait": props.waiting }} data-quiet={props.id}>
      <div class="qa-card-title">
        <span class="qa-card-glyph">
          <CalendarIcon size={14} width={1.8} />
        </span>
        <h4>{props.card.title}</h4>
      </div>
      <div class="qa-card-where">{props.card.where}</div>
      <div class="qa-card-state">
        <span class="qa-card-status" data-tone={props.card.tone}>
          <Show when={props.card.icon === "fail"}>
            <CircleCrossIcon size={12.5} />
          </Show>
          {props.card.state}
        </span>
        <span class="qa-card-meta">{props.card.meta}</span>
      </div>
      <Show when={props.card.primary || props.card.open}>
        <div class="qa-card-actions">
          <Show when={props.card.primary}>
            {(primary) => (
              <button type="button" class="qa-primary" onClick={() => primary().onSelect()}>
                {primary().label}
              </button>
            )}
          </Show>
          <Show when={props.card.open}>
            {(open) => (
              <button type="button" class="qa-text" onClick={() => open().onSelect()}>
                {open().label}
              </button>
            )}
          </Show>
        </div>
      </Show>
    </article>
  )
}

/** The inbox (mockup 14, right column): results nobody has to decide on, kept on this machine. */
export function QuietInbox(props: { model: InboxModel }) {
  const language = useLanguage()

  return (
    <aside class="qa-inbox" aria-label={language.t("quiet.inbox.title")} data-quiet="inbox">
      <div class="qa-inbox-head" data-quiet="inboxHead">
        <div class="qa-inbox-title">
          <h2>{language.t("quiet.inbox.title")}</h2>
          <Show when={props.model.unread > 0}>
            <span>{language.t("quiet.inbox.new", { count: props.model.unread })}</span>
          </Show>
        </div>
        <div class="qa-inbox-lead">{language.t("quiet.inbox.lead")}</div>
      </div>
      <For each={props.model.items}>{(item, index) => <InboxItem item={item} index={index()} />}</For>
      <Show when={props.model.items.length === 0}>
        <div class="qa-inbox-empty">{language.t("quiet.inbox.empty")}</div>
      </Show>
      <div class="qa-inbox-foot" data-quiet="inboxFoot">
        <span>{language.plural("quiet.inbox.count", props.model.items.length)}</span>
        <Show when={props.model.items.length > 0}>
          <a
            href="#"
            class="qa-muted"
            onClick={(event) => {
              event.preventDefault()
              props.model.onDismissAll()
            }}
          >
            {language.t("quiet.inbox.dismissAll")}
          </a>
        </Show>
      </div>
    </aside>
  )
}

function InboxItem(props: { item: InboxEntry; index: number }) {
  const language = useLanguage()

  return (
    <div class="qa-item" data-unread={props.item.unread ? "" : undefined} data-quiet={`item${props.index}`}>
      <div class="qa-item-head">
        <span class="qa-item-title">{props.item.title}</span>
        <Show when={props.item.badge}>
          {(badge) => (
            <span class="qa-item-badge" data-tone={badge().tone}>
              {badge().text}
            </span>
          )}
        </Show>
      </div>
      <div class="qa-item-source">{props.item.source}</div>
      <div class="qa-item-body">{props.item.body}</div>
      <div class="qa-item-actions">
        <Show when={props.item.open}>
          {(open) => (
            <a
              href="#"
              onClick={(event) => {
                event.preventDefault()
                open()()
              }}
            >
              {language.t("quiet.inbox.open")}
            </a>
          )}
        </Show>
        <Show when={props.item.dismiss}>
          {(dismiss) => (
            <a
              href="#"
              class="qa-muted"
              onClick={(event) => {
                event.preventDefault()
                dismiss()()
              }}
            >
              {language.t("quiet.inbox.dismiss")}
            </a>
          )}
        </Show>
      </div>
    </div>
  )
}
