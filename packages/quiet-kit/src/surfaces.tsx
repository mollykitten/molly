import { createUniqueId, onCleanup, onMount, Show, splitProps, type JSX } from "solid-js"
import { Dynamic } from "solid-js/web"
import { Text } from "./layout"
import { rovingStop, rovingTarget } from "./message-logic"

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

/** Where the connection to a server stands. */
export type ConnectionState = "connected" | "connecting" | "signIn" | "disconnected" | "failed" | "incompatible"

const CONNECTION_TONE: Record<ConnectionState, "ok" | "warn" | "danger" | "muted"> = {
  connected: "ok",
  connecting: "muted",
  signIn: "warn",
  disconnected: "muted",
  failed: "danger",
  incompatible: "warn",
}

/** A server's state as a dot and a word, in the same colour everywhere it is listed. */
export function ConnectionBadge(props: { state: ConnectionState; label: JSX.Element; quiet?: string }) {
  return (
    <Badge dot tone={CONNECTION_TONE[props.state]} quiet={props.quiet}>
      {props.label}
    </Badge>
  )
}

type ChipCommon ={ children: JSX.Element; quiet?: string; icon?: JSX.Element; title?: string; disabled?: boolean; "aria-label"?: string }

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

/**
 * Nothing here yet, still loading, or failed: a line that says which, with the way out. `fill` centres it in the whole panel,
 * for a state that stands in place of a screen (a server that must be signed in to), with an `icon` over it if it has one.
 */
export function EmptyState(props: {
  title?: JSX.Element
  tone?: "loading" | "error"
  action?: JSX.Element
  children?: JSX.Element
  quiet?: string
  fill?: boolean
  icon?: JSX.Element
}) {
  return (
    <div class="qk-empty" role={props.tone === "error" ? "alert" : "status"} data-fill={props.fill ? "" : undefined} data-quiet={props.quiet}>
      <Show when={props.icon}>
        <span class="qk-empty-icon" aria-hidden="true">
          {props.icon}
        </span>
      </Show>
      <Show when={props.title}>
        <span class="qk-empty-title">{props.title}</span>
      </Show>
      <Show when={props.children}>
        <div class="qk-empty-body">{props.children}</div>
      </Show>
      {props.action}
    </div>
  )
}

/**
 * Words from another program, shown exactly as they came: the question `ssh` asks, with its key fingerprint. Line breaks are
 * kept, long words wrap, the text can be selected and a long one scrolls.
 */
export function Verbatim(props: { id?: string; children?: JSX.Element; quiet?: string }) {
  return (
    <p class="qk-verbatim" id={props.id} dir="auto" data-quiet={props.quiet}>
      {props.children}
    </p>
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

/** A control inside an item keeps its own click and keys: they do not also select the item. */
const INNER_CONTROL = "button, a[href], input, select, textarea, [role='button'], [contenteditable='true']"

const fromInnerControl = (event: Event) => {
  const target = event.target

  return target instanceof Element && target !== event.currentTarget && !!target.closest(INNER_CONTROL)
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
      /** Makes the whole item a button. A button or a link in `actions` keeps its own click. */
      onSelect?: () => void
      /** One of the rows the keyboard moves between (`createListRoving`): the list, not the item, owns its Tab stop. */
      roving?: boolean
      /** Extra content under the text (details that open). */
      children?: JSX.Element
    },
) {
  const [own, rest] = splitProps(props, ["title", "description", "meta", "actions", "selected", "disabled", "onSelect", "roving", "quiet", "class", "children"])
  // A focusable row stays a list item (a `button` role would break the list), so a reader names it by its title line (title
  // and badges) and reads the description after it.
  const titleId = createUniqueId()
  const descriptionId = createUniqueId()

  return (
    <li
      aria-labelledby={own.onSelect && !rest["aria-label"] ? titleId : undefined}
      aria-describedby={own.onSelect && own.description ? descriptionId : undefined}
      aria-current={own.onSelect && own.selected ? "true" : undefined}
      aria-disabled={own.onSelect && own.disabled ? "true" : undefined}
      {...rest}
      class={own.class ? `qk-list-item ${own.class}` : "qk-list-item"}
      data-interactive={own.onSelect ? "" : undefined}
      data-selected={own.selected ? "" : undefined}
      data-disabled={own.disabled ? "" : undefined}
      data-qk-roving={own.roving && own.onSelect ? "" : undefined}
      data-quiet={own.quiet}
      tabindex={own.onSelect ? (own.roving ? -1 : 0) : undefined}
      onClick={(event) => !own.disabled && !fromInnerControl(event) && own.onSelect?.()}
      onKeyDown={(event) =>
        own.onSelect &&
        !own.disabled &&
        event.target === event.currentTarget &&
        (event.key === "Enter" || event.key === " ") &&
        (event.preventDefault(), own.onSelect())
      }
    >
      <div class="qk-list-item-text">
        <span class="qk-list-item-title" id={titleId}>
          {own.title}
          {own.meta}
        </span>
        <Show when={own.description}>
          <span class="qk-list-item-description" id={descriptionId}>
            {own.description}
          </span>
        </Show>
        {own.children}
      </div>
      <Show when={own.actions}>
        <div class="qk-row-control">{own.actions}</div>
      </Show>
    </li>
  )
}

/**
 * The rows of a page as one stop of the keyboard, the way `createMessageRoving` makes a conversation one: Tab lands on one row
 * (the one focused last, else the first), ArrowUp and ArrowDown or K and J move between rows, Home and End go to the first and
 * the last, and Enter opens the row (`ListItem` with `onSelect`). A row is a `ListItem` with `roving`; the rows may sit in
 * several lists under `root`, and the keys go from one list into the next. A button in a row keeps its own keys. When the
 * focused row leaves (it was answered, dismissed), the focus goes to the row that took its place, or to `fallback` (the page
 * heading, say) when no row is left. It moves only when the focus left with the row: a person who clicked elsewhere keeps it
 * where they put it. Call it from the component that owns the page.
 */
export function createListRoving(
  root: () => HTMLElement | undefined,
  options: {
    /** Takes the focus when the last row leaves with it. It is made focusable from script (`tabindex="-1"`) if it is not. */
    fallback?: () => HTMLElement | undefined
  } = {},
) {
  onMount(() => {
    const element = root()

    if (!element) return
    let current: HTMLElement | undefined
    let index = -1
    // The element in the list that holds the focus (a row, a button in one, a button in a row that is no stop). Empty once the
    // person moved the focus out. `place` is where it sits among the rows: the index of its row, or the number of rows before it.
    let owner: Element | undefined
    let place = -1
    let frame = 0

    const items = () => Array.from(element.querySelectorAll<HTMLElement>("[data-qk-roving]"))

    const placeOf = (node: Element, all: HTMLElement[]) => {
      const row = node.closest<HTMLElement>("[data-qk-roving]")

      if (row) return all.indexOf(row)

      return all.filter((item) => item.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING).length
    }

    const stops = (all: HTMLElement[]) => {
      const stop = rovingStop(current ? all.indexOf(current) : -1, all.length, "first")

      all.forEach((item, at) => {
        const tabIndex = at === stop ? 0 : -1

        if (item.tabIndex !== tabIndex) item.tabIndex = tabIndex
      })
    }

    const settle = () => {
      frame = 0
      const all = items()

      if (current && !current.isConnected) {
        const next = all[Math.min(index, all.length - 1)]

        current = next
        index = next ? all.indexOf(next) : -1
      }

      if (owner?.isConnected) place = placeOf(owner, all)
      // The focus went away with what was removed (a row, or the button of a row that is no stop) and nobody put it anywhere
      // else: the row in that place takes it, else the one before, else the fallback.
      else if (owner) {
        owner = undefined
        if (document.activeElement && document.activeElement !== document.body) return void stops(all)
        const next = all[Math.min(place, all.length - 1)]
        const target = next ?? options.fallback?.()

        if (target && !next && !target.hasAttribute("tabindex")) target.tabIndex = -1
        target?.focus()
      }

      stops(all)
    }

    // Rows come and go with live data: the stop is set again once per frame, not once per update.
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(settle)
    }

    const focus = (event: FocusEvent) => {
      const row = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-qk-roving]") : null

      owner = event.target instanceof Element ? event.target : undefined
      if (owner) place = placeOf(owner, items())
      if (!row || row === current || !element.contains(row)) return
      current = row
      index = items().indexOf(row)
      settle()
    }

    const blur = (event: FocusEvent) => {
      const left = event.target

      // Focus that moves inside the list is taken by `focus` above; focus that moves out of it is the person's choice.
      if (event.relatedTarget instanceof Node) {
        if (!element.contains(event.relatedTarget)) owner = undefined

        return
      }

      // No new target: a click on empty space, or a row that was removed with the focus. Only the first leaves the element
      // on the page, and a removal finishes before the microtask runs.
      queueMicrotask(() => {
        if (owner === left && left instanceof Node && left.isConnected) owner = undefined
      })
    }

    const key = (event: KeyboardEvent) => {
      const row = event.target

      if (!(row instanceof HTMLElement) || !row.hasAttribute("data-qk-roving")) return
      const all = items()
      const next = rovingTarget(event, all.indexOf(row), all.length, { letters: true })

      if (next === undefined) return
      event.preventDefault()
      all[next]!.focus()
      all[next]!.scrollIntoView({ block: "nearest" })
    }

    const observer = typeof MutationObserver === "undefined" ? undefined : new MutationObserver(schedule)

    observer?.observe(element, { childList: true, subtree: true, attributeFilter: ["tabindex"] })
    element.addEventListener("focusin", focus)
    element.addEventListener("focusout", blur)
    element.addEventListener("keydown", key)
    settle()
    onCleanup(() => {
      observer?.disconnect()
      cancelAnimationFrame(frame)
      element.removeEventListener("focusin", focus)
      element.removeEventListener("focusout", blur)
      element.removeEventListener("keydown", key)
    })
  })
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

/**
 * A table cell. `flush`: the cell's value is a small ghost button that opens a choice or an edit (Safety's mode, Models'
 * caps); its padding hangs into the gutter before it, so its text sits on the column's edge under the header.
 */
export function Td(props: { children?: JSX.Element; end?: boolean; flush?: boolean; tone?: "muted" | "strong" | "ok" | "danger" | "warn"; colspan?: number; quiet?: string }) {
  return (
    <td data-end={props.end ? "" : undefined} data-flush={props.flush ? "" : undefined} data-tone={props.tone} colSpan={props.colspan} data-quiet={props.quiet}>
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

