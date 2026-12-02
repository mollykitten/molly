import { For, Match, Show, Switch, type JSX } from "solid-js"
import type { QuietDesignAction, QuietDesignComment, QuietDesignControl, QuietDesignModel } from "./model"

// The stroke icons of the mockup (24 grid). Local copies: this view lives in a plugin and cannot import the app's.
const Svg = (props: { size: number; children: JSX.Element }) => (
  <svg
    aria-hidden="true"
    width={props.size}
    height={props.size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    {props.children}
  </svg>
)

const Layers = (props: { size: number }) => (
  <Svg size={props.size}>
    <path d="M12 3l9 5-9 5-9-5z" />
    <path d="M3 13l9 5 9-5" />
  </Svg>
)

const Play = () => (
  <Svg size={14}>
    <path d="M8 5l11 7-11 7z" />
  </Svg>
)

const Upload = () => (
  <Svg size={14}>
    <path d="M12 15V4M8 8l4-4 4 4" />
    <path d="M5 13v5a2 2 0 002 2h10a2 2 0 002-2v-5" />
  </Svg>
)

const Dot = () => (
  <Svg size={13}>
    <circle cx="12" cy="12" r="9" />
    <circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none" />
  </Svg>
)

const Check = () => (
  <Svg size={13}>
    <circle cx="12" cy="12" r="9" />
    <path d="M8 12l3 3 5-6" />
  </Svg>
)

const Ring = () => (
  <Svg size={13}>
    <circle cx="12" cy="12" r="9" />
  </Svg>
)

const percent = (value: number, min: number, max: number) =>
  max > min ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100)) : 0

function Control(props: { control: QuietDesignControl }) {
  return (
    <Switch>
      <Match when={props.control.type === "swatches" && props.control}>
        {(control) => {
          const swatches = () => control() as Extract<QuietDesignControl, { type: "swatches" }>
          return (
            <div class="q-dz-control">
              <span class="q-dz-label">{swatches().label}</span>
              <div class="q-dz-swatches" role="radiogroup" aria-label={swatches().label}>
                <For each={swatches().options}>
                  {(color) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={color.toLowerCase() === swatches().value.toLowerCase()}
                      aria-label={color}
                      class="q-dz-swatch"
                      style={{ background: color }}
                      onClick={() => swatches().onChange(color)}
                    />
                  )}
                </For>
              </div>
            </div>
          )
        }}
      </Match>
      <Match when={props.control.type === "range" && props.control}>
        {(control) => {
          const range = () => control() as Extract<QuietDesignControl, { type: "range" }>
          const at = () => percent(range().value, range().min, range().max)
          return (
            <div class="q-dz-control">
              <div class="q-dz-row">
                <label class="q-dz-label" for={`q-dz-${range().id}`}>
                  {range().label}
                </label>
                <span class="q-dz-value">
                  {range().value}
                  {range().unit ? ` ${range().unit}` : ""}
                </span>
              </div>
              <div class="q-dz-track">
                <div class="q-dz-fill" style={{ width: `${at()}%` }} />
                <span class="q-dz-thumb" style={{ left: `calc(${at()}% - 7px)` }} />
                <input
                  id={`q-dz-${range().id}`}
                  class="q-dz-range"
                  type="range"
                  min={range().min}
                  max={range().max}
                  step={range().step}
                  value={range().value}
                  onInput={(event) => range().onChange(Number(event.currentTarget.value))}
                />
              </div>
            </div>
          )
        }}
      </Match>
      <Match when={props.control.type === "choice" && props.control}>
        {(control) => {
          const choice = () => control() as Extract<QuietDesignControl, { type: "choice" }>
          return (
            <div class="q-dz-control">
              <span class="q-dz-label">{choice().label}</span>
              <div class="q-dz-choices" role="radiogroup" aria-label={choice().label}>
                <For each={choice().options}>
                  {(option) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={option === choice().value}
                      class="q-dz-choice"
                      onClick={() => choice().onChange(option)}
                    >
                      {option}
                    </button>
                  )}
                </For>
              </div>
            </div>
          )
        }}
      </Match>
      <Match when={props.control.type === "toggle" && props.control}>
        {(control) => {
          const toggle = () => control() as Extract<QuietDesignControl, { type: "toggle" }>
          return (
            <div class="q-dz-control">
              <div class="q-dz-row">
                <label class="q-dz-label" for={`q-dz-${toggle().id}`}>
                  {toggle().label}
                </label>
                <input
                  id={`q-dz-${toggle().id}`}
                  class="q-dz-toggle"
                  type="checkbox"
                  role="switch"
                  checked={toggle().value}
                  onChange={(event) => toggle().onChange(event.currentTarget.checked)}
                />
              </div>
            </div>
          )
        }}
      </Match>
      <Match when={props.control.type === "text" && props.control}>
        {(control) => {
          const text = () => control() as Extract<QuietDesignControl, { type: "text" }>
          return (
            <div class="q-dz-control">
              <label class="q-dz-label" for={`q-dz-${text().id}`}>
                {text().label}
              </label>
              <input
                id={`q-dz-${text().id}`}
                class="q-dz-text"
                type="text"
                value={text().value}
                onChange={(event) => text().onChange(event.currentTarget.value)}
              />
            </div>
          )
        }}
      </Match>
    </Switch>
  )
}

function HeaderButton(props: { action: QuietDesignAction; icon: JSX.Element; kind: string }) {
  return (
    <button
      type="button"
      class="q-dz-hbtn"
      data-kind={props.kind}
      disabled={props.action.disabled}
      title={props.action.title}
      onClick={() => props.action.onSelect?.()}
    >
      {props.icon}
      {props.action.label}
    </button>
  )
}

const STATUS_ICON = { open: Dot, sent: Ring, resolved: Check } as const

function Comment(props: { item: QuietDesignComment; sendLabel: string; deleteLabel: string; first?: boolean }) {
  const Icon = () => {
    const Component = STATUS_ICON[props.item.status]
    return <Component />
  }
  return (
    <div class="q-dz-comment" data-status={props.item.status} data-quiet={props.first ? "designComment1" : undefined}>
      <div class="q-dz-comment-head">
        <span class="q-dz-pin">{props.item.pin}</span>
        <span class="q-muted">{props.item.meta}</span>
        <span class="q-grow" />
        <span class="q-dz-status" data-status={props.item.status}>
          <Icon />
          {props.item.statusLabel}
        </span>
      </div>
      <div class="q-dz-comment-text">{props.item.text}</div>
      <Show when={props.item.status === "open" && (props.item.onSend || props.item.onDelete)}>
        <div class="q-dz-comment-actions">
          <Show when={props.item.onSend}>
            <button type="button" class="q-dz-send" data-quiet={props.first ? "designSend" : undefined} onClick={() => props.item.onSend?.()}>
              {props.sendLabel}
            </button>
          </Show>
          <Show when={props.item.onDelete}>
            <button type="button" class="q-dz-delete" onClick={() => props.item.onDelete?.()}>
              {props.deleteLabel}
            </button>
          </Show>
        </div>
      </Show>
    </div>
  )
}

/**
 * The Design panel of screen 11: a header (board, versions, Play, Share), the stage with the artboards, and a column
 * with the Tweaks and the comment threads. The stage is the host's: the live viewer in the app, drawn boards in the Lab.
 */
export function QuietDesignPanel(props: {
  model: QuietDesignModel
  /** The stage's content. */
  stage: JSX.Element
  /** The stage keeps its 24px padding for drawn boards; the viewer fills it. */
  padded?: boolean
  /** Draws the card (radius, border, margin) for a host that does not: the Lab. The app's side region is the card already. */
  card?: boolean
}) {
  return (
    <section
      class="q-design"
      aria-label={props.model.label}
      data-card={props.card ? "" : undefined}
      data-quiet="designPanel"
    >
      <div class="q-dz-head" data-quiet="designHeader">
        <span class="q-dz-title" data-quiet="designTitle">
          <Layers size={16} />
          {props.model.title}
        </span>
        <span class="q-dz-select" data-quiet="designBoard">
          <span class="q-dz-select-face" aria-hidden="true">
            {props.model.boards.label} ▾
          </span>
          <select
            aria-label={props.model.boards.description}
            value={props.model.boards.value}
            onChange={(event) => props.model.boards.onSelect(event.currentTarget.value)}
          >
            <For each={props.model.boards.options}>
              {(option) => <option value={option.value}>{option.label}</option>}
            </For>
          </select>
        </span>
        <Show when={props.model.version}>
          {(version) => (
            <button type="button" class="q-dz-hbtn" data-kind="version" data-quiet="designVersion">
              {version().label} ▾
            </button>
          )}
        </Show>
        <span class="q-grow" />
        <HeaderButton action={props.model.play} icon={<Play />} kind="play" />
        <HeaderButton action={props.model.share} icon={<Upload />} kind="share" />
      </div>
      <div class="q-dz-body" data-quiet="designBody">
        <div class="q-dz-stage" data-padded={props.padded ? "" : undefined} data-quiet="designStage">
          {props.stage}
        </div>
        <div class="q-dz-side" data-quiet="designSide">
          <section class="q-dz-section" data-quiet="designTweaks">
            <h2 data-quiet="designTweaksTitle">{props.model.tweaks.title}</h2>
            <Show
              when={props.model.tweaks.controls.length > 0}
              fallback={<p class="q-dz-empty">{props.model.tweaks.empty}</p>}
            >
              <For each={props.model.tweaks.controls}>{(control) => <Control control={control} />}</For>
            </Show>
          </section>
          <section class="q-dz-section" data-quiet="designComments">
            <div class="q-dz-section-head">
              <h2 data-quiet="designCommentsTitle">{props.model.comments.title}</h2>
              <span class="q-dz-summary">{props.model.comments.summary}</span>
            </div>
            <Show
              when={props.model.comments.items.length > 0}
              fallback={<p class="q-dz-empty">{props.model.comments.empty}</p>}
            >
              <For each={props.model.comments.items}>
                {(item, index) => (
                  <>
                    <Comment
                      first={index() === 0}
                      item={item}
                      sendLabel={props.model.comments.sendLabel}
                      deleteLabel={props.model.comments.deleteLabel}
                    />
                    <Show when={item.reply}>
                      <div class="q-dz-reply">{item.reply}</div>
                    </Show>
                  </>
                )}
              </For>
            </Show>
          </section>
        </div>
      </div>
    </section>
  )
}
