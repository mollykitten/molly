import { Key } from "@solid-primitives/keyed"
import { createSignal, Show } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import { NavAction, NavMeta, SessionItem, StatusDot, TreeItem, TreeLeaf, type StatusTone } from "@molly/quiet-kit"
import { BranchIcon } from "@molly/quiet-kit/icons"
import type { QuietArchiveRow, QuietNavActions, QuietPlanProgress, QuietSection, QuietSessionRow } from "./model"

// The sidebar's session rows: a session with its dot and marks, and a session with the sub-sessions it started nested under it.

/** A pull request's tone (what its checks and conflicts say) as the dot that draws it. */
function prTone(tone: "ok" | "warn" | "bad" | "muted" | "accent"): StatusTone {
  return tone === "bad" ? "failed" : tone
}

/** "3/6": the steps done of a session's plan, on its row's second line. */
function ProgressMark(props: { progress: QuietPlanProgress | undefined }) {
  const language = useLanguage()

  return (
    <Show when={props.progress}>
      {(progress) => (
        <NavMeta
          quiet="planProgress"
          // A plan the turn left open (it was interrupted) is quiet: it is not something the session is doing now.
          dim={!progress().live}
          title={language.t(progress().live ? "quiet.plan.progress" : "quiet.plan.progress.left", {
            done: progress().done,
            total: progress().total,
          })}
        >
          {progress().done}/{progress().total}
        </NavMeta>
      )}
    </Show>
  )
}

/** The worktree a session runs in, on its sidebar row's second line: its folder name beside a branch mark. */
function PlaceMark(props: { place: string | undefined }) {
  const language = useLanguage()

  return (
    <Show when={props.place}>
      {(place) => (
        <NavMeta quiet="sessionPlace" icon={<BranchIcon size={11} />} clip title={language.t("quiet.session.worktree", { name: place() })}>
          {place()}
        </NavMeta>
      )}
    </Show>
  )
}

/** The dot's name for the states a person acts on; the open session and an idle one need none. */
const STATUS_LABEL = {
  waiting: "quiet.sidebar.status.waiting",
  working: "quiet.sidebar.status.working",
  failed: "quiet.sidebar.status.failed",
  done: "quiet.sidebar.status.done",
} as const

/** One session in the sidebar: its dot and marks, and (when the sidebar knows how to arrange sessions) its menu and select look. */
export function SessionRow(props: { session: QuietSessionRow; actions: QuietNavActions; sections?: readonly QuietSection[] }) {
  const language = useLanguage()
  const side = () => props.actions.sidebar
  const active = () => props.session.mark === "active"
  const marked = () => !!(props.session.host || props.session.place || props.session.progress || props.session.pr)
  const mark = () => props.session.mark

  // A finished session is a green dot; every other state is the tone of the same name.
  const tone = (): StatusTone => {
    const current = mark()

    return current === "done" ? "ok" : current
  }

  const dotLabel = () => {
    const current = mark()

    return current === "waiting" || current === "working" || current === "failed" || current === "done"
      ? language.t(STATUS_LABEL[current])
      : undefined
  }

  const items = () => {
    const row = props.session
    const actions = side()

    if (!actions) return []

    // A session the server does not have can only be let go of: its pin, its section.
    if (row.missing)
      return [
        ...(row.pinned ? [{ label: language.t("quiet.sidebar.row.unpin"), onSelect: () => actions.pin(row.key, false) }] : []),
        ...(row.section ? [{ label: language.t("quiet.sidebar.row.unsection"), onSelect: () => actions.move(row.key, undefined) }] : []),
      ]

    const targets = (props.sections ?? []).filter((section) => section.server === row.server && section.key !== row.section)

    return [
      { label: language.t(row.pinned ? "quiet.sidebar.row.unpin" : "quiet.sidebar.row.pin"), onSelect: () => actions.pin(row.key, !row.pinned) },
      { label: language.t(row.unread ? "quiet.sidebar.row.read" : "quiet.sidebar.row.unread"), onSelect: () => actions.unread(row.key, !row.unread) },
      ...(targets.length > 0 || row.section ? (["divider"] as const) : []),
      ...targets.map((section) => ({
        label: language.t("quiet.sidebar.row.move", { name: section.name }),
        onSelect: () => actions.move(row.key, section.key),
      })),
      ...(row.section ? [{ label: language.t("quiet.sidebar.row.unsection"), onSelect: () => actions.move(row.key, undefined) }] : []),
      "divider" as const,
      { label: language.t("quiet.sidebar.row.archive"), onSelect: () => actions.archive(row.key) },
    ]
  }

  return (
    <SessionItem
      active={active()}
      muted={props.session.missing}
      quiet={props.session.missing ? "missingSession" : active() ? "activeSession" : "sessionRow"}
      unread={props.session.unread ? language.t("quiet.sidebar.unread") : undefined}
      leading={<StatusDot tone={tone()} label={dotLabel()} />}
      select={side() && !props.session.missing && props.session.selected !== undefined ? { checked: props.session.selected } : undefined}
      menu={side() ? { label: language.t("quiet.sidebar.row.menu"), items: items() } : undefined}
      meta={
        marked() ? (
          <>
            <Show when={props.session.host}>
              {(host) => (
                <NavMeta quiet="sessionHost" clip plain>
                  {host()}
                </NavMeta>
              )}
            </Show>
            <PlaceMark place={props.session.place} />
            <ProgressMark progress={props.session.progress} />
            <Show when={props.session.pr}>
              {(pr) => (
                <NavMeta quiet="sessionPr" label={pr().label}>
                  <StatusDot tone={prTone(pr().tone)} size={7} />{pr().mark ?? `#${pr().number}`}
                </NavMeta>
              )}
            </Show>
          </>
        ) : undefined
      }
      onClick={() => {
        if (props.session.missing) return

        if (props.session.selected !== undefined) side()?.select.toggle(props.session.key)
        else props.actions.openSession(props.session.key)
      }}
    >
      {props.session.title}
    </SessionItem>
  )
}

/** An archived session in the Archive section: muted, its project under its title, and a menu that only brings it back. */
export function ArchivedRow(props: { row: QuietArchiveRow; actions: QuietNavActions }) {
  const language = useLanguage()

  return (
    <SessionItem
      muted
      quiet="archivedSession"
      leading={<StatusDot tone="none" />}
      meta={
        <NavMeta quiet="archivedProject" clip plain>
          {props.row.project}
        </NavMeta>
      }
      menu={
        props.actions.sidebar
          ? {
              label: language.t("quiet.sidebar.row.menu"),
              items: [
                {
                  label: language.t("quiet.sidebar.row.unarchive"),
                  disabled: props.row.busy,
                  onSelect: () => props.actions.sidebar?.unarchive(props.row.key),
                },
              ],
            }
          : undefined
      }
      onClick={() => props.actions.openSession(props.row.key)}
    >
      {props.row.title}
    </SessionItem>
  )
}

/** How many sub-sessions a parent shows before the rest go behind "Show N more". */
const SUB_VISIBLE = 8

/** A session with the sub-sessions it started nested under it, which its chevron folds. */
export function SessionBranch(props: {
  session: QuietSessionRow
  rows: NonNullable<QuietSessionRow["children"]>
  actions: QuietNavActions
  sections?: readonly QuietSection[]
}) {
  const language = useLanguage()
  const folded = () => !!props.session.collapsed
  // The parent's own dot is one slot and shows the open session first, so a folded row also tints its count.
  const asking = () => props.rows.some((row) => row.status === "waiting")
  // A long list shows its first rows; one that is open or waits for the user always shows, so nothing that needs them hides.
  const [expanded, setExpanded] = createSignal(false)

  const shown = () =>
    expanded() || props.rows.length <= SUB_VISIBLE
      ? props.rows
      : props.rows.filter((row, index) => index < SUB_VISIBLE || row.active || row.status === "waiting")

  const hidden = () => props.rows.length - shown().length

  const more = () =>
    hidden() > 0 || (expanded() && props.rows.length > SUB_VISIBLE)
      ? {
          label: expanded() ? language.t("quiet.subsessions.less") : language.t("quiet.subsessions.more", { count: hidden() }),
          onClick: () => setExpanded(!expanded()),
        }
      : undefined

  return (
    <TreeItem
      expanded={!folded()}
      onToggle={() => props.actions.toggleChildren?.(props.session.key)}
      toggleLabel={language.t(folded() ? "quiet.subsessions.expand" : "quiet.subsessions.collapse")}
      branchLabel={language.t("quiet.subsessions.branch")}
      count={{
        value: props.rows.length,
        label: language.plural("quiet.subsessions.count", props.rows.length),
        waiting: asking(),
      }}
      groupLabel={language.t("quiet.subsessions.list", { title: props.session.title })}
      more={more()}
      head={<SessionRow session={props.session} actions={props.actions} sections={props.sections} />}
    >
      <Key each={shown()} by={(row) => row.key}>
        {(row) => (
          <TreeLeaf
            active={row().active}
            leading={<StatusDot tone={row().status} label={language.t(`quiet.subsessions.status.${row().status}`)} />}
            meta={
              row().place || row().progress ? (
                <>
                  <PlaceMark place={row().place} />
                  <ProgressMark progress={row().progress} />
                </>
              ) : undefined
            }
            action={
              <Show when={row().pr}>
                {(pr) => (
                  <NavAction label={pr().label ?? language.t("quiet.subsessions.pr", { number: pr().number })} onClick={() => props.actions.openExternal?.(pr().url)}>
                    <Show when={pr().tone}>{(tone) => <StatusDot tone={prTone(tone())} size={7} />}</Show>{pr().mark ?? `#${pr().number}`}
                  </NavAction>
                )}
              </Show>
            }
            onClick={() => props.actions.openSession(row().key)}
          >
            {row().title}
          </TreeLeaf>
        )}
      </Key>
    </TreeItem>
  )
}

