import { For, Show, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import {
  Button,
  ColumnHeader,
  EmptyState,
  Inline,
  KanbanBoard,
  KanbanCard,
  KanbanColumn,
  LinkButton,
  List,
  Mono,
  PageTitle,
  Panel,
  Stack,
  StatusText,
  Text,
} from "@opencode/quiet-kit"
import { CalendarIcon, CircleCrossIcon, CircleIcon, CirclePauseIcon, CircleRunIcon } from "@opencode/quiet-kit/icons"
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
      <Stack gap={2} quiet="heading">
        <PageTitle>{language.t("quiet.automations.title")}</PageTitle>
        <Text as="div" tone="muted">
          {language.t("quiet.automations.summary", { active: props.model.active, paused: props.model.paused })}
          <Show when={props.model.next}>
            {(next) => (
              <>
                {" "}
                {language.t("quiet.automations.next.before")}{" "}
                <Text tone="strong" class="qa-tn">
                  {next()}
                </Text>
                {language.t("quiet.automations.next.after")}
              </>
            )}
          </Show>
        </Text>
      </Stack>

      <List quiet="list">
        <For each={props.model.rows}>{(row, index) => <Row row={row} index={index()} />}</For>
      </List>

      <Stack gap={4} quiet="runs">
        <Stack gap={1}>
          <Text as="div" size="heading" role="heading" aria-level={2}>
            {language.t("quiet.automations.board.title")}
          </Text>
          <Text as="div" size="small" tone="muted">
            {language.t("quiet.automations.board.hint")}
          </Text>
        </Stack>
        <KanbanBoard variant="wrap" quiet="runColumns">
          <For each={props.model.columns}>{(column, index) => <RunColumn column={column} index={index()} />}</For>
        </KanbanBoard>
      </Stack>
    </>
  )
}

function Row(props: { row: AutomationRow; index: number }) {
  return (
    <li class="qa-row" data-quiet={`row${props.index}`}>
      <Stack gap={1} class="qa-row-name">
        <Text class="qa-row-title" tone="strong">
          {props.row.name}
        </Text>
        <Mono tone="muted">{props.row.where}</Mono>
      </Stack>
      <Stack gap={1} class="qa-row-status">
        <StatusText
          tone={props.row.status.tone === "muted" ? undefined : props.row.status.tone}
          icon={statusIcons[props.row.status.icon]()}
        >
          {props.row.status.text}
        </StatusText>
        <Text size="caption" tone="muted">
          {props.row.detail}
        </Text>
      </Stack>
      <Inline gap={4} class="qa-row-actions">
        <For each={props.row.actions}>
          {(action) => (
            <LinkButton plain tone={action.muted ? "muted" : undefined} onClick={() => action.onSelect()}>
              {action.label}
            </LinkButton>
          )}
        </For>
      </Inline>
    </li>
  )
}

function RunColumn(props: { column: AutomationRunColumn; index: number }) {
  return (
    <KanbanColumn quiet={`runCol${props.index}`}>
      <ColumnHeader
        level={3}
        compact
        title={props.column.name}
        count={props.column.count}
        emphasis={props.column.emphasis === "strong" ? "strong" : undefined}
      />
      <For each={props.column.cards}>
        {(card, row) => (
          <RunCard card={card} waiting={props.column.id === "waiting"} id={`runCard${props.index}${row()}`} />
        )}
      </For>
    </KanbanColumn>
  )
}

function RunCard(props: { card: AutomationRunCard; waiting: boolean; id: string }) {
  return (
    <KanbanCard
      level={4}
      class="qa-run"
      quiet={props.id}
      title={props.card.title}
      glyph={<CalendarIcon size={14} width={1.8} />}
      where={props.card.where}
      state={props.card.state}
      stateTone={props.card.tone === "muted" ? undefined : props.card.tone}
      stateIcon={props.card.icon === "fail" ? <CircleCrossIcon size={13} /> : undefined}
      meta={props.card.meta}
      tone={props.waiting ? "warn" : undefined}
      actions={
        props.card.primary || props.card.open ? (
          <>
            <Show when={props.card.primary}>
              {(primary) => (
                <Button variant="primary" onClick={() => primary().onSelect()}>
                  {primary().label}
                </Button>
              )}
            </Show>
            <Show when={props.card.open}>
              {(open) => (
                <Button variant="ghost" onClick={() => open().onSelect()}>
                  {open().label}
                </Button>
              )}
            </Show>
          </>
        ) : undefined
      }
    />
  )
}

/** The inbox (mockup 14, right column): results nobody has to decide on, kept on this machine. */
export function QuietInbox(props: { model: InboxModel }) {
  const language = useLanguage()

  return (
    <div class="qa-inbox">
      <Panel as="aside" label={language.t("quiet.inbox.title")} quiet="inbox">
        <Stack gap={1} quiet="inboxHead">
          <Inline justify="between" align="baseline">
            <Text as="div" size="heading" role="heading" aria-level={2}>
              {language.t("quiet.inbox.title")}
            </Text>
            <Show when={props.model.unread > 0}>
              <Text size="caption" tone="muted">
                {language.t("quiet.inbox.new", { count: props.model.unread })}
              </Text>
            </Show>
          </Inline>
          <Text as="div" size="small" tone="muted">
            {language.t("quiet.inbox.lead")}
          </Text>
        </Stack>
        <For each={props.model.items}>{(item, index) => <InboxItem item={item} index={index()} />}</For>
        <Show when={props.model.items.length === 0}>
          <EmptyState>{language.t("quiet.inbox.empty")}</EmptyState>
        </Show>
        <Inline justify="between" align="baseline" class="qa-inbox-foot" quiet="inboxFoot">
          <Text size="small" tone="muted">
            {language.plural("quiet.inbox.count", props.model.items.length)}
          </Text>
          <Show when={props.model.items.length > 0}>
            <LinkButton tone="muted" onClick={() => props.model.onDismissAll()}>
              {language.t("quiet.inbox.dismissAll")}
            </LinkButton>
          </Show>
        </Inline>
      </Panel>
    </div>
  )
}

function InboxItem(props: { item: InboxEntry; index: number }) {
  const language = useLanguage()

  return (
    <Stack gap={2} class="qa-item" data-unread={props.item.unread ? "" : undefined} quiet={`item${props.index}`}>
      <Inline justify="between" align="baseline" gap={2}>
        <Text class="qa-item-title" tone={props.item.unread ? "strong" : "muted"}>
          {props.item.title}
        </Text>
        <Show when={props.item.badge}>
          {(badge) => (
            <Text size="caption" tone={badge().tone}>
              {badge().text}
            </Text>
          )}
        </Show>
      </Inline>
      <Mono tone="muted">{props.item.source}</Mono>
      <Text as="div" size="small" tone="muted" class="qa-item-body">
        {props.item.body}
      </Text>
      <Inline gap={4}>
        <Show when={props.item.open}>
          {(open) => <LinkButton plain onClick={() => open()()}>{language.t("quiet.inbox.open")}</LinkButton>}
        </Show>
        <Show when={props.item.dismiss}>
          {(dismiss) => (
            <LinkButton tone="muted" onClick={() => dismiss()()}>
              {language.t("quiet.inbox.dismiss")}
            </LinkButton>
          )}
        </Show>
      </Inline>
    </Stack>
  )
}
