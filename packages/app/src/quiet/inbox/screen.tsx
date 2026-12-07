import { Key } from "@solid-primitives/keyed"
import { Show, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import {
  Badge,
  createListRoving,
  EmptyState,
  Inline,
  LinkButton,
  List,
  ListItem,
  Mono,
  Section,
  SettingsPage,
  Text,
  VisuallyHidden,
} from "@molly/quiet-kit"
import type { InboxEntry } from "../automations/model"
import { inboxQuiet, type InboxScreenModel, type InboxSessionRow } from "./model"
import "./inbox.css"

/**
 * The Inbox (screen 15): what waits for the person, what is at work, and what the automations brought, one section each on the
 * page frame of Settings. The rows are one Tab stop: the arrows or J and K move between them across the sections, Enter opens
 * one. With nothing on any list the page says so once.
 */
export function QuietInboxPage(props: { model: InboxScreenModel }) {
  const language = useLanguage()
  let root: HTMLDivElement | undefined

  // When the last row leaves with the focus, the page heading takes it rather than the body.
  createListRoving(() => root, { fallback: () => root?.querySelector<HTMLElement>(".qk-page-title") ?? undefined })

  // The digit is for the eye; a reader hears "2 sessions" (a label on a span without a role is skipped by many readers).
  const count = (value: number) => (
    <Text size="small" tone="muted" class="qi-count">
      <span aria-hidden="true">{value}</span>
      <VisuallyHidden>{language.plural("quiet.inboxScreen.count", value)}</VisuallyHidden>
    </Text>
  )

  return (
    <div ref={root} class="qi-root">
      <SettingsPage title={language.t("quiet.inboxScreen.title")} page="inbox" quiet="inboxPage">
        <Show when={props.model.loading}>
          <EmptyState tone="loading" quiet="inboxLoading">
            {language.t("quiet.inboxScreen.loading")}
          </EmptyState>
        </Show>

        <Show when={inboxQuiet(props.model)}>
          <EmptyState title={language.t("quiet.inboxScreen.quiet.title")} quiet="inboxQuiet">
            {language.t("quiet.inboxScreen.quiet.body")}
          </EmptyState>
        </Show>

        <Show when={!props.model.loading && !inboxQuiet(props.model)}>
          <Section
            title={language.t("quiet.inboxScreen.waiting.title")}
            aside={count(props.model.waiting.length)}
            quiet="inboxWaiting"
          >
            <Rows
              rows={props.model.waiting}
              label={language.t("quiet.inboxScreen.waiting.title")}
              empty={language.t("quiet.inboxScreen.waiting.empty")}
              quiet="inboxWaitingEmpty"
            />
          </Section>

          <Section
            title={language.t("quiet.inboxScreen.working.title")}
            aside={count(props.model.working.length)}
            quiet="inboxWorking"
          >
            <Rows
              rows={props.model.working}
              label={language.t("quiet.inboxScreen.working.title")}
              empty={language.t("quiet.inboxScreen.working.empty")}
              quiet="inboxWorkingEmpty"
            />
          </Section>

          <Show when={props.model.results}>
            {(results) => (
              <Section
                title={language.t("quiet.inboxScreen.results.title")}
                description={
                  results().unread > 0 ? language.t("quiet.inbox.new", { count: results().unread }) : undefined
                }
                aside={
                  <Show when={results().items.length > 0}>
                    <LinkButton tone="muted" quiet="inboxDismissAll" onClick={() => results().onDismissAll()}>
                      {language.t("quiet.inbox.dismissAll")}
                    </LinkButton>
                  </Show>
                }
                quiet="inboxResults"
              >
                <Show
                  when={results().items.length > 0}
                  fallback={<EmptyState quiet="inboxResultsEmpty">{language.t("quiet.inboxScreen.results.empty")}</EmptyState>}
                >
                  <List divided label={language.t("quiet.inboxScreen.results.title")}>
                    <Key each={results().items} by={(item) => item.key}>
                      {(item) => <ResultRow item={item()} />}
                    </Key>
                  </List>
                </Show>
              </Section>
            )}
          </Show>
        </Show>
      </SettingsPage>
    </div>
  )
}

function Rows(props: { rows: readonly InboxSessionRow[]; label: string; empty: string; quiet: string }) {
  return (
    <Show when={props.rows.length > 0} fallback={<EmptyState quiet={props.quiet}>{props.empty}</EmptyState>}>
      <List divided label={props.label}>
        <Key each={props.rows} by={(row) => row.key}>
          {(row) => <SessionRow row={row()} />}
        </Key>
      </List>
    </Show>
  )
}

/** "project · what it asks · 3/6": the line under a session's title, the parts it has. */
function SessionLine(props: { row: InboxSessionRow }) {
  const parts = (): JSX.Element[] => [
    props.row.project,
    ...(props.row.ask ? [<Mono class="qi-ask">{props.row.ask}</Mono>] : []),
    ...(props.row.progress
      ? [
          <span class="qi-progress" title={props.row.progress.label} aria-label={props.row.progress.label}>
            {props.row.progress.text}
          </span>,
        ]
      : []),
  ]

  return <>{parts().flatMap((part, index) => (index === 0 ? [part] : [" · ", part]))}</>
}

function SessionRow(props: { row: InboxSessionRow }) {
  return (
    <ListItem
      roving
      class="qi-row"
      quiet="inboxRow"
      data-key={props.row.key}
      title={<span class="qi-title">{props.row.title}</span>}
      meta={
        <Badge tone={props.row.tone} dot>
          {props.row.state}
        </Badge>
      }
      description={<SessionLine row={props.row} />}
      actions={
        <Text size="small" tone="muted" class="qi-time">
          {props.row.time}
        </Text>
      }
      onSelect={() => props.row.open()}
    />
  )
}

function ResultRow(props: { item: InboxEntry }) {
  const language = useLanguage()

  return (
    <ListItem
      // A result with nothing to open is not a stop of the keyboard: its Dismiss button is.
      roving={!!props.item.open}
      class="qi-row"
      quiet="inboxResult"
      data-read={props.item.unread ? undefined : ""}
      title={<span class="qi-title">{props.item.title}</span>}
      meta={
        <Show when={props.item.badge}>
          {(badge) => (
            <Badge tone={badge().tone} dot>
              {badge().text}
            </Badge>
          )}
        </Show>
      }
      description={
        <>
          <Mono tone="muted">{props.item.source}</Mono>
          <Show when={props.item.body}>
            <span class="qi-body">{props.item.body}</span>
          </Show>
        </>
      }
      actions={
        <Inline gap={4}>
          <Show when={props.item.open}>
            {(open) => (
              <LinkButton plain onClick={() => open()()}>
                {language.t("quiet.inbox.open")}
              </LinkButton>
            )}
          </Show>
          <Show when={props.item.dismiss}>
            {(dismiss) => (
              <LinkButton tone="muted" onClick={() => dismiss()()}>
                {language.t("quiet.inbox.dismiss")}
              </LinkButton>
            )}
          </Show>
        </Inline>
      }
      onSelect={props.item.open ? () => props.item.open?.() : undefined}
    />
  )
}
