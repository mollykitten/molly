import { Show, splitProps, type JSX } from "solid-js"
import { Text } from "./layout"
import "./diff.css"

// The pieces of the Changes tab (what the agent changed, file by file) that no other screen has: the tab's frame with its bar, the
// list of files beside the stack of file cards, a card whose header sticks while its diff scrolls under it, and the strips that ask
// before a revert. Buttons, toggles and links in it are the kit's. The diff itself is drawn by a viewer the screen mounts in `ChangeBody`.

type Quiet = { quiet?: string }

// ---- icons ----

type IconProps = { size?: number; width?: number }

const svg = (props: IconProps, children: JSX.Element) => (
  <svg
    aria-hidden="true"
    width={props.size ?? 16}
    height={props.size ?? 16}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width={props.width ?? 1.8}
    stroke-linecap="round"
    stroke-linejoin="round"
  >
    {children}
  </svg>
)

/** One column of lines: the diff drawn as a single list. */
export const UnifiedIcon = (props: IconProps) =>
  svg(
    props,
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M4 12h16" />
    </>,
  )

/** Two columns side by side: the diff drawn as before and after. */
export const SplitIcon = (props: IconProps) =>
  svg(
    props,
    <>
      <rect x="4" y="4" width="16" height="16" rx="3" />
      <path d="M12 4v16" />
    </>,
  )

/** An arrow leaving a box: open the file in the editor. */
export const OpenIcon = (props: IconProps) =>
  svg(
    props,
    <>
      <path d="M14 4h6v6" />
      <path d="M20 4l-9 9" />
      <path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4" />
    </>,
  )

/** An arrow that turns back: put a file or a change back as it was. */
export const RevertIcon = (props: IconProps) =>
  svg(
    props,
    <>
      <path d="M9 14L4 9l5-5" />
      <path d="M4 9h10a6 6 0 0 1 0 12h-3" />
    </>,
  )

/** Two rules with a dashed one between them: the lines the diff leaves out. */
export const UnchangedIcon = (props: IconProps) =>
  svg(
    props,
    <>
      <path d="M4 7h16" />
      <path d="M4 17h16" />
      <path d="M8 12h8" stroke-dasharray="2 3" />
    </>,
  )

// ---- the tab ----

/** The tab: a bar over a body, as tall as its host. It is a container, so a narrow panel stacks the list over the cards. */
export function ChangesPane(props: Quiet & { label: string; children?: JSX.Element }) {
  return (
    <section class="qk-changes" aria-label={props.label} data-quiet={props.quiet}>
      {props.children}
    </section>
  )
}

/**
 * The bar of the tab: its title, a summary after it (hidden in a narrow panel) and, at the end, the controls (children): a
 * `Segmented`, an `IconButton`.
 */
export function ChangesBar(props: Quiet & { title: JSX.Element; summary?: JSX.Element; summaryQuiet?: string; children?: JSX.Element }) {
  return (
    <header class="qk-changes-bar" data-quiet={props.quiet}>
      <h2 class="qk-changes-title">{props.title}</h2>
      <Show when={props.summary}>
        <span class="qk-changes-summary" data-quiet={props.summaryQuiet}>
          {props.summary}
        </span>
      </Show>
      <div class="qk-changes-controls">{props.children}</div>
    </header>
  )
}

/**
 * The body of the tab: the list of files (`files`, rows of `FileRow`) and, beside it, the stack the cards (children) scroll in.
 * `stackRef` gives the screen the scrolling element, for the cards' lazy drawing and for jumping to a file.
 */
export function ChangesBody(
  props: Quiet & {
    filesLabel: string
    files: JSX.Element
    filesQuiet?: string
    stackQuiet?: string
    stackRef?: (element: HTMLDivElement) => void
    children?: JSX.Element
  },
) {
  return (
    <div class="qk-changes-body" data-quiet={props.quiet}>
      <nav class="qk-changes-files" aria-label={props.filesLabel} data-quiet={props.filesQuiet}>
        {props.files}
      </nav>
      <div class="qk-changes-stack" ref={props.stackRef} data-quiet={props.stackQuiet}>
        {props.children}
      </div>
    </div>
  )
}

/** What stands in place of the body while there is nothing to list: loading, none, failed (children: an `EmptyState`). */
export function ChangesState(props: Quiet & { children?: JSX.Element }) {
  return (
    <div class="qk-changes-state" data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

// ---- files ----

/** The letter of a file's state (M, A, D, R): green for added, red for deleted, quiet otherwise. */
export function StatusLetter(props: { status: string; letter: string }) {
  return (
    <span class="qk-letter" data-status={props.status} aria-hidden="true">
      {props.letter}
    </span>
  )
}

/** `+12 −3`: what was added in the ok tone, what was removed in the danger tone. `hideZero` leaves out the one that is 0. */
export function DiffCounts(props: Quiet & { additions: number; deletions: number; hideZero?: boolean }) {
  return (
    <span class="qk-diff-counts" data-quiet={props.quiet}>
      <Show when={!props.hideZero || props.additions > 0}>
        <Text size="mono" tone="ok">
          +{props.additions}
        </Text>
      </Show>
      <Show when={!props.hideZero || props.deletions > 0}>
        <Text size="mono" tone="del">
          −{props.deletions}
        </Text>
      </Show>
    </span>
  )
}

/** A row of the list of files: its letter, its name with the folder after it (both cut to one line), its counts. */
export function FileRow(
  props: Omit<JSX.ButtonHTMLAttributes<HTMLButtonElement>, "title" | "children" | "dir"> &
    Quiet & {
      /** The whole path: the row's tooltip and its `data-path`. */
      path: string
      status: string
      letter: string
      name: string
      dir?: string
      additions: number
      deletions: number
      /** The file the reader is at. */
      current?: boolean
    },
) {
  const [own, rest] = splitProps(props, ["path", "status", "letter", "name", "dir", "additions", "deletions", "current", "quiet", "class", "type"])

  return (
    <button
      {...rest}
      type={own.type ?? "button"}
      class={own.class ? `qk-file-row ${own.class}` : "qk-file-row"}
      aria-current={own.current ? "true" : undefined}
      title={own.path}
      data-path={own.path}
      data-quiet={own.quiet}
    >
      <StatusLetter status={own.status} letter={own.letter} />
      <span class="qk-file-name">
        {own.name}
        <Show when={own.dir}>
          <span class="qk-file-dir">{own.dir}</span>
        </Show>
      </span>
      <DiffCounts additions={own.additions} deletions={own.deletions} hideZero />
    </button>
  )
}

// ---- cards ----

/**
 * One file's card. The head (`lead` at its start, `actions` at its end) sticks to the top of the stack while the card's diff scrolls
 * under it; so the card clips nothing itself. A folded card shows its head alone. `path` is its `data-path`.
 */
export function ChangeCard(
  props: Quiet & {
    path: string
    folded?: boolean
    lead: JSX.Element
    actions?: JSX.Element
    headQuiet?: string
    ref?: (element: HTMLElement) => void
    children?: JSX.Element
  },
) {
  return (
    <article class="qk-change" ref={props.ref} data-quiet={props.quiet} data-path={props.path} data-folded={props.folded ? "" : undefined}>
      <header class="qk-change-head" data-quiet={props.headQuiet}>
        {props.lead}
        <Show when={props.actions}>
          <div class="qk-change-actions">{props.actions}</div>
        </Show>
      </header>
      {props.children}
    </article>
  )
}

/** A card's file path: the folder quiet, the name after it, cut to one line. */
export function ChangePath(props: { path: string; name: string; dir?: string }) {
  return (
    <span class="qk-change-path" title={props.path}>
      <Show when={props.dir}>
        <span class="qk-change-dir">{props.dir}/</span>
      </Show>
      <span class="qk-change-name">{props.name}</span>
    </span>
  )
}

/**
 * A question under a card's head ("Put this file back?") or inside a row of changes: the text at the start, the answers
 * (`actions`, the kit's buttons) at the end. `strip` makes it a band of the card with a rule under it.
 */
export function ChangeAsk(props: Quiet & { strip?: boolean; role?: "alertdialog"; label?: string; actions: JSX.Element; onKeyDown?: (event: KeyboardEvent) => void; children?: JSX.Element }) {
  return (
    <div class="qk-change-ask" data-strip={props.strip ? "" : undefined} role={props.role} aria-label={props.label} data-quiet={props.quiet} onKeyDown={(event) => props.onKeyDown?.(event)}>
      <span>{props.children}</span>
      <div class="qk-change-actions">{props.actions}</div>
    </div>
  )
}

/** The runs of changed lines of one file, one row each (`ChangeBlock`), in a band under the head. */
export function ChangeBlocks(props: Quiet & { label: string; children?: JSX.Element }) {
  return (
    <ul class="qk-change-blocks" aria-label={props.label} data-quiet={props.quiet}>
      {props.children}
    </ul>
  )
}

/** A row of `ChangeBlocks`: what changed (children) with its counts, and at the end the action, or the question about it. */
export function ChangeBlock(props: Omit<JSX.LiHTMLAttributes<HTMLLIElement>, "title"> & { index: number; label?: JSX.Element; counts?: JSX.Element; actions?: JSX.Element }) {
  const [own, rest] = splitProps(props, ["index", "label", "counts", "actions", "class", "children"])

  return (
    <li {...rest} class={own.class ? `qk-change-block ${own.class}` : "qk-change-block"} data-index={own.index}>
      {own.children}
      <Show when={own.label}>
        <span class="qk-change-label">{own.label}</span>
      </Show>
      {own.counts}
      <Show when={own.actions}>
        <div class="qk-change-actions">{own.actions}</div>
      </Show>
    </li>
  )
}

/** Where the card's diff is drawn: it clips, and gives the viewer the Quiet colors. `quiet` names it for scripts. */
export function ChangeBody(props: Quiet & { children?: JSX.Element }) {
  return (
    <div class="qk-change-body" data-quiet={props.quiet}>
      {props.children}
    </div>
  )
}

/** A line in place of the diff: loading, too large to draw, binary, failed (with its retry as children's link). */
export function ChangeNote(props: { role?: "alert" | "status"; children?: JSX.Element }) {
  return (
    <p class="qk-change-note" role={props.role}>
      {props.children}
    </p>
  )
}
