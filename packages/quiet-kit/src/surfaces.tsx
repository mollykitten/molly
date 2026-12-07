import { Show, splitProps, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"
import { Text } from "./layout"

// Containers and states: badge and chip, notice, empty state, card, list, table.

type Quiet = { quiet?: string }

export function Badge(props: {
  tone?: "ok" | "warn" | "danger" | "accent" | "muted"
  /** A small filled circle in the text colour before the label (a state, not a count). */
  dot?: boolean
  children?: JSX.Element
  quiet?: string
  title?: string
}) {
  return (
    <span class="qk-badge" data-tone={props.tone} data-quiet={props.quiet} title={props.title}>
      <Show when={props.dot}>
        <span class="qk-badge-dot" aria-hidden="true" />
      </Show>
      {props.children}
    </span>
  )
}

type ChipCommon = { children: JSX.Element; quiet?: string; icon?: JSX.Element; title?: string; disabled?: boolean; "aria-label"?: string }

/**
 * A pill. With `pressed` and `onChange` it is a filter that is on or off. Without `pressed` it is a trigger: it opens something
 * (`expanded` says whether it is open now, `haspopup` what kind of thing) and runs `onClick`.
 */
export function Chip(
  props: ChipCommon &
    (
      | { pressed: boolean; onChange: (pressed: boolean) => void }
      | { pressed?: undefined; onClick?: (event: MouseEvent) => void; expanded?: boolean; haspopup?: "menu" | "listbox" | "dialog" | boolean; ref?: (element: HTMLButtonElement) => void }
    ),
) {
  return (
    <Show
      when={props.pressed !== undefined}
      fallback={
        <button
          type="button"
          class="qk-chip"
          data-variant="trigger"
          ref={(element) => "ref" in props && props.ref?.(element)}
          aria-expanded={"expanded" in props ? props.expanded : undefined}
          aria-haspopup={"haspopup" in props ? props.haspopup : undefined}
          aria-label={props["aria-label"]}
          title={props.title}
          disabled={props.disabled}
          data-quiet={props.quiet}
          onClick={(event) => "onClick" in props && props.onClick?.(event)}
        >
          <Show when={props.icon}>
            <span class="qk-chip-icon" aria-hidden="true">
              {props.icon}
            </span>
          </Show>
          {props.children}
        </button>
      }
    >
      <button
        type="button"
        class="qk-chip"
        aria-pressed={props.pressed}
        aria-label={props["aria-label"]}
        title={props.title}
        disabled={props.disabled}
        data-quiet={props.quiet}
        onClick={() => "onChange" in props && props.onChange(!props.pressed)}
      >
        <Show when={props.icon}>
          <span class="qk-chip-icon" aria-hidden="true">
            {props.icon}
          </span>
        </Show>
        {props.children}
      </button>
    </Show>
  )
}

/**
 * A message in the page: information (muted), a warning, or an error. Errors announce themselves (`role="alert"`).
 * `variant="line"` is one quiet line (icon, label, text that ends in an ellipsis, the action at the right); `variant="filled"`
 * puts the message on a tinted fill (the error of a form). `preserveWhitespace` keeps the line breaks of a log.
 */
export function Notice(props: {
  tone?: "info" | "warning" | "danger"
  variant?: "line" | "filled"
  icon?: JSX.Element
  title?: JSX.Element
  /** In a hairline box instead of bare text. */
  boxed?: boolean
  preserveWhitespace?: boolean
  /** A `line` that wraps instead of ending in an ellipsis (a reason that must be read whole). */
  wrap?: boolean
  actions?: JSX.Element
  children?: JSX.Element
  quiet?: string
  role?: "status" | "alert" | "group"
  class?: string
}) {
  return (
    <div
      class={props.class ? `qk-notice ${props.class}` : "qk-notice"}
      role={props.role ?? (props.tone === "danger" ? "alert" : "status")}
      data-tone={props.tone ?? "info"}
      data-variant={props.variant}
      data-boxed={props.boxed ? "" : undefined}
      data-preserve={props.preserveWhitespace ? "" : undefined}
      data-wrap={props.wrap ? "" : undefined}
      data-quiet={props.quiet}
    >
      <Show when={props.icon}>
        <span class="qk-notice-icon" aria-hidden="true">
          {props.icon}
        </span>
      </Show>
      <span class="qk-notice-body">
        <Show when={props.title}>
          <span class="qk-notice-title">{props.title}</span>
        </Show>
        <Show when={props.children}>
          <span class="qk-notice-text">{props.children}</span>
        </Show>
        <Show when={props.actions && props.variant !== "line"}>
          <span class="qk-inline" data-gap="3">
            {props.actions}
          </span>
        </Show>
      </span>
      <Show when={props.actions && props.variant === "line"}>
        <span class="qk-notice-action">{props.actions}</span>
      </Show>
    </div>
  )
}

/** Nothing here yet, still loading, or failed: a line that says which, with the way out. */
export function EmptyState(props: {
  title?: JSX.Element
  tone?: "loading" | "error"
  action?: JSX.Element
  children?: JSX.Element
  quiet?: string
}) {
  return (
    <div class="qk-empty" role={props.tone === "error" ? "alert" : "status"} data-quiet={props.quiet}>
      <Show when={props.title}>
        <span class="qk-empty-title">{props.title}</span>
      </Show>
      <Show when={props.children}>
        <span>{props.children}</span>
      </Show>
      {props.action}
    </div>
  )
}

/**
 * A box. Its default is the hairline card of the settings. `edge="ring"` draws the edge as a 1px shadow ring instead of a border (an
 * ask or an answer in the conversation); `tone` is the fill (`ask`, `panel`, `soft`) or, for `warn`, the edge; `radius` and
 * `padding` pick the larger corner and the roomy padding (`none`: the card clips and its content brings its own, as a plan's row); `as` is the element (a card that is an item in a conversation is an
 * `article`); `state="failed"` rings it in the error colour; `aria-busy` says it waits for an answer.
 */
export function Card(props: {
  tone?: "soft" | "warn" | "ask" | "panel"
  edge?: "ring"
  radius?: "xl" | "2xl"
  padding?: "md" | "none"
  state?: "failed"
  as?: "div" | "article" | "section"
  width?: "form" | "prose"
  children?: JSX.Element
  quiet?: string
  role?: JSX.HTMLAttributes<HTMLDivElement>["role"]
  class?: string
  "aria-label"?: string
  "aria-busy"?: boolean
}) {
  return (
    <Dynamic
      component={props.as ?? "div"}
      class={props.class ? `qk-card ${props.class}` : "qk-card"}
      data-tone={props.tone}
      data-edge={props.edge}
      data-radius={props.radius}
      data-padding={props.padding}
      data-state={props.state}
      data-width={props.width}
      data-quiet={props.quiet}
      role={props.role}
      aria-label={props["aria-label"]}
      aria-busy={props["aria-busy"]}
    >
      {props.children}
    </Dynamic>
  )
}

export function List(props: { divided?: boolean; label?: string; children?: JSX.Element; quiet?: string }) {
  return (
    <ul class="qk-list" data-divided={props.divided ? "" : undefined} aria-label={props.label} data-quiet={props.quiet}>
      {props.children}
    </ul>
  )
}

export function ListItem(
  props: Omit<JSX.LiHTMLAttributes<HTMLLIElement>, "title" | "onSelect"> &
    Quiet & {
      title: JSX.Element
      description?: JSX.Element
      /** Badges and small text after the title. */
      meta?: JSX.Element
      /** Buttons at the right. */
      actions?: JSX.Element
      selected?: boolean
      disabled?: boolean
      /** Makes the whole item a button. */
      onSelect?: () => void
      /** Extra content under the text (details that open). */
      children?: JSX.Element
    },
) {
  const [own, rest] = splitProps(props, ["title", "description", "meta", "actions", "selected", "disabled", "onSelect", "quiet", "class", "children"])

  return (
    <li
      {...rest}
      class={own.class ? `qk-list-item ${own.class}` : "qk-list-item"}
      data-interactive={own.onSelect ? "" : undefined}
      data-selected={own.selected ? "" : undefined}
      data-disabled={own.disabled ? "" : undefined}
      data-quiet={own.quiet}
      tabindex={own.onSelect ? 0 : undefined}
      onClick={() => !own.disabled && own.onSelect?.()}
      onKeyDown={(event) => own.onSelect && (event.key === "Enter" || event.key === " ") && (event.preventDefault(), own.onSelect())}
    >
      <div class="qk-list-item-text">
        <span class="qk-list-item-title">
          {own.title}
          {own.meta}
        </span>
        <Show when={own.description}>
          <span class="qk-list-item-description">{own.description}</span>
        </Show>
        {own.children}
      </div>
      <Show when={own.actions}>
        <div class="qk-row-control">{own.actions}</div>
      </Show>
    </li>
  )
}

/** A table that scrolls sideways before it squeezes; `fill` makes it the width of the column. */
export function Table(props: {
  fill?: boolean
  roomy?: boolean
  /** The minimum width, as a column count's worth: it keeps the columns readable and the wrapper scrolls. */
  label?: string
  children?: JSX.Element
  quiet?: string
}) {
  return (
    <div class="qk-table-wrap">
      <table class="qk-table" data-fill={props.fill ? "" : undefined} data-density={props.roomy ? "roomy" : undefined} aria-label={props.label} data-quiet={props.quiet}>
        {props.children}
      </table>
    </div>
  )
}

export function Th(props: { children?: JSX.Element; end?: boolean }) {
  return (
    <th scope="col" data-end={props.end ? "" : undefined}>
      {props.children}
    </th>
  )
}

/** A row of a table. `wrap` is for a row under another row that holds a command, a reason or a form: its text wraps inside the table instead of stretching it. */
export function Tr(props: JSX.HTMLAttributes<HTMLTableRowElement> & { wrap?: boolean; quiet?: string }) {
  const [own, rest] = splitProps(props, ["wrap", "quiet", "children"])

  return (
    <tr {...rest} data-wrap={own.wrap ? "" : undefined} data-quiet={own.quiet}>
      {own.children}
    </tr>
  )
}

export function Td(props: { children?: JSX.Element; end?: boolean; tone?: "muted" | "strong" | "ok" | "danger" | "warn"; colspan?: number; quiet?: string }) {
  return (
    <td data-end={props.end ? "" : undefined} data-tone={props.tone} colSpan={props.colspan} data-quiet={props.quiet}>
      {props.children}
    </td>
  )
}

/** A caption line under a table or a list: the count and the way to more. */
export function Footnote(props: { children?: JSX.Element; quiet?: string }) {
  return (
    <Text size="small" tone="muted" as="div" quiet={props.quiet}>
      {props.children}
    </Text>
  )
}

