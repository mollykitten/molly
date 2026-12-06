import { Show, splitProps, type JSX } from "solid-js"
import { Text } from "./layout"

// Containers and states: badge and chip, notice, empty state, card, list, table.

type Quiet = { quiet?: string }

export function Badge(props: { tone?: "ok" | "warn" | "danger" | "accent"; children: JSX.Element; quiet?: string; title?: string }) {
  return (
    <span class="qk-badge" data-tone={props.tone} data-quiet={props.quiet} title={props.title}>
      {props.children}
    </span>
  )
}

/** A filter that is on or off. */
export function Chip(props: { pressed: boolean; onChange: (pressed: boolean) => void; children: JSX.Element; quiet?: string }) {
  return (
    <button type="button" class="qk-chip" aria-pressed={props.pressed} data-quiet={props.quiet} onClick={() => props.onChange(!props.pressed)}>
      {props.children}
    </button>
  )
}

/** A message in the page: information (muted), a warning, or an error. Errors announce themselves (`role="alert"`). */
export function Notice(props: {
  tone?: "info" | "warning" | "danger"
  icon?: JSX.Element
  title?: JSX.Element
  /** In a hairline box instead of bare text. */
  boxed?: boolean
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
      data-boxed={props.boxed ? "" : undefined}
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
          <span>{props.children}</span>
        </Show>
        <Show when={props.actions}>
          <span class="qk-inline" data-gap="3">
            {props.actions}
          </span>
        </Show>
      </span>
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

export function Card(props: {
  tone?: "soft" | "warn"
  width?: "form" | "prose"
  children?: JSX.Element
  quiet?: string
  role?: string
  "aria-label"?: string
}) {
  return (
    <div class="qk-card" data-tone={props.tone} data-width={props.width} data-quiet={props.quiet} role={props.role as JSX.HTMLAttributes<HTMLDivElement>["role"]} aria-label={props["aria-label"]}>
      {props.children}
    </div>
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

