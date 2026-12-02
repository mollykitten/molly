import { For, Index, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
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
        <div class="qb-heading">
          <h1>{language.t("quiet.board.title")}</h1>
          <div class="qb-summary">
            {language.t("quiet.board.working", { count: props.model.working })} ·{" "}
            <span class="qb-strong">{language.t("quiet.board.waiting", { count: props.model.waiting })}</span> ·{" "}
            {language.t("quiet.board.cost", { cost: props.model.cost })}
          </div>
        </div>
        <div class="qb-tools">
          <nav aria-label={language.t("quiet.board.projects")} class="qb-projects" data-quiet="projects">
            <For each={props.model.projects}>
              {(project) => (
                <a
                  href="#"
                  class="qb-project"
                  aria-current={project.active ? "page" : undefined}
                  onClick={(event) => {
                    event.preventDefault()
                    props.model.onProject(project.key)
                  }}
                >
                  {project.label}
                </a>
              )}
            </For>
          </nav>
          <button type="button" class="qb-new" data-quiet="newTask" onClick={() => props.model.onNewTask()}>
            {language.t("quiet.board.newTask")}
          </button>
        </div>
      </section>

      <div class="qb-columns" data-quiet="columns">
        <Index each={props.model.columns}>{(column, index) => <Column column={column()} index={index} />}</Index>
      </div>
    </>
  )
}

function Column(props: { column: BoardColumn; index: number }) {
  const language = useLanguage()
  const name = () => `quiet-board-add-${props.column.id}`

  return (
    <section class="qb-column" data-column={props.column.id} data-quiet={`col${props.index}`}>
      <div class="qb-column-head" data-quiet={`col${props.index}Head`}>
        <h2 data-emphasis={props.column.emphasis}>{props.column.name}</h2>
        <span class="qb-count">{props.column.count}</span>
      </div>
      <Show when={props.column.quickAdd}>
        {(add) => (
          <div class="qb-add" data-quiet="quickAdd">
            <label class="q-sr" for={name()}>
              {add().label}
            </label>
            <input
              id={name()}
              type="text"
              placeholder={add().placeholder}
              autocomplete="off"
              spellcheck={false}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.isComposing) return
                const text = event.currentTarget.value.trim()

                if (!text) return
                add().onAdd(text)
                event.currentTarget.value = ""
              }}
            />
          </div>
        )}
      </Show>
      {/* By position, so a recount does not rebuild the cards or the quick-add field under the person's hands. */}
      <Index each={props.column.cards}>
        {(card, row) => <Card card={card()} waiting={props.column.id === "waiting"} id={`card${props.index}${row}`} />}
      </Index>
      <Show when={props.column.cards.length === 0 && !props.column.quickAdd}>
        <div class="qb-empty">{language.t("quiet.board.empty")}</div>
      </Show>
    </section>
  )
}

function Card(props: { card: BoardCard; waiting: boolean; id: string }) {
  return (
    <article
      class="qb-card"
      classList={{ "qb-card--wait": props.waiting, "qb-card--dim": props.card.dim }}
      data-quiet={props.id}
    >
      <h3>
        <Show when={props.card.onOpen} fallback={props.card.title}>
          {(open) => (
            <a
              href="#"
              class="qb-title-link"
              onClick={(event) => {
                event.preventDefault()
                open()()
              }}
            >
              {props.card.title}
            </a>
          )}
        </Show>
      </h3>
      <div class="qb-where">{props.card.where}</div>
      <Show when={props.card.ask}>{(ask) => <p class="qb-ask">{ask()}</p>}</Show>
      <div class="qb-state-line">
        <span class="qb-state" data-tone={props.card.tone}>
          {props.card.state}
        </span>
        <span class="qb-meta">{props.card.meta}</span>
      </div>
      <Show when={props.card.primary || props.card.open}>
        <div class="qb-actions" data-quiet={`${props.id}Actions`}>
          <Show when={props.card.primary}>
            {(primary) => (
              <button type="button" class="qb-primary" onClick={() => primary().onSelect()}>
                {primary().label}
              </button>
            )}
          </Show>
          <Show when={props.card.open}>
            {(open) => (
              <button type="button" class="qb-text" onClick={() => open().onSelect()}>
                {open().label}
              </button>
            )}
          </Show>
        </div>
      </Show>
    </article>
  )
}
