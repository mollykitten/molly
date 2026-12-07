import { createSignal, Index, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import {
  Button,
  ColumnHeader,
  EmptyState,
  KanbanBoard,
  KanbanCard,
  KanbanColumn,
  PageTitle,
  Stack,
  Tabs,
  Text,
  TextField,
} from "@opencode/quiet-kit"
import type { BoardCard, BoardColumn, BoardModel } from "./model"
import "./board.css"

/**
 * The Quiet board (mockup 08): the heading with the day's numbers, the project tabs and New task, then one column per
 * state. Presentational; the adapter derives the columns from sessions, automations and the local ideas.
 */
export function QuietBoard(props: { model: BoardModel }) {
  const language = useLanguage()

  return (
    <>
      <section class="qb-intro" data-quiet="intro">
        <Stack gap={1}>
          <PageTitle>{language.t("quiet.board.title")}</PageTitle>
          <Text as="div" tone="muted">
            {language.t("quiet.board.working", { count: props.model.working })} ·{" "}
            <Text tone="strong">{language.t("quiet.board.waiting", { count: props.model.waiting })}</Text> ·{" "}
            {language.t("quiet.board.cost", { cost: props.model.cost })}
          </Text>
        </Stack>
        <div class="qb-tools">
          <Tabs
            variant="links"
            label={language.t("quiet.board.projects")}
            quiet="projects"
            items={props.model.projects.map((project) => ({ value: project.key, label: project.label }))}
            value={props.model.projects.find((project) => project.active)?.key ?? ""}
            onChange={(key) => props.model.onProject(key)}
          />
          <Button variant="inverse" size="lg" class="qb-new" quiet="newTask" onClick={() => props.model.onNewTask()}>
            {language.t("quiet.board.newTask")}
          </Button>
        </div>
      </section>

      <KanbanBoard quiet="columns">
        <Index each={props.model.columns}>{(column, index) => <Column column={column()} index={index} />}</Index>
      </KanbanBoard>
    </>
  )
}

function Column(props: { column: BoardColumn; index: number }) {
  const language = useLanguage()
  const [draft, setDraft] = createSignal("")

  return (
    <KanbanColumn id={props.column.id} tall quiet={`col${props.index}`}>
      <ColumnHeader
        title={props.column.name}
        count={props.column.count}
        emphasis={props.column.emphasis === "base" ? undefined : props.column.emphasis}
        quiet={`col${props.index}Head`}
      />
      <Show when={props.column.quickAdd}>
        {(add) => (
          <TextField
            variant="underline"
            width="fill"
            class="qb-add"
            quiet="quickAdd"
            label={add().label}
            placeholder={add().placeholder}
            value={draft()}
            onInput={setDraft}
            submitOnShift
            onSubmit={(value) => {
              const text = value.trim()

              if (!text) return
              add().onAdd(text)
              setDraft("")
            }}
          />
        )}
      </Show>
      {/* By position, so a recount does not rebuild the cards or the quick-add field under the person's hands. */}
      <Index each={props.column.cards}>
        {(card, row) => <Card card={card()} waiting={props.column.id === "waiting"} id={`card${props.index}${row}`} />}
      </Index>
      <Show when={props.column.cards.length === 0 && !props.column.quickAdd}>
        <EmptyState>{language.t("quiet.board.empty")}</EmptyState>
      </Show>
    </KanbanColumn>
  )
}

function Card(props: { card: BoardCard; waiting: boolean; id: string }) {
  return (
    <KanbanCard
      quiet={props.id}
      title={props.card.title}
      onOpen={props.card.onOpen}
      where={props.card.where}
      ask={props.card.ask}
      state={props.card.state}
      stateTone={props.card.tone === "muted" ? undefined : props.card.tone}
      meta={props.card.meta}
      tone={props.waiting ? "warn" : undefined}
      dim={props.card.dim}
      actionsQuiet={`${props.id}Actions`}
      actions={
        props.card.primary || props.card.open ? (
          <>
            <Show when={props.card.primary}>
              {(primary) => (
                <Button variant="inverse" onClick={() => primary().onSelect()}>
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
