import { Match } from "effect"
import { children, createEffect, createSignal, For, on, onCleanup, Show, splitProps, type JSX } from "solid-js"
import { Dynamic, Portal } from "solid-js/web"
import { ResizeHandle } from "@opencode/ui/resize-handle"
import { BranchIcon, ChevronDownIcon, ChevronRightIcon } from "./icons"
import { Button } from "./controls"
import { Mascot } from "./mascot"
import { backgroundOf, firstFocusable, focusReturn, holdInert, releaseInert } from "./shell-logic"
import "./shell.css"

// The shell: the sidebar's rows, groups and tree, status dots, icon buttons, the sheet a narrow window turns the sidebar into,
// the top bar, the full-screen notice and the board's column and card. Every string a component shows or announces (a label,
// a count, "Show 3 more") comes in as a prop: the kit has no i18n of its own. `quiet` is the `data-quiet` hook of the e2e and
// the fidelity suite.

export { TOPBAR_HEIGHT } from "./shell-logic"

type Quiet = { quiet?: string }

// ---- navigation rows ----

export type NavItemProps = Quiet & {
  /** A link (the default: a row that goes somewhere) or a button (a row that does something, like Settings). */
  as?: "a" | "button"
  /** Where a link goes. Without one the link is a `#` anchor whose click is cancelled: it keeps its role and its tab stop. */
  href?: string
  /** `sub` 32 (a sub-session), `row` 36 (project, recent, settings), `tall` 38 (a session), `new` 44 (the "new session" button). */
  size?: "sub" | "row" | "tall" | "new"
  /** The row of the page on screen: selected look and `aria-current="page"`. */
  active?: boolean
  /** Indented under the row above (a settings page that belongs to the one before it). */
  indent?: boolean
  /** Quieter than a page: the way out of settings. */
  muted?: boolean
  /** Pushed to the foot of the sidebar (`margin-top: auto`). */
  foot?: boolean
  /** Something new since the person last looked: the title takes the heavier weight. The dot is the caller's (`trailing`). */
  unread?: boolean
  /** A row that is a choice, not a page: a selected session. */
  role?: "checkbox"
  "aria-checked"?: boolean
  /** What the row opens and closes (the fold button: the sidebar). */
  "aria-controls"?: string
  leading?: JSX.Element
  /** Marks at the end of the row (a count, the unread dot). Not for controls: those go beside the link. */
  trailing?: JSX.Element
  /**
   * A second line under the title, smaller and muted (a worktree, a plan, a pull request, a project): the title keeps the row's
   * whole width. The row grows to two lines and its dot and end marks stay with the title.
   */
  meta?: JSX.Element
  /**
   * A mark on the leading icon, seen when the sidebar is folded to its strip (the open sidebar says it in `trailing`): `true` is a
   * dot, a number is that count (none at 0).
   */
  badge?: boolean | number
  /** The count's colour: `warn` when something waits on the person, `accent` when it is only work going on. */
  badgeTone?: "warn" | "accent"
  /** The hint beside the row on hover and focus: the row's name, when the folded sidebar shows only its icon. */
  tip?: string
  title?: string
  id?: string
  disabled?: boolean
  class?: string
  onClick?: (event: MouseEvent) => void
  "aria-label"?: string
  "aria-expanded"?: boolean
  children?: JSX.Element
}

/** One row of the sidebar. Hover, focus and the selected look are the same on every row. */
export function NavItem(props: NavItemProps) {
  const [own, rest] = splitProps(props, [
    "as",
    "href",
    "size",
    "active",
    "indent",
    "muted",
    "foot",
    "unread",
    "leading",
    "trailing",
    "meta",
    "badge",
    "badgeTone",
    "tip",
    "quiet",
    "class",
    "children",
    "onClick",
    "disabled",
  ])

  const link = () => (own.as ?? "a") === "a"
  const meta = children(() => own.meta)
  const badge = () => (own.badge === true ? "dot" : typeof own.badge === "number" && own.badge > 0 ? "count" : undefined)

  const row = (
    <Dynamic
      {...rest}
      component={link() ? "a" : "button"}
      class={own.class ? `qk-nav-item ${own.class}` : "qk-nav-item"}
      href={link() ? (own.href ?? "#") : undefined}
      type={link() ? undefined : "button"}
      disabled={link() ? undefined : own.disabled}
      aria-disabled={link() && own.disabled ? true : undefined}
      aria-current={own.active ? "page" : undefined}
      data-size={own.size ?? "row"}
      data-active={own.active ? "" : undefined}
      data-indent={own.indent ? "" : undefined}
      data-muted={own.muted ? "" : undefined}
      data-foot={own.foot ? "" : undefined}
      data-unread={own.unread ? "" : undefined}
      data-meta={meta() ? "" : undefined}
      data-quiet={own.quiet}
      onClick={(event: MouseEvent) => {
        // A `#` anchor only stands for "a row": its click is the action, not a jump to the top of the page.
        if (link() && (own.href === undefined || own.href === "#")) event.preventDefault()
        own.onClick?.(event)
      }}
    >
      <Show when={own.leading}>
        <span class="qk-nav-leading" data-badge={badge()}>
          {own.leading}
          <Show when={badge() === "count"}>
            <span class="qk-nav-count" data-tone={own.badgeTone ?? "warn"} aria-hidden="true">
              {own.badge}
            </span>
          </Show>
        </span>
      </Show>
      <Show when={meta()} fallback={<span class="qk-nav-text">{own.children}</span>}>
        <span class="qk-nav-body">
          <span class="qk-nav-text">{own.children}</span>
          <span class="qk-nav-sub">{meta()}</span>
        </span>
      </Show>
      <Show when={own.trailing}>
        <span class="qk-nav-trailing">{own.trailing}</span>
      </Show>
    </Dynamic>
  )

  // A row that can carry a hint (the folded sidebar's) always sits in the hint's anchor, the hint showing only while `tip` has a
  // value: the row is one element for its whole life, so folding never rebuilds it (and a focused row keeps its focus).
  if (!("tip" in props)) return row
  return <Tip label={own.tip}>{row}</Tip>
}

/** A small mark of a row, at its end or on its second line: "3/6" of a plan, a worktree, a pull request. */
export function NavMeta(
  props: Quiet & {
    /** An icon before the text (a branch). */
    icon?: JSX.Element
    /** Names the mark for assistive technology (it becomes an image); without it the text is read as it is. */
    label?: string
    title?: string
    /** Quieter: a plan the turn left open. */
    dim?: boolean
    /** Truncated: at a fixed width at a row's end, at the room left on a second line (a worktree's name). */
    clip?: boolean
    /** Proportional text instead of the mono face. */
    plain?: boolean
    children?: JSX.Element
  },
) {
  return (
    <span
      class="qk-nav-meta"
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      title={props.title ?? props.label}
      data-dim={props.dim ? "" : undefined}
      data-clip={props.clip ? "" : undefined}
      data-plain={props.plain ? "" : undefined}
      data-quiet={props.quiet}
    >
      <Show when={props.icon}>
        <span class="qk-nav-meta-icon" aria-hidden="true">
          {props.icon}
        </span>
      </Show>
      <span class="qk-nav-meta-text">{props.children}</span>
    </span>
  )
}

/** A small action next to a row (the pull request of a sub-session): its own button, never inside the row's link. */
export function NavAction(props: Quiet & { label: string; onClick: () => void; children: JSX.Element }) {
  return (
    <button type="button" class="qk-nav-action" aria-label={props.label} data-quiet={props.quiet} onClick={() => props.onClick()}>
      {props.children}
    </button>
  )
}

/** The heading of a group of rows ("Projects", "Recent"): the caption size, muted. */
export function NavLabel(props: Quiet & { children: JSX.Element }) {
  return (
    <div class="qk-nav-label" data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

/** A group of rows, 2px apart (the artboards' pitch: the row's height and 2), with an optional heading. */
export function NavGroup(props: Quiet & { label?: JSX.Element; children: JSX.Element }) {
  return (
    <div class="qk-nav-group" data-quiet={props.quiet}>
      <Show when={props.label}>
        <NavLabel>{props.label}</NavLabel>
      </Show>
      {props.children}
    </div>
  )
}

/**
 * The sidebar: a `nav` landmark that stacks groups, with the paddings and gaps of its kind. `app` is the one sidebar of every
 * screen: open (new session, the places, the sessions, Settings at its foot) or `folded` to a strip of the same rows' icons, the
 * width and the labels easing between the two (`still` skips that, for a change made from the keyboard). `settings` is the list
 * of the Settings pages. `width` picks the artboard's width; without it the width is the `--q-nav-w` of the screen.
 */
export function SideNav(
  props: Quiet & {
    label: string
    variant: "app" | "settings"
    width?: "session" | "settings"
    /** `app` only: the strip of icons. */
    folded?: boolean
    /** `app` only: this change of `folded` does not ease (the keyboard's, or the window's first size). */
    still?: boolean
    /**
     * `app` only, with `folded`: the open sidebar laid over the page for a moment, its strip keeping its place. Like a sheet it
     * takes focus, holds the page behind it inert, closes on Escape (`onClose`) and hands focus back to what opened it.
     */
    over?: boolean
    onClose?: () => void
    /** `app` only: the open sidebar's width (px), in place of the artboard's. */
    navWidth?: number
    /**
     * `app` only: the handle on the open sidebar's edge. A drag reports each width (`onResize`) and its end (`onResizeEnd`); the
     * arrow keys step it (Shift: a larger step), Home and End go to `min` and `max`; a double click goes back to the default.
     */
    resize?: {
      label: string
      min: number
      max: number
      onResize: (width: number) => void
      onResizeEnd: () => void
      onReset: () => void
    }
    id?: string
    class?: string
    children: JSX.Element
  },
) {
  // Set by the handle while a drag is under way, or for the frames that draw a step from the keyboard: the width follows the
  // pointer, or jumps, instead of easing after it.
  const [resizing, setResizing] = createSignal<"drag" | "key">()
  let stepFrame = 0

  // Two frames: the first one's style pass still has to see the new width with the easing off.
  const step = () => {
    setResizing("key")
    cancelAnimationFrame(stepFrame)
    stepFrame = requestAnimationFrame(() => {
      stepFrame = requestAnimationFrame(() => setResizing((current) => (current === "key" ? undefined : current)))
    })
  }

  onCleanup(() => cancelAnimationFrame(stepFrame))
  let slot: HTMLDivElement | undefined
  let nav: HTMLElement | undefined
  let opener: Element | null = null

  const lying = () => props.variant === "app" && !!props.folded && !!props.over

  createEffect(
    on(lying, (open, was) => {
      if (!slot || !nav) return

      if (open) {
        const list = nav
        const held = backgroundOf(slot)

        opener = document.activeElement
        held.forEach(holdInert)
        queueMicrotask(() => firstFocusable(list)?.focus())

        // Something inside that used the key first (the search clearing its text, a popover closing) keeps the sidebar open.
        const close = (event: KeyboardEvent) => {
          if (event.key === "Escape" && !event.defaultPrevented && !event.isComposing) props.onClose?.()
        }

        document.addEventListener("keydown", close)
        onCleanup(() => {
          document.removeEventListener("keydown", close)
          held.forEach(releaseInert)
        })

        return
      }

      if (!was) return

      const target = focusReturn(opener, nav, document.activeElement)

      opener = null
      if (target) queueMicrotask(() => target.focus())
    }),
  )

  // Folding hides the rows that are not in the strip: focus on one of them goes to the control that opens the sidebar again,
  // not to the page's body.
  createEffect(
    on(
      () => props.variant === "app" && !!props.folded && !props.over,
      (strip) => {
        const active = document.activeElement

        if (!strip || !nav || !(active instanceof HTMLElement) || !nav.contains(active)) return
        queueMicrotask(() => {
          if (active.offsetParent !== null) return
          nav?.querySelector<HTMLElement>(`[aria-controls="${props.id}"]`)?.focus()
        })
      },
      { defer: true },
    ),
  )

  const element = () => (
    <nav
      ref={nav}
      class={props.class ? `qk-sidenav ${props.class}` : "qk-sidenav"}
      id={props.id}
      aria-label={props.label}
      data-variant={props.variant}
      data-width={props.width}
      data-folded={props.folded && !props.over ? "" : undefined}
      data-still={props.still ? "" : undefined}
      data-quiet={props.quiet}
    >
      {props.children}
    </nav>
  )

  // The app sidebar sits in a slot that keeps its width in the row: the slot eases between open and strip, and the sidebar laid
  // over the page leaves it at the strip's width, so the page does not move.
  return (
    <Show when={props.variant === "app"} fallback={element()}>
      <div
        ref={slot}
        class="qk-nav-slot"
        data-folded={props.folded ? "" : undefined}
        data-over={lying() ? "" : undefined}
        data-still={props.still ? "" : undefined}
        data-resizing={resizing() ? "" : undefined}
        style={props.navWidth === undefined ? undefined : { "--qk-nav-width-session": `${props.navWidth}px` }}
      >
        {element()}
        {/* Only the open sidebar: the strip keeps its width, and the sidebar laid over the page is there for a moment. */}
        <Show when={!props.folded && props.resize}>
          {(resize) => (
            <NavResize
              {...resize()}
              width={props.navWidth ?? resize().min}
              onStep={step}
              onDraggingChange={(dragging) => {
                setResizing(dragging ? "drag" : undefined)
                if (!dragging) resize().onResizeEnd()
              }}
            />
          )}
        </Show>
      </div>
    </Show>
  )
}

/** How far an arrow key moves the sidebar's edge (px), and with Shift. */
const NAV_STEP = 8

const NAV_STEP_LARGE = 32

/** The open sidebar's edge: dragged, or focused and moved with the arrow keys, as a vertical separator with a value. */
function NavResize(props: {
  label: string
  width: number
  min: number
  max: number
  onResize: (width: number) => void
  onResizeEnd: () => void
  onReset: () => void
  /** Before a step from the keyboard: the sidebar takes it at once. */
  onStep: () => void
  onDraggingChange: (dragging: boolean) => void
}) {
  const clamp = (width: number) => Math.min(props.max, Math.max(props.min, width))

  const onKeyDown = (event: KeyboardEvent & { currentTarget: HTMLDivElement }) => {
    const step = event.shiftKey ? NAV_STEP_LARGE : NAV_STEP
    // The sidebar is at the inline start: in a right-to-left layout its edge grows to the left.
    const grow = getComputedStyle(event.currentTarget).direction === "rtl" ? "ArrowLeft" : "ArrowRight"
    const shrink = grow === "ArrowRight" ? "ArrowLeft" : "ArrowRight"
    const next =
      event.key === grow
        ? clamp(props.width + step)
        : event.key === shrink
          ? clamp(props.width - step)
          : event.key === "Home"
            ? props.min
            : event.key === "End"
              ? props.max
              : undefined

    if (next === undefined) return
    event.preventDefault()
    if (next === props.width) return
    props.onStep()
    props.onResize(next)
    props.onResizeEnd()
  }

  return (
    <ResizeHandle
      class="qk-nav-resize"
      direction="horizontal"
      edge="end"
      size={props.width}
      min={props.min}
      max={props.max}
      onResize={props.onResize}
      onDraggingChange={props.onDraggingChange}
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={props.label}
      aria-valuenow={props.width}
      aria-valuemin={props.min}
      aria-valuemax={props.max}
      onKeyDown={onKeyDown}
      onDblClick={() => props.onReset()}
    />
  )
}

/**
 * The part of the `app` sidebar that differs between its two states, stacked in one place: `open` (the list of sessions) shows
 * in the open sidebar, `folded` (the sessions that need the person, as dots) in the strip. Each fades as the other comes in, and
 * the rows above stay where they are.
 */
export function NavFold(props: Quiet & { open: JSX.Element; /** What the strip shows in its place; nothing by default. */ folded?: JSX.Element }) {
  return (
    <div class="qk-nav-fold" data-quiet={props.quiet}>
      <div class="qk-nav-fold-open">{props.open}</div>
      <div class="qk-nav-fold-strip">{props.folded}</div>
    </div>
  )
}

/** When the last hint closed: the next one within this time shows at once, so moving along the strip reads its names quickly. */
let lastTip = 0

/** How long the pointer rests on a row before its hint shows, and how soon after another hint the next one shows at once (ms). */
const TIP_DELAY = 400

const TIP_WARM = 300

/** The gap between a row and its hint (px). */
const TIP_GAP = 8

/**
 * A hint beside what it wraps (to its right), on hover and on keyboard focus: the name of a row the folded sidebar shows only
 * as an icon. It lives in the Quiet root as a fixed layer, so the strip's clipping does not cut it off. Decoration for the
 * eye only: the row keeps its own name.
 */
export function Tip(props: { label?: string; children: JSX.Element }) {
  let box: HTMLSpanElement | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  const [at, setAt] = createSignal<{ left: number; top: number; instant: boolean }>()

  const target = () => box?.firstElementChild as HTMLElement | null | undefined

  const show = () => {
    if (!props.label) return
    const rect = target()?.getBoundingClientRect()

    if (!rect) return
    const instant = Date.now() - lastTip < TIP_WARM

    setAt({ left: rect.right + TIP_GAP, top: rect.top + rect.height / 2, instant })
  }

  const enter = (event: PointerEvent) => {
    // A finger has no hover: the tap is the row's action, and a hint left behind would stay on screen.
    if (event.pointerType === "touch") return
    clearTimeout(timer)
    if (Date.now() - lastTip < TIP_WARM) return show()
    timer = setTimeout(show, TIP_DELAY)
  }

  const leave = () => {
    clearTimeout(timer)
    if (at()) lastTip = Date.now()
    setAt(undefined)
  }

  onCleanup(() => clearTimeout(timer))

  const host = () => (box?.firstElementChild?.closest(".q-root") as HTMLElement | null) ?? undefined

  return (
    <span
      ref={box}
      class="qk-tip-anchor"
      onPointerEnter={enter}
      onPointerLeave={leave}
      onFocusIn={(event) => (event.target as HTMLElement).matches(":focus-visible") && show()}
      onFocusOut={leave}
      onClick={leave}
    >
      {props.children}
      <Show when={props.label ? at() : undefined}>
        {(place) => (
          <Portal mount={host()}>
            <span
              class="qk-tip"
              role="presentation"
              aria-hidden="true"
              data-instant={place().instant ? "" : undefined}
              style={{ left: `${place().left}px`, top: `${place().top}px` }}
            >
              {props.label}
            </span>
          </Portal>
        )}
      </Show>
    </span>
  )
}

// ---- a session with the sessions it started ----

/** A row nested under a parent: the title link takes the width, the selection is the whole row's, a control may sit after it. */
export function TreeLeaf(
  props: Quiet & {
    active?: boolean
    href?: string
    leading?: JSX.Element
    trailing?: JSX.Element
    /** The second line under the title (a worktree, a plan). */
    meta?: JSX.Element
    /** A button beside the link (the pull request), not inside it. */
    action?: JSX.Element
    onClick?: (event: MouseEvent) => void
    children: JSX.Element
  },
) {
  return (
    <div class="qk-tree-leaf" data-active={props.active ? "" : undefined}>
      <NavItem
        size="sub"
        active={props.active}
        href={props.href}
        leading={props.leading}
        trailing={props.trailing}
        meta={props.meta}
        onClick={props.onClick}
        quiet={props.quiet}
      >
        {props.children}
      </NavItem>
      {props.action}
    </div>
  )
}

/**
 * A parent row with the rows it started nested under it. The head is the parent's own row (a `NavItem`); the controls at its
 * end (a branch mark, the count of what is folded, the chevron) are the tree's, so the head keeps the room for them and its
 * title does not move when the chevron is used. The children hang from a hairline under the parent's dot.
 */
export function TreeItem(
  props: Quiet & {
    head: JSX.Element
    expanded: boolean
    onToggle: () => void
    /** The chevron's name: "Collapse sub-sessions" or "Expand sub-sessions". */
    toggleLabel: string
    /** Names the branch mark; without it there is no mark. */
    branchLabel?: string
    /** What is folded away, shown while the tree is collapsed: its number and what it is. `waiting` tints it (someone asks). */
    count?: { value: number | string; label: string; waiting?: boolean }
    /** Names the list of children. */
    groupLabel: string
    /** "Show 3 more" / "Show less": a long list shows its first rows and this button. */
    more?: { label: string; onClick: () => void }
    children: JSX.Element
  },
) {
  return (
    <div class="qk-tree" data-expanded={props.expanded ? "" : undefined} data-quiet={props.quiet}>
      <div class="qk-tree-head">
        {props.head}
        <div class="qk-tree-controls">
          <Show when={props.branchLabel}>
            {(label) => (
              <span class="qk-tree-branch" role="img" aria-label={label()}>
                <BranchIcon size={14} />
              </span>
            )}
          </Show>
          <Show when={!props.expanded && props.count}>
            {(count) => (
              <span class="qk-tree-count" role="img" aria-label={count().label} data-waiting={count().waiting ? "" : undefined}>
                {count().value}
              </span>
            )}
          </Show>
          <IconButton size={24} label={props.toggleLabel} expanded={props.expanded} onClick={props.onToggle}>
            {props.expanded ? <ChevronDownIcon size={14} /> : <ChevronRightIcon size={14} />}
          </IconButton>
        </div>
      </div>
      <Show when={props.expanded}>
        <div class="qk-tree-list" role="group" aria-label={props.groupLabel}>
          {props.children}
          <Show when={props.more}>
            {(more) => (
              <button type="button" class="qk-tree-more" onClick={() => more().onClick()}>
                {more().label}
              </button>
            )}
          </Show>
        </div>
      </Show>
    </div>
  )
}

// ---- dots, icon buttons ----

export type StatusTone = "active" | "working" | "idle" | "waiting" | "failed" | "ok" | "warn" | "muted" | "accent" | "none"

/**
 * A status dot. `active` and `working` are filled in the accent (`working` breathes, unless the person asked for less motion),
 * `idle` and `waiting` are rings (muted, warning), `failed` is filled red. `ok` and `warn` are the pull request's checks, `muted`
 * its closed state, `accent` its open one; `none` keeps the slot empty so rows line up. With a `label` the dot is an image of that
 * name; without one it is decoration.
 */
export function StatusDot(props: Quiet & { tone: StatusTone; size?: 6 | 7; look?: "fill" | "ring"; pulse?: boolean; label?: string; title?: string }) {
  const look = () => props.look ?? (props.tone === "idle" || props.tone === "waiting" ? "ring" : "fill")
  const pulse = () => props.pulse ?? props.tone === "working"

  return (
    <span
      class="qk-dot"
      data-tone={props.tone}
      data-size={props.size ?? 6}
      data-look={look()}
      data-pulse={pulse() ? "" : undefined}
      data-quiet={props.quiet}
      role={props.label ? "img" : undefined}
      aria-label={props.label}
      aria-hidden={props.label ? undefined : "true"}
      title={props.title}
    />
  )
}

/**
 * A button that is an icon. It has no text, so its name (`label`) is required. `pressed` is a toggle that is on (a filled
 * look), `current` the page on screen (rail), `filled` the rail's base button, `expanded` a disclosure.
 */
export function IconButton(
  props: Quiet & {
    label: string
    /** Side in px: 24 (a chevron), 28, 36 (the top bar), 44 (the rail). */
    size?: 24 | 28 | 36 | 44
    pressed?: boolean
    expanded?: boolean
    current?: boolean
    filled?: boolean
    foot?: boolean
    disabled?: boolean
    title?: string
    id?: string
    class?: string
    onClick?: (event: MouseEvent) => void
    children: JSX.Element
  },
) {
  return (
    <button
      type="button"
      class={props.class ? `qk-icon-button ${props.class}` : "qk-icon-button"}
      id={props.id}
      aria-label={props.label}
      title={props.title}
      aria-pressed={props.pressed}
      aria-expanded={props.expanded}
      aria-current={props.current ? "page" : undefined}
      disabled={props.disabled}
      data-size={props.size ?? 36}
      data-filled={props.filled ? "" : undefined}
      data-current={props.current ? "" : undefined}
      data-foot={props.foot ? "" : undefined}
      data-quiet={props.quiet}
      onClick={(event) => props.onClick?.(event)}
    >
      {props.children}
    </button>
  )
}

// ---- sheet and scrim ----

/** The dark layer behind a sheet: a button that closes it. Lives in the same positioned parent as the sheets. */
export function Scrim(props: Quiet & { label: string; onClick: () => void }) {
  return <button type="button" class="qk-sheet-scrim" aria-label={props.label} data-quiet={props.quiet} onClick={() => props.onClick()} />
}

/**
 * A panel that slides in over the page from one side. Closed it stays in the DOM (hidden, so the slide can run both ways); open
 * it takes focus, holds the page behind it inert, closes on Escape (unless something inside already used the key: a popover
 * closes first) and hands focus back to the control that opened it. `docked` is the wide window's way: no sheet at all, the
 * content sits where the layout puts it (the wrapper takes no box), so a window that grows past the breakpoint does not remount
 * what is inside.
 */
export function Sheet(
  props: Quiet & {
    open: boolean
    onClose: () => void
    side?: "left" | "right"
    docked?: boolean
    class?: string
    children: JSX.Element
  },
) {
  let root: HTMLDivElement | undefined
  let opener: Element | null = null

  createEffect(
    on(
      () => !props.docked && props.open,
      (open, was) => {
        if (!root) return

        if (open) {
          const sheet = root
          const held = backgroundOf(sheet)

          opener = document.activeElement
          held.forEach(holdInert)
          queueMicrotask(() => firstFocusable(sheet)?.focus())

          const close = (event: KeyboardEvent) => {
            if (event.key === "Escape" && !event.defaultPrevented) props.onClose()
          }

          document.addEventListener("keydown", close)
          onCleanup(() => {
            document.removeEventListener("keydown", close)
            held.forEach(releaseInert)
          })

          return
        }

        if (was) {
          const target = focusReturn(opener, root, document.activeElement)

          opener = null

          // The sheet that held focus is about to be hidden: hand it back to the button that opened it.
          if (target) queueMicrotask(() => target.focus())
        }
      },
    ),
  )

  return (
    <div
      ref={root}
      class={props.class ? `qk-sheet ${props.class}` : "qk-sheet"}
      data-side={props.side ?? "left"}
      data-docked={props.docked ? "" : undefined}
      data-open={props.open ? "" : undefined}
      data-quiet={props.quiet}
    >
      {props.children}
    </div>
  )
}

// ---- top bar ----

/**
 * The window's top bar. `compact` is the 40px bar (the home screen's), otherwise 48. `draggable` lets the bar's empty room move
 * the window; its buttons, links and groups stay clickable. `roomy` widens the gap (16 instead of 12), `mono` sets the bar in the
 * mono face at the caption size, `wrap` lets a long bar break onto a second line. Parts carrying `data-narrow-hide` drop out
 * below 768px.
 */
export function TopBar(
  props: Quiet & {
    variant: "label" | "title" | "board" | "page" | "session" | "settings"
    compact?: boolean
    roomy?: boolean
    mono?: boolean
    wrap?: boolean
    draggable?: boolean
    children: JSX.Element
  },
) {
  return (
    <header
      class="qk-topbar"
      data-kind={props.variant}
      data-compact={props.compact ? "" : undefined}
      data-roomy={props.roomy ? "" : undefined}
      data-mono={props.mono ? "" : undefined}
      data-wrap={props.wrap ? "" : undefined}
      data-draggable={props.draggable ? "" : undefined}
      data-tauri-drag-region={props.draggable ? "" : undefined}
      data-quiet={props.quiet}
    >
      {props.children}
    </header>
  )
}

/** The room macOS keeps at the bar's start for its traffic lights; `emulate` draws three dots in it (fixtures only). */
export function TopBarWindow(props: { emulate?: boolean }) {
  return (
    <div class="qk-topbar-window" aria-hidden="true" data-emulated={props.emulate ? "" : undefined}>
      <Show when={props.emulate}>
        <span />
        <span />
        <span />
      </Show>
    </div>
  )
}

/** The bar's title: centred in the room the other parts leave, one line with an ellipsis. */
export function TopBarTitle(props: Quiet & { children: JSX.Element }) {
  return (
    <div class="qk-topbar-title" data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

/** Muted text in a title (the "· Settings" after it, a branch). */
export function TopBarMuted(props: Quiet & { title?: string; children: JSX.Element }) {
  return (
    <span class="qk-topbar-muted" title={props.title} data-quiet={props.quiet}>
      {props.children}
    </span>
  )
}

/** A short note at the bar's end ("Last review 11:58"). Hidden in a narrow window. */
export function TopBarNote(props: Quiet & { children: JSX.Element }) {
  return (
    <span class="qk-topbar-note" data-narrow-hide data-quiet={props.quiet}>
      {props.children}
    </span>
  )
}

/** The marks of a session (sandbox, checks). Hidden in a narrow window. */
export function TopBarStatus(props: Quiet & { children: JSX.Element }) {
  return (
    <div class="qk-topbar-status" data-narrow-hide data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

/** Empty room that pushes what follows to the far side; two of them centre what sits between. */
export function TopBarSpacer() {
  return <span class="qk-topbar-spacer" aria-hidden="true" />
}

/**
 * The room of the bar's end button (an IconButton of 36) on a screen that has none, so what sits before it keeps the x it has
 * on the screens that do: the Chat/Kanban switch stands in one place on a session and on the board.
 */
export function TopBarHold() {
  return <span class="qk-topbar-hold" aria-hidden="true" />
}

/** The end of a bar that has nothing there: as wide as the window's start, so the title stays centred. */
export function TopBarEnd() {
  return <span class="qk-topbar-end" aria-hidden="true" />
}

// ---- the full-screen notice ----

export type HeroAction = {
  label: string
  /** `primary` is the one thing to do next; there is at most one. */
  kind?: "primary" | "secondary" | "text"
  disabled?: boolean
  onSelect: () => void
}

/**
 * A state that is not a screen of its own: something went wrong, or nothing is set up yet. The cat (still: she never reacts to
 * the news), one plain sentence for what happened, pill buttons for the next step, a mono footnote, and a report the person can
 * open before they copy it. It fills whatever it is placed in. `large` is the front door (the big cat), the default a problem.
 */
export function HeroNotice(
  props: Quiet & {
    title: string
    body: string
    actions: readonly HeroAction[]
    /** Hides the cat, for places that are already short. */
    plain?: boolean
    large?: boolean
    /** Something went wrong (announced) or just needs doing (not). */
    tone?: "problem" | "info"
    /** A form or any content between the sentence and the actions. */
    children?: JSX.Element
    footnote?: string
    details?: { label: string; text: string; note?: string }
    /** What the fidelity suite and the tests call this state. */
    state?: string
  },
) {
  return (
    <section class="qk-hero" data-large={props.large ? "" : undefined} data-quiet={props.quiet ?? "notice"} data-state={props.state}>
      <Show when={!props.plain}>
        <div class="qk-hero-mark" aria-hidden="true">
          <Mascot still />
        </div>
      </Show>
      <div class="qk-hero-text" role={props.tone === "info" ? undefined : "alert"}>
        <h1 data-quiet="noticeTitle">{props.title}</h1>
        <p data-quiet="noticeBody">{props.body}</p>
      </div>
      {props.children}
      <Show when={props.actions.length > 0}>
        <div class="qk-hero-actions" data-quiet="noticeActions">
          <For each={props.actions}>
            {(action) => (
              <Button
                size="lg"
                rounding="pill"
                variant={Match.value(action.kind).pipe(
                  Match.when("primary", () => "inverse" as const),
                  Match.when("text", () => "ghost" as const),
                  Match.orElse(() => "secondary" as const),
                )}
                data-kind={action.kind ?? "secondary"}
                disabled={action.disabled}
                onClick={() => action.onSelect()}
              >
                {action.label}
              </Button>
            )}
          </For>
        </div>
      </Show>
      <Show when={props.footnote}>{(footnote) => <div class="qk-hero-foot">{footnote()}</div>}</Show>
      <Show when={props.details}>
        {(details) => (
          <details class="qk-hero-details">
            <summary>{details().label}</summary>
            <Show when={details().note}>{(note) => <p>{note()}</p>}</Show>
            <pre tabindex="0">{details().text}</pre>
          </details>
        )}
      </Show>
    </section>
  )
}

// ---- the board: one column and one card for the Board and for Automations ----

/** The columns of a board. `grid` fits as many 232px columns as the width holds (the Board); `wrap` lets 210px columns flow (the runs). */
export function KanbanBoard(props: Quiet & { variant?: "grid" | "wrap"; children: JSX.Element }) {
  return (
    <div class="qk-board" data-variant={props.variant ?? "grid"} data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

/** One column. `id` is its `data-column`; `tall` gives it the Board's 520px at least, so empty columns still stand side by side. */
export function KanbanColumn(props: Quiet & { id?: string; tall?: boolean; class?: string; children: JSX.Element }) {
  return (
    <section class={props.class ? `qk-column ${props.class}` : "qk-column"} data-column={props.id} data-tall={props.tall ? "" : undefined} data-quiet={props.quiet}>
      {props.children}
    </section>
  )
}

/** A column's name and its count, over a hairline. `level` is the heading level (the Board's is 2, a card section's 3). */
export function ColumnHeader(
  props: Quiet & { title: JSX.Element; count: JSX.Element; emphasis?: "strong" | "muted"; level?: 2 | 3 | 4; compact?: boolean; countClass?: string },
) {
  return (
    <div class="qk-column-head" data-compact={props.compact ? "" : undefined} data-quiet={props.quiet}>
      <Dynamic component={`h${props.level ?? 2}`} class="qk-column-title" data-emphasis={props.emphasis}>
        {props.title}
      </Dynamic>
      <span class={props.countClass ? `qk-column-count ${props.countClass}` : "qk-column-count"}>{props.count}</span>
    </div>
  )
}

/** Text with an icon and a tone: the state of a card or a row ("Running", "Failed"). */
export function StatusText(
  props: Quiet & { tone?: "busy" | "accent" | "warn" | "del" | "ok"; size?: "small"; icon?: JSX.Element; children: JSX.Element },
) {
  return (
    <span class="qk-status-text" data-tone={props.tone} data-size={props.size} data-quiet={props.quiet}>
      <Show when={props.icon}>
        <span class="qk-status-icon" aria-hidden="true">
          {props.icon}
        </span>
      </Show>
      {props.children}
    </span>
  )
}

/**
 * A card on a board: its title (a link when `onOpen` is given) with an optional glyph, where it is (mono), what it asks, its
 * state and meta on one line, and its actions. `tone="warn"` is a card waiting for the person, `dim` one that is done. It is an
 * `article`. The actions are the caller's buttons: the Board's primary is the inverse one, the runs' the accent one.
 */
export function KanbanCard(
  props: Quiet & {
    title: JSX.Element
    onOpen?: () => void
    /** Before the title (the runs' calendar). */
    glyph?: JSX.Element
    where?: JSX.Element
    ask?: JSX.Element
    state?: JSX.Element
    stateTone?: "busy" | "accent" | "warn" | "del"
    stateIcon?: JSX.Element
    meta?: JSX.Element
    actions?: JSX.Element
    actionsQuiet?: string
    tone?: "warn"
    dim?: boolean
    /** The title's heading level (the Board's 3, the runs' 4). */
    level?: 3 | 4
    class?: string
  },
) {
  return (
    <article class={props.class ? `qk-kcard ${props.class}` : "qk-kcard"} data-tone={props.tone} data-dim={props.dim ? "" : undefined} data-quiet={props.quiet}>
      <div class="qk-kcard-title">
        <Show when={props.glyph}>
          <span class="qk-kcard-glyph" aria-hidden="true">
            {props.glyph}
          </span>
        </Show>
        <Dynamic component={`h${props.level ?? 3}`}>
          <Show when={props.onOpen} fallback={props.title}>
            {(open) => (
              <a
                href="#"
                class="qk-kcard-link"
                onClick={(event) => {
                  event.preventDefault()
                  open()()
                }}
              >
                {props.title}
              </a>
            )}
          </Show>
        </Dynamic>
      </div>
      <Show when={props.where}>
        <div class="qk-kcard-where">{props.where}</div>
      </Show>
      <Show when={props.ask}>
        <p class="qk-kcard-ask">{props.ask}</p>
      </Show>
      <Show when={props.state || props.meta}>
        <div class="qk-kcard-state">
          <StatusText tone={props.stateTone} icon={props.stateIcon}>
            {props.state}
          </StatusText>
          <Show when={props.meta}>
            <span class="qk-kcard-meta">{props.meta}</span>
          </Show>
        </div>
      </Show>
      <Show when={props.actions}>
        <div class="qk-kcard-actions" data-quiet={props.actionsQuiet}>
          {props.actions}
        </div>
      </Show>
    </article>
  )
}
