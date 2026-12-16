import { children, createSignal, For, onCleanup, Show, type JSX } from "solid-js"
import { CheckIcon, ChevronRightIcon, CloseIcon, MoreIcon, SearchIcon } from "./icons"
import { LinkButton } from "./layout"
import { Menu } from "./overlay"
import { IconButton, NavItem, StatusDot } from "./shell"
import { runs, stepIn, type Range } from "./sidebar-logic"
import "./sidebar.css"

// The sidebar of a person with many sessions: a search field, sections that fold, a session row with a menu and a selected look,
// the list of what a search found and the bar of what a selection can do. Every string comes in as a prop: the kit has no i18n.

export type { Range } from "./sidebar-logic"

type Quiet = { quiet?: string }

type MenuItems = Parameters<typeof Menu>[0]["items"]

/** The part of the sidebar that scrolls: the sections and groups. The buttons above it and Settings below it stay where they are. */
export function NavScroll(props: Quiet & { children: JSX.Element }) {
  return (
    <div class="qk-nav-scroll" data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

/**
 * The search field at the top of the list, drawn as one more sidebar row: the icon in the rows' icon column, the text on their
 * text edge, no fill until it is hovered, focused or holds a query. `end` is the row's own control at its far end (the list's
 * menu), where a section's or a session's dots are; while there is text the clear button takes that place, so the row never
 * changes its width. A click anywhere on the row but its buttons puts the caret in the field.
 * Escape clears the text first and only then leaves (`onEscape`); Enter is the entry of the first result (`onSubmit`, not while
 * an IME composes); ArrowDown goes into the results (`onArrowDown`).
 */
export function NavSearch(
  props: Quiet & {
    /** The field's accessible name. */
    label: string
    placeholder?: string
    value: string
    onInput: (value: string) => void
    clearLabel: string
    /** The control at the row's end while the field is empty: a kit `IconButton` of size 24, or a `Menu` whose trigger is one. */
    end?: JSX.Element
    onSubmit?: () => void
    onEscape?: () => void
    onArrowDown?: () => void
    ref?: (element: HTMLInputElement) => void
  },
) {
  let input: HTMLInputElement | undefined

  return (
    <div
      class="qk-navsearch"
      role="search"
      data-filled={props.value ? "" : undefined}
      data-quiet={props.quiet}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("button")) return

        input?.focus()
      }}
    >
      <span class="qk-navsearch-icon" aria-hidden="true">
        <SearchIcon size={16} />
      </span>
      <input
        ref={(element) => {
          input = element
          props.ref?.(element)
        }}
        class="qk-navsearch-input"
        type="text"
        role="searchbox"
        aria-label={props.label}
        placeholder={props.placeholder}
        autocomplete="off"
        spellcheck={false}
        enterkeyhint="search"
        value={props.value}
        onInput={(event) => props.onInput(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.isComposing) return

          if (event.key === "Escape") {
            event.preventDefault()

            if (props.value) props.onInput("")
            else props.onEscape?.()
          } else if (event.key === "Enter") {
            event.preventDefault()
            props.onSubmit?.()
          } else if (event.key === "ArrowDown") {
            event.preventDefault()
            props.onArrowDown?.()
          }
        }}
      />
      <Show
        when={props.value}
        fallback={
          <Show when={props.end}>
            <span class="qk-navsearch-end">{props.end}</span>
          </Show>
        }
      >
        <span class="qk-navsearch-end">
          <IconButton
            size={24}
            label={props.clearLabel}
            onClick={() => {
              props.onInput("")
              // the button leaves with the text: the caret goes back to the field instead of to the page
              input?.focus()
            }}
          >
            <CloseIcon size={12} />
          </IconButton>
        </span>
      </Show>
    </div>
  )
}

/**
 * A group of rows under a heading that folds. The heading is one button (chevron, name, count); `menu` adds the three dots of
 * what can be done to the section; `edit` replaces the heading while the name is being typed.
 */
export function NavSection(
  props: Quiet & {
    title: string
    /** How many rows the section holds, shown while it is folded. */
    count?: number
    expanded: boolean
    onToggle: () => void
    /** Names the list of rows. */
    listLabel?: string
    menu?: { label: string; items: MenuItems }
    edit?: JSX.Element
    children: JSX.Element
  },
) {
  const [open, setOpen] = createSignal(false)

  return (
    <section class="qk-nav-section" data-expanded={props.expanded ? "" : undefined}
      data-menu={props.menu && !props.edit ? "" : undefined}
      data-open={open() ? "" : undefined}
      data-quiet={props.quiet}
    >
      <div class="qk-nav-section-head">
        <Show
          when={props.edit}
          fallback={
            <button type="button" class="qk-nav-section-toggle" aria-expanded={props.expanded} onClick={() => props.onToggle()}>
              <span class="qk-nav-section-chevron" aria-hidden="true">
                <ChevronRightIcon size={12} />
              </span>
              <span class="qk-nav-section-text">
                <span class="qk-nav-section-label">{props.title}</span>
                <Show when={props.count !== undefined && !props.expanded}>
                  <span class="qk-nav-section-count">{props.count}</span>
                </Show>
              </span>
            </button>
          }
        >
          {props.edit}
        </Show>
        <Show when={props.edit ? undefined : props.menu}>
          {(menu) => (
            <div class="qk-nav-section-actions">
              <Menu
                label={menu().label}
                anchor="trigger"
                align="end"
                items={menu().items}
                onOpenChange={setOpen}
                trigger={(state) => (
                  <IconButton size={24} label={menu().label} expanded={state.open} onClick={state.toggle}>
                    <MoreIcon size={14} />
                  </IconButton>
                )}
              />
            </div>
          )}
        </Show>
      </div>
      <Show when={props.expanded}>
        <div class="qk-nav-section-body" role="group" aria-label={props.listLabel ?? props.title}>
          {props.children}
        </div>
      </Show>
    </section>
  )
}

/**
 * One session in the sidebar. The row is the shell's `NavItem`; beside it sit the three dots of its menu (shown on hover and on
 * focus, kept while the menu is open). With `select` the row is a checkbox instead: it carries no menu and a click toggles it.
 * `unread` (the dot's name) gives the title the heavier weight and a dot at the end.
 */
export function SessionItem(
  props: Quiet & {
    active?: boolean
    unread?: string
    /** The row stands for something that is gone: the title is muted. */
    muted?: boolean
    leading?: JSX.Element
    trailing?: JSX.Element
    /** The second line under the title: the session's worktree, plan and pull request, an archived session's project. */
    meta?: JSX.Element
    select?: { checked: boolean }
    menu?: { label: string; items: MenuItems }
    title?: string
    onClick?: (event: MouseEvent) => void
    children: JSX.Element
  },
) {
  const [open, setOpen] = createSignal(false)
  const selecting = () => props.select !== undefined
  const marked = () => !selecting() && (props.trailing !== undefined || props.unread !== undefined)
  const meta = children(() => props.meta)

  return (
    <div
      class="qk-session"
      data-active={props.active && !selecting() ? "" : undefined}
      data-checked={props.select?.checked ? "" : undefined}
      data-menu={props.menu && !selecting() ? "" : undefined}
      data-open={open() ? "" : undefined}
      data-meta={meta() ? "" : undefined}
    >
      <NavItem
        size="tall"
        as={selecting() ? "button" : "a"}
        role={selecting() ? "checkbox" : undefined}
        aria-checked={selecting() ? !!props.select?.checked : undefined}
        active={props.active && !selecting()}
        unread={props.unread !== undefined}
        muted={props.muted}
        title={props.title}
        quiet={props.quiet}
        leading={
          selecting() ? (
            <span class="qk-session-check" data-checked={props.select?.checked ? "" : undefined} aria-hidden="true">
              <Show when={props.select?.checked}>
                <CheckIcon size={12} />
              </Show>
            </span>
          ) : (
            props.leading
          )
        }
        trailing={
          marked() ? (
            <>
              {props.trailing}
              <Show when={props.unread}>{(label) => <StatusDot tone="active" size={7} label={label()} />}</Show>
            </>
          ) : undefined
        }
        meta={meta()}
        onClick={props.onClick}
      >
        {props.children}
      </NavItem>
      <Show when={selecting() ? undefined : props.menu}>
        {(menu) => (
          <div class="qk-session-actions">
            <Menu
              label={menu().label}
              anchor="trigger"
              align="end"
              items={menu().items}
              onOpenChange={setOpen}
              trigger={(state) => (
                <IconButton size={24} label={menu().label} expanded={state.open} onClick={state.toggle}>
                  <MoreIcon size={14} />
                </IconButton>
              )}
            />
          </div>
        )}
      </Show>
    </div>
  )
}

/** "Show 12 more" at the foot of a long list: the same quiet button as the sub-sessions'. */
export function NavMore(props: Quiet & { onClick: () => void; children: JSX.Element }) {
  return (
    <button type="button" class="qk-nav-more" data-quiet={props.quiet} onClick={() => props.onClick()}>
      {props.children}
    </button>
  )
}

/** A line of quiet text where the list would be: nothing found, the index is still building. */
export function NavNote(props: Quiet & { tone?: "warn"; children: JSX.Element }) {
  return (
    <p class="qk-nav-note" role="status" data-tone={props.tone} data-quiet={props.quiet}>
      {props.children}
    </p>
  )
}

/** A text with its matches marked. `ranges` are `[start, end)` offsets into `text`. */
export function Highlight(props: { text: string; ranges?: readonly Range[] }) {
  return (
    <For each={runs(props.text, props.ranges)}>{(run) => (run.mark ? <mark class="qk-mark">{run.text}</mark> : <>{run.text}</>)}</For>
  )
}

/** The list a search found. The arrow keys walk its rows; Up from the first row hands the focus back (`onExit`, the field). */
export function NavResults(props: Quiet & { label: string; onExit?: () => void; ref?: (element: HTMLDivElement) => void; children: JSX.Element }) {
  return (
    <div
      ref={(element) => props.ref?.(element)}
      class="qk-results"
      role="group"
      aria-label={props.label}
      data-quiet={props.quiet}
      onKeyDown={(event) => {
        const key = event.key

        if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Home" && key !== "End") return
        if (!(event.target instanceof Element) || !event.target.classList.contains("qk-result")) return

        const rows = Array.from(event.currentTarget.querySelectorAll<HTMLElement>(".qk-result"))
        const next = stepIn(rows.indexOf(event.target as HTMLElement), key, rows.length)

        event.preventDefault()

        if (next < 0) props.onExit?.()
        else rows[next]?.focus()
      }}
    >
      {props.children}
    </div>
  )
}

/**
 * One hit of a search: the session's title, the line the words were found in, and where it lives. `action` is a text action at
 * the end of its last line (an archived hit's "Unarchive"): shown on hover and focus, the next Tab stop after the row. When the
 * action goes away with what it did, the row keeps the focus instead of the page.
 */
export function SearchResult(
  props: Quiet & {
    title: string
    titleRanges?: readonly Range[]
    snippet?: string
    snippetRanges?: readonly Range[]
    /** Under the text: the project, how long ago. */
    meta?: JSX.Element
    /** Quieter: the session is archived. */
    dim?: boolean
    /** `busy` while what it started is on its way: it says so and keeps the focus, and a click asks nothing more. */
    action?: { label: string; busy?: boolean; onClick: () => void }
    onClick: () => void
  },
) {
  let row: HTMLButtonElement | undefined

  return (
    <div class="qk-result-item" data-action={props.action ? "" : undefined}>
      <button
        ref={row}
        type="button"
        class="qk-result"
        data-dim={props.dim ? "" : undefined}
        data-quiet={props.quiet}
        onClick={() => props.onClick()}
      >
        <span class="qk-result-title">
          <Highlight text={props.title} ranges={props.titleRanges} />
        </span>
        <Show when={props.snippet}>
          {(snippet) => (
            <span class="qk-result-snippet">
              <Highlight text={snippet()} ranges={props.snippetRanges} />
            </span>
          )}
        </Show>
        <Show when={props.meta}>
          <span class="qk-result-meta">{props.meta}</span>
        </Show>
      </button>
      <Show when={props.action}>
        {(action) => {
          let slot: HTMLDivElement | undefined

          // Runs before the action leaves the page, while it still holds the focus.
          onCleanup(() => {
            if (slot?.contains(document.activeElement)) row?.focus({ preventScroll: true })
          })

          return (
            <div ref={slot} class="qk-result-actions">
              <LinkButton
                tone="muted"
                aria-busy={action().busy ? true : undefined}
                aria-disabled={action().busy ? true : undefined}
                onClick={() => {
                  if (!action().busy) action().onClick()
                }}
              >
                {action().label}
              </LinkButton>
            </div>
          )
        }}
      </Show>
    </div>
  )
}

/**
 * What a selection can do, at the foot of the sidebar: how many rows are chosen, then the actions (kit buttons) as children.
 * `end` is the way out of select mode ("Done", a ghost button): it closes the bar from its first line, beside the count, so it
 * never wraps under the actions as if it were one more of them.
 */
export function SelectionBar(props: Quiet & { label: string; count: string; end?: JSX.Element; children: JSX.Element }) {
  return (
    <div class="qk-selbar" role="toolbar" aria-label={props.label} data-quiet={props.quiet}>
      <div class="qk-selbar-head">
        <span class="qk-selbar-count" aria-live="polite">
          {props.count}
        </span>
        <Show when={props.end}>{props.end}</Show>
      </div>
      <div class="qk-selbar-actions">{props.children}</div>
    </div>
  )
}
