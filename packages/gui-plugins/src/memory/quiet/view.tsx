import { For, Index, Show, type JSX } from "solid-js"
import type { Badge, CardModel, Editor, FactModel, Link, MemoryModel, SkillModel } from "./model"

// The stroke icons of the mockup (24 grid). Local copies: this view lives in a plugin and cannot import the app's.
const Svg = (props: { size: number; width: number; children: JSX.Element }) => (
  <svg
    aria-hidden="true"
    width={props.size}
    height={props.size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width={props.width}
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    {props.children}
  </svg>
)

const MemoryMark = () => (
  <Svg size={16} width={1.8}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 3v3M12 18v3M3 12h3M18 12h3" />
  </Svg>
)

const Lock = () => (
  <Svg size={13} width={1.8}>
    <rect x="5" y="11" width="14" height="9" rx="2.5" />
    <path d="M8 11V8a4 4 0 018 0v3" />
  </Svg>
)

/** A text link: a real anchor, as the mockup draws it. */
function LinkView(props: { link: Link }) {
  return (
    <a
      href="#"
      class={props.link.muted ? "qm-muted-link" : undefined}
      onClick={(event) => {
        event.preventDefault()
        props.link.onSelect?.()
      }}
    >
      {props.link.label}
    </a>
  )
}

function Button(props: { link: Link; variant: "primary" | "outline" | "ghost" }) {
  return (
    <button type="button" class={`qm-btn qm-btn--${props.variant}`} onClick={() => props.link.onSelect?.()}>
      {props.link.label}
    </button>
  )
}

/** An inline editor: the text, and the actions under it. Saving is the first action; a muted one is quiet. */
function EditorView(props: { editor: Editor }) {
  return (
    <div class="qm-editor">
      <Show
        when={!props.editor.loading}
        fallback={
          <div class="qm-quiet" role="status">
            {props.editor.loading}
          </div>
        }
      >
        <Show
          when={props.editor.line}
          fallback={
            <textarea
              class="qm-field"
              rows={props.editor.readOnly ? 8 : 6}
              aria-label={props.editor.label}
              readOnly={props.editor.readOnly}
              value={props.editor.value}
              onInput={(event) => props.editor.onInput?.(event.currentTarget.value)}
            />
          }
        >
          <input
            class="qm-field qm-field--line"
            type="text"
            aria-label={props.editor.label}
            value={props.editor.value}
            onInput={(event) => props.editor.onInput?.(event.currentTarget.value)}
          />
        </Show>
      </Show>
      <div class="qm-actions">
        <Index each={props.editor.actions}>
          {(action, index) => (
            <Button
              link={action()}
              variant={action().muted ? "ghost" : index === 0 && !props.editor.readOnly ? "primary" : "outline"}
            />
          )}
        </Index>
      </div>
    </div>
  )
}

function Warning(props: { text?: string }) {
  return (
    <Show when={props.text}>
      <div class="qm-warn" role="status">
        {props.text}
      </div>
    </Show>
  )
}

function Card(props: { card: CardModel; index: number }) {
  const c = () => props.card

  return (
    <article class="qm-card" data-quiet={`card${props.index + 1}`}>
      <div class="qm-card-top">
        <span class="qm-card-title">
          <MemoryMark />
          {c().heading}
        </span>
        <span class="qm-origin">{c().origin}</span>
      </div>
      <Show
        when={c().editor}
        fallback={
          <>
            <div class="qm-card-body">
              <span class="qm-name">{c().name}</span>
              <div class="qm-text">{c().body}</div>
            </div>
            <Show when={c().from}>
              <div class="qm-from">{c().from}</div>
            </Show>
            <Show when={c().flags}>
              <div class="qm-warn">{c().flags}</div>
            </Show>
            <div class="qm-actions" data-quiet={props.index === 0 ? "cardActions" : undefined}>
              <Button link={c().remember} variant="primary" />
              <Button link={c().edit} variant="outline" />
              <Button link={c().forget} variant="ghost" />
            </div>
          </>
        }
      >
        {(editor) => (
          <>
            <span class="qm-name">{c().name}</span>
            <EditorView editor={editor()} />
          </>
        )}
      </Show>
      <Warning text={c().warning} />
    </article>
  )
}

function BadgeView(props: { badge: Badge }) {
  return (
    <span class="qm-badge" data-kind={props.badge.kind}>
      <Show when={props.badge.kind === "pinned" || props.badge.kind === "locked"}>
        <Lock />
      </Show>
      {props.badge.label}
    </span>
  )
}

function Skill(props: { skill: SkillModel; index: number }) {
  const s = () => props.skill

  return (
    <>
      <div class="qm-row" data-quiet={`skillRow${props.index + 1}`}>
        <div class="qm-row-text" data-quiet={props.index === 0 ? "skillText" : undefined}>
          <div class="qm-row-name">
            <span class="qm-name" classList={{ "qm-dim": s().dim }}>
              {s().name}
            </span>
            <Show when={s().badge}>{(badge) => <BadgeView badge={badge()} />}</Show>
          </div>
          <div class="qm-text" classList={{ "qm-dim": s().dim }}>
            {s().description}
          </div>
        </div>
        <Show when={s().usage}>
          <div class="qm-usage" data-quiet={props.index === 0 ? "skillUsage" : undefined}>
            {s().usage}
          </div>
        </Show>
        <div class="qm-links" data-quiet={props.index === 0 ? "skillLinks" : undefined}>
          <Index each={s().actions}>{(link) => <LinkView link={link()} />}</Index>
        </div>
        <Show when={s().panel}>{(panel) => <EditorView editor={panel()} />}</Show>
      </div>
      <Warning text={s().warning} />
    </>
  )
}

function Fact(props: { fact: FactModel }) {
  const f = () => props.fact

  return (
    <>
      <div class="qm-row">
        <div class="qm-row-text">
          <div class="qm-row-name">
            <span class="qm-name">{f().origin}</span>
          </div>
          <div class="qm-text">{f().text}</div>
        </div>
        <Show when={f().from}>
          <div class="qm-usage">{f().from}</div>
        </Show>
        <div class="qm-links">
          <Index each={f().actions}>{(link) => <LinkView link={link()} />}</Index>
        </div>
        <Show when={f().editor}>{(editor) => <EditorView editor={editor()} />}</Show>
      </div>
      <Warning text={f().warning} />
    </>
  )
}

function Summary(props: { summary: MemoryModel["summary"] }) {
  const start = () => (props.summary.accent ? props.summary.text.indexOf(props.summary.accent) : -1)

  return (
    <div class="qm-summary" data-quiet="summary">
      <Show when={start() >= 0 && props.summary.accent} fallback={props.summary.text}>
        {(accent) => (
          <>
            {props.summary.text.slice(0, start())}
            <span class="qm-accent">{accent()}</span>
            {props.summary.text.slice(start() + accent().length)}
          </>
        )}
      </Show>
    </div>
  )
}

/**
 * The page of the Memory screen (mockup 10): the heading, what waits for a decision, the skills or the facts, and the
 * review settings. These are the children of the shell's main column; the history is `QuietMemoryHistory`, the aside.
 */
export function QuietMemory(props: { model: MemoryModel }) {
  const m = () => props.model

  return (
    <div class="qm-page" data-quiet="page">
      <div class="qm-head" data-quiet="heading">
        <div class="qm-titles" data-quiet="title">
          <h1 class="qm-title">{m().heading}</h1>
          <Summary summary={m().summary} />
        </div>
        <div role="group" aria-label={m().tabs.label} class="qm-segment" data-quiet="segment">
          <Index each={m().tabs.options}>
            {(option) => (
              <button type="button" aria-pressed={option().active} onClick={() => option().onSelect?.()}>
                {option().label}
              </button>
            )}
          </Index>
        </div>
      </div>

      <Show
        when={!m().message}
        fallback={
          <div class="qm-quiet" role="status">
            {m().message}
          </div>
        }
      >
        <section class="qm-section" data-quiet="waiting">
          <div class="qm-section-head" data-quiet="waitingHead">
            <h2 class="qm-h2">{m().waiting.title}</h2>
            <span class="qm-count">{m().waiting.count}</span>
          </div>
          <Show
            when={m().waiting.cards.length > 0}
            fallback={<div class="qm-quiet">{m().waiting.empty}</div>}
          >
            <div class="qm-cards">
              <Index each={m().waiting.cards}>{(card, index) => <Card card={card()} index={index} />}</Index>
            </div>
          </Show>
        </section>

        <Show when={m().skills}>
          {(skills) => (
            <section class="qm-section qm-section--tight" data-quiet="skills">
              <div class="qm-section-head qm-section-head--list" data-quiet="skillsHead">
                <h2 class="qm-h2">{skills().title}</h2>
                <div class="qm-filters" data-quiet="filters">
                  <Index each={skills().filters}>
                    {(filter) => (
                      <a
                        href="#"
                        class={filter().active ? "qm-filter qm-filter--on" : "qm-filter"}
                        aria-current={filter().active ? "true" : undefined}
                        onClick={(event) => {
                          event.preventDefault()
                          filter().onSelect?.()
                        }}
                      >
                        {filter().label}
                      </a>
                    )}
                  </Index>
                </div>
              </div>
              <Show when={skills().rows.length > 0} fallback={<div class="qm-quiet qm-quiet--row">{skills().empty}</div>}>
                <Index each={skills().rows}>{(skill, index) => <Skill skill={skill()} index={index} />}</Index>
              </Show>
            </section>
          )}
        </Show>

        <Show when={m().facts}>
          {(facts) => (
            <section class="qm-section qm-section--tight" data-quiet="facts">
              <div class="qm-section-head qm-section-head--list">
                <h2 class="qm-h2">{facts().title}</h2>
              </div>
              <Show when={facts().rows.length > 0} fallback={<div class="qm-quiet qm-quiet--row">{facts().empty}</div>}>
                <Index each={facts().rows}>{(fact) => <Fact fact={fact()} />}</Index>
              </Show>
            </section>
          )}
        </Show>

        <section class="qm-settings" data-quiet="settings">
          <For each={m().settings.items}>
            {(item) => (
              <>
                <span class="qm-label">{item.label}</span>
                <span classList={{ "qm-tn": item.tabular }}>{item.value}</span>
              </>
            )}
          </For>
          <LinkView link={m().settings.change} />
          <Show when={m().settings.editor}>{(editor) => <SettingsEditor editor={editor()} />}</Show>
          <Show when={m().settings.warning}>
            <div class="qm-warn qm-wide" role="status">
              {m().settings.warning}
            </div>
          </Show>
        </section>
      </Show>
    </div>
  )
}

function SettingsEditor(props: { editor: NonNullable<MemoryModel["settings"]["editor"]> }) {
  const e = () => props.editor

  return (
    <div class="qm-editor qm-settings-editor">
      <label class="qm-fieldset">
        <span>{e().model.label}</span>
        <input
          class="qm-field qm-field--line"
          type="text"
          value={e().model.value}
          onInput={(event) => e().model.onInput?.(event.currentTarget.value)}
        />
      </label>
      <label class="qm-fieldset">
        <span>{e().cap.label}</span>
        <input
          class="qm-field qm-field--line"
          type="text"
          inputMode="numeric"
          value={e().cap.value}
          onInput={(event) => e().cap.onInput?.(event.currentTarget.value)}
        />
      </label>
      <label class="qm-check">
        <input type="checkbox" checked={e().auto.value} onChange={(event) => e().auto.onToggle?.(event.currentTarget.checked)} />
        <span>{e().auto.label}</span>
      </label>
      <label class="qm-check">
        <input
          type="checkbox"
          checked={e().enabled.value}
          onChange={(event) => e().enabled.onToggle?.(event.currentTarget.checked)}
        />
        <span>{e().enabled.label}</span>
      </label>
      <div class="qm-actions">
        <Index each={e().actions}>
          {(action, index) => <Button link={action()} variant={action().muted ? "ghost" : index === 0 ? "primary" : "outline"} />}
        </Index>
      </div>
    </div>
  )
}

/** The history aside of the Memory screen: the ledger as a timeline, the rollbacks it offers, and the snapshots. */
export function QuietMemoryHistory(props: { model: MemoryModel }) {
  const h = () => props.model.history

  return (
    <aside class="qm-history" aria-label={h().title} data-quiet="history">
      <section class="qm-section" data-quiet="historySection">
        <div class="qm-history-head" data-quiet="historyHead">
          <h2 class="qm-h2">{h().title}</h2>
          <div class="qm-hint">{h().hint}</div>
        </div>
        <Show when={h().empty}>
          <div class="qm-quiet">{h().empty}</div>
        </Show>
        <Index each={h().rows}>
          {(row, index) => (
            <>
              <div class="qm-event" data-quiet={`historyRow${index + 1}`}>
                <span class="qm-time">{row().time}</span>
                <span class="qm-event-text" classList={{ "qm-dim": row().dim }}>
                  {row().text}
                </span>
                <Show when={row().action}>{(action) => <LinkView link={action()} />}</Show>
              </div>
              <Warning text={row().warning} />
            </>
          )}
        </Index>
        <div class="qm-history-foot" data-quiet="historyFoot">
          <span>{h().footer.text}</span>
          <Show when={h().footer.restore}>{(link) => <LinkView link={link()} />}</Show>
        </div>
        <Show when={h().snapshots}>
          {(snapshots) => (
            <div class="qm-snapshots" role="group" aria-label={snapshots().label}>
              <Index each={snapshots().items}>
                {(item) => (
                  <div class="qm-event">
                    <span class="qm-event-text">{item().label}</span>
                    <LinkView link={item().action} />
                  </div>
                )}
              </Index>
            </div>
          )}
        </Show>
        <Warning text={h().warning} />
      </section>
    </aside>
  )
}
