import { Key } from "@solid-primitives/keyed"
import "../location/location.css"
import { createMediaQuery } from "@solid-primitives/media"
import { createEffect, createSignal, For, Match, on, Show, Switch, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import {
  BranchIcon,
  CalendarIcon,
  ChatIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleIcon,
  GearIcon,
  InboxIcon,
  InspectorIcon,
  MemoryIcon,
  MenuIcon,
  PlusIcon,
  ShieldIcon,
} from "./icons"
import {
  noNavActions,
  type QuietNav,
  type QuietNavActions,
  type QuietPlanProgress,
  type QuietRailKey,
  type QuietScreen,
  type QuietSessionRow,
  type QuietSettingsPage,
  type QuietTopbarModel,
} from "./model"
import "./tokens.css"
import "./shell.css"
import "./subsessions.css"
import "../git/git.css"

/** The key each rail button is tagged with for the fidelity suite. */
const RAIL_KEYS = { new: "railNew", sessions: undefined, memory: "railMemory", inbox: "railInbox", automations: "railAutomations" } as const

/** The member of a discriminated union that has the given `type`, or nothing, for a `<Match when>`. */
function narrow<T extends { type: string }, K extends T["type"]>(value: T, type: K): Extract<T, { type: K }> | undefined {
  // SAFETY: `value.type === type` is checked, and `type` is the discriminant of the member `Extract` selects.
  return value.type === type ? (value as Extract<T, { type: K }>) : undefined
}

/**
 * The Quiet shell: top bar, navigation, the page and an optional aside, laid out as in the mockups. Presentational:
 * it takes view models and renders them, so it runs the same on real data and on fixtures.
 */
export function QuietShell(props: {
  /** The resolved color scheme. */
  theme: "dark" | "light"
  screen: QuietScreen
  /** Which settings page the screen shows, when it is the settings screen. */
  page?: QuietSettingsPage
  topbar: QuietTopbarModel
  nav: QuietNav
  actions?: QuietNavActions
  /** The live background layer (the `stage.background` plugin slot); fixtures draw none. */
  background?: JSX.Element
  /** The inspector, to the right of the page. */
  aside?: JSX.Element
  /** The page keeps a conversation-sized column (400px, 540px at most) and the aside takes the rest: screen 11. */
  split?: boolean
  /** Draws the three window dots the mockups show where macOS puts its own traffic lights (fixtures only). */
  emulateWindow?: boolean
  /** Lets the empty top bar move the window. */
  draggable?: boolean
  children: JSX.Element
}) {
  const language = useLanguage()

  // Below 768px the wide navigation and the aside are sheets over the page, opened from the top bar, so nothing in the
  // window is wider than the window (the main window is at least 420px wide).
  const compact = createMediaQuery("(max-width: 767px)")
  const [navOpen, setNavOpen] = createSignal(false)
  const [asideOpen, setAsideOpen] = createSignal(false)
  const navSheet = () => compact() && (props.nav.type === "home" || props.nav.type === "groups" || props.nav.type === "settings")
  // The session's inspector has its own toggle in its top bar; the other pages' aside gets one from the shell.
  const asideSheet = () => compact() && !!props.aside && props.screen !== "session" && props.screen !== "focus"
  const closeSheets = () => (setNavOpen(false), setAsideOpen(false))

  let root: HTMLDivElement | undefined

  createEffect(on(compact, (value) => value || closeSheets()))

  // An opened sheet takes focus, so the keyboard starts inside it.
  createEffect(
    on(
      () => [navOpen(), asideOpen()] as const,
      ([nav, aside]) => {
        if (!nav && !aside) return
        queueMicrotask(() =>
          root?.querySelector<HTMLElement>(nav ? "nav.q-nav a, nav.q-nav button" : ".q-aside-slot a, .q-aside-slot button")?.focus(),
        )
      },
      { defer: true },
    ),
  )
  createEffect(on(() => props.screen, closeSheets, { defer: true }))

  // A choice in the navigation closes it, so the page it leads to is the one in sight.
  const actions = (): QuietNavActions => {
    const base = props.actions ?? noNavActions

    return {
      newSession: () => (setNavOpen(false), base.newSession()),
      openSession: (key) => (setNavOpen(false), base.openSession(key)),
      openProject: (key) => (setNavOpen(false), base.openProject(key)),
      rail: (key) => base.rail(key),
      settings: (key) => (setNavOpen(false), base.settings(key)),
      toggleChildren: base.toggleChildren,
      openExternal: base.openExternal,
    }
  }

  return (
    <div
      class="q-root"
      data-th={props.theme}
      data-screen={props.screen}
      data-page={props.page}
      data-component="quiet-shell"
      data-quiet="root"
      data-narrow={compact() ? "" : undefined}
      data-nav-open={navSheet() && navOpen() ? "" : undefined}
      data-aside-open={asideSheet() && asideOpen() ? "" : undefined}
      onKeyDown={(event) => {
        if (event.key !== "Escape" || event.defaultPrevented || !(navOpen() || asideOpen())) return
        closeSheets()
        // The sheet that held focus is about to be hidden: hand it back to the button that opened it.
        queueMicrotask(() => root?.querySelector<HTMLElement>('[data-quiet="navToggle"], [data-quiet="asideToggle"]')?.focus())
      }}
      ref={root}
    >
      {props.background}
      <QuietTopbar
        model={props.topbar}
        screen={props.screen}
        emulateWindow={props.emulateWindow}
        draggable={props.draggable}
        sheets={{
          nav: navSheet() ? { open: navOpen(), toggle: () => (setAsideOpen(false), setNavOpen(!navOpen())) } : undefined,
          aside: asideSheet() ? { open: asideOpen(), toggle: () => (setNavOpen(false), setAsideOpen(!asideOpen())) } : undefined,
        }}
      />
      <div class="q-body">
        <QuietNavigation nav={props.nav} actions={actions()} screen={props.screen} />
        <main
          class="q-main"
          data-quiet="main"
          data-split={props.split ? "" : undefined}
          // Behind an open sheet the page is not there to tab into.
          inert={compact() && (navOpen() || asideOpen()) ? true : undefined}
        >
          {props.children}
        </main>
        <Show when={props.aside}>{(aside) => <div class="q-aside-slot">{aside()}</div>}</Show>
        <Show when={compact() && (navOpen() || asideOpen())}>
          <button type="button" class="q-scrim" aria-label={language.t("quiet.sheet.close")} onClick={closeSheets} />
        </Show>
      </div>
    </div>
  )
}

function WindowSpace(props: { emulate?: boolean }) {
  // macOS draws its traffic lights here (12px, 8px apart); the bar reserves their room as the mockups do.
  return (
    <div class="q-window" aria-hidden="true" data-emulated={props.emulate ? "" : undefined}>
      <Show when={props.emulate}>
        <span />
        <span />
        <span />
      </Show>
    </div>
  )
}

type Sheet = { open: boolean; toggle: () => void }

function QuietTopbar(props: {
  model: QuietTopbarModel
  screen: QuietScreen
  emulateWindow?: boolean
  draggable?: boolean
  /** The buttons that open the navigation and the aside as sheets, in a narrow window. */
  sheets?: { nav?: Sheet; aside?: Sheet }
}) {
  const language = useLanguage()

  return (
    <header
      class="q-topbar"
      data-kind={props.model.type}
      data-quiet="topbar"
      data-tauri-drag-region={props.draggable ? "" : undefined}
    >
      <WindowSpace emulate={props.emulateWindow} />
      <Show when={props.sheets?.nav}>
        {(sheet) => (
          <button
            type="button"
            class="q-icon-button"
            data-quiet="navToggle"
            aria-label={language.t(sheet().open ? "quiet.nav.hide" : "quiet.nav.show")}
            aria-expanded={sheet().open}
            onClick={() => sheet().toggle()}
          >
            <MenuIcon size={18} />
          </button>
        )}
      </Show>
      <Switch>
        <Match when={narrow(props.model, "label")}>
          {(model) => (
            <>
              <span class="q-grow" />
              <span>{model().text}</span>
            </>
          )}
        </Match>
        <Match when={narrow(props.model, "title")}>
          {(model) => (
            <>
              <div class="q-topbar-title" data-quiet="headerTitle">
                {model().text}
                <Show when={model().suffix}>
                  {(suffix) => <span class="q-muted"> · {suffix()}</span>}
                </Show>
              </div>
              <Show when={!model().suffix}>
                <Show when={model().action} fallback={<span aria-hidden="true" class="q-topbar-end" />}>
                  {(action) => (
                    <button type="button" class="q-topbar-action" data-quiet="newAutomation" onClick={() => action().onSelect()}>
                      {action().label}
                    </button>
                  )}
                </Show>
              </Show>
            </>
          )}
        </Match>
        <Match when={narrow(props.model, "board")}>
          {(model) => (
            <>
              <span class="q-grow" />
              <ModeSegment mode={model().mode} onMode={model().onMode} />
              <span class="q-grow" />
            </>
          )}
        </Match>
        <Match when={narrow(props.model, "page")}>
          {(model) => (
            <>
              <div class="q-topbar-title" data-quiet="headerTitle">
                {model().title} <span class="q-muted">· {model().suffix}</span>
              </div>
              <Show when={model().note}>
                <span class="q-topbar-note" data-quiet="headerStatus">
                  {model().note}
                </span>
              </Show>
            </>
          )}
        </Match>
        <Match when={narrow(props.model, "session")}>
          {(m) => {
            return (
              <>
                <div class="q-topbar-title" data-quiet="headerTitle">
                  {m().title} <span class="q-muted">· {m().project}</span>
                  <Show when={m().folders}>
                    {(folders) => (
                      <span class="q-muted" data-quiet="headerFolders" title={folders().names}>
                        {" "}
                        · +{folders().count}
                      </span>
                    )}
                  </Show>
                  <Show when={m().git}>{m().git}</Show>
                  <Show when={!m().git && m().place}>
                    {(place) => (
                      <span class="q-muted q-topbar-place" data-quiet="headerPlace" title={language.t("quiet.session.worktree", { name: place().name })}>
                        · <BranchIcon size={12} /> <span class="q-mono">{place().branch ?? place().name}</span>
                      </span>
                    )}
                  </Show>
                </div>
                <div class="q-topbar-status" data-quiet="headerStatus">
                  <Show
                    when={m().status}
                    fallback={
                      <>
                        <Show when={m().sandbox}>
                          <span class="q-status q-status--sandbox">
                            <ShieldIcon size={14} />
                            {language.t("quiet.status.sandbox")}
                          </span>
                        </Show>
                        <Show when={m().checks !== "none"}>
                          <span class="q-status" classList={{ "q-status--ok": m().checks === "passed" }}>
                            <Show when={m().checks === "passed"} fallback={<CircleIcon size={14} />}>
                              <CircleCheckIcon size={14} />
                            </Show>
                            {m().checks === "passed"
                              ? language.t("quiet.status.checks.passed")
                              : language.t("quiet.status.checks.pending")}
                          </span>
                        </Show>
                      </>
                    }
                  >
                    {m().status}
                  </Show>
                </div>
                <ModeSegment mode={m().mode} onMode={m().onMode} />
                <button
                  type="button"
                  class="q-icon-button"
                  data-quiet="inspectorToggle"
                  aria-label={m().inspector ? language.t("quiet.inspector.close") : language.t("quiet.inspector.open")}
                  aria-pressed={m().inspector ? true : undefined}
                  onClick={() => m().onInspector?.()}
                >
                  <InspectorIcon size={18} />
                </button>
              </>
            )
          }}
        </Match>
      </Switch>
      <Show when={props.sheets?.aside}>
        {(sheet) => (
          <button
            type="button"
            class="q-icon-button q-topbar-aside"
            data-quiet="asideToggle"
            aria-label={language.t(sheet().open ? "quiet.inspector.close" : "quiet.inspector.open")}
            aria-expanded={sheet().open}
            onClick={() => sheet().toggle()}
          >
            <InspectorIcon size={18} />
          </button>
        )}
      </Show>
    </header>
  )
}

function ModeSegment(props: { mode: "chat" | "kanban"; onMode?: (mode: "chat" | "kanban") => void }) {
  const language = useLanguage()

  return (
    <div role="group" aria-label={language.t("quiet.mode.label")} class="q-segment" data-quiet="segment">
      <button type="button" aria-pressed={props.mode === "chat"} onClick={() => props.onMode?.("chat")}>
        {language.t("quiet.mode.chat")}
      </button>
      <button
        type="button"
        aria-pressed={props.mode === "kanban"}
        aria-disabled={props.onMode ? undefined : true}
        title={props.onMode ? undefined : language.t("quiet.mode.kanbanSoon")}
        onClick={() => props.onMode?.("kanban")}
      >
        {language.t("quiet.mode.kanban")}
      </button>
    </div>
  )
}

function QuietNavigation(props: { nav: QuietNav; actions: QuietNavActions; screen: QuietScreen }) {
  const language = useLanguage()

  return (
    <Switch>
      <Match when={narrow(props.nav, "home")}>
        {(home) => {
          return (
            <nav class="q-nav q-nav--home" aria-label={language.t("quiet.nav.label")} data-quiet="sidebar">
              <NewSessionButton onClick={props.actions.newSession} />
              <div class="q-nav-group" data-quiet="projects">
                <div class="q-nav-label">{language.t("quiet.nav.projects")}</div>
                <For each={home().projects}>
                  {(project) => (
                    <a
                      href="#"
                      class="q-nav-row q-nav-row--project"
                      onClick={(event) => {
                        event.preventDefault()
                        props.actions.openProject(project.key)
                      }}
                    >
                      <span>{project.name}</span>
                      <span class="q-nav-count">{project.count}</span>
                    </a>
                  )}
                </For>
              </div>
              <div class="q-nav-group" data-quiet="recent">
                <div class="q-nav-label">{language.t("quiet.nav.recent")}</div>
                <For each={home().recent}>
                  {(session) => (
                    <a
                      href="#"
                      class="q-nav-row q-nav-row--recent"
                      onClick={(event) => {
                        event.preventDefault()
                        props.actions.openSession(session.key)
                      }}
                    >
                      {session.title}
                    </a>
                  )}
                </For>
              </div>
              <SettingsButton onClick={() => props.actions.settings("appearance")} />
            </nav>
          )
        }}
      </Match>
      <Match when={narrow(props.nav, "groups")}>
        {(nav) => (
          <nav class="q-nav q-nav--groups" aria-label={language.t("quiet.nav.label")} data-quiet="sidebar">
            <NewSessionButton onClick={props.actions.newSession} />
            <For each={nav().groups}>
              {(group) => (
                <div class="q-nav-group">
                  <div class="q-nav-label">{group.name}</div>
                  {/* Keyed by session, so a fold or a status change updates a row instead of remounting it (and its focus). */}
                  <Key each={group.sessions} by={(session) => session.key}>
                    {(session) => (
                      <Show
                        when={session().children?.length ? session().children : undefined}
                        fallback={<SessionRow session={session()} actions={props.actions} />}
                      >
                        {(rows) => <SessionBranch session={session()} rows={rows()} actions={props.actions} />}
                      </Show>
                    )}
                  </Key>
                </div>
              )}
            </For>
            <SettingsButton onClick={() => props.actions.settings("appearance")} />
          </nav>
        )}
      </Match>
      <Match when={narrow(props.nav, "none")}>{null}</Match>
      <Match when={narrow(props.nav, "rail")}>
        {(rail) => {
          const button = (key: QuietRailKey, label: string, icon: JSX.Element) => (
            <button
              type="button"
              class="q-rail-button"
              classList={{
                "q-rail-button--on": !rail().full && (rail().active ?? "new") === key,
                "q-rail-button--base": !!rail().full && key === "new",
                "q-rail-button--current": !!rail().full && rail().active === key,
              }}
              aria-label={label}
              aria-current={rail().full && rail().active === key ? "page" : undefined}
              data-quiet={RAIL_KEYS[key]}
              onClick={() => props.actions.rail(key)}
            >
              {icon}
            </button>
          )

          return (
            <nav class="q-nav q-nav--rail" aria-label={language.t("quiet.rail.label")} data-quiet="rail">
              {button("new", language.t("quiet.rail.newSession"), <PlusIcon size={rail().full ? 18 : 17} width={rail().full ? 1.7 : undefined} />)}
              {button("sessions", language.t("quiet.rail.sessions"), <ChatIcon size={18} />)}
              {button("memory", language.t("quiet.rail.memory"), <MemoryIcon size={18} />)}
              <Show when={rail().full}>
                {button("inbox", language.t("quiet.rail.inbox"), <InboxIcon size={18} />)}
                {button("automations", language.t("quiet.rail.automations"), <CalendarIcon size={18} />)}
              </Show>
              <button
                type="button"
                class="q-rail-button q-rail-button--settings"
                aria-label={language.t("quiet.nav.settings")}
                data-quiet="railSettings"
                onClick={() => props.actions.settings("appearance")}
              >
                <GearIcon size={18} />
              </button>
            </nav>
          )
        }}
      </Match>
      <Match when={narrow(props.nav, "settings")}>
        {(nav) => (
          <nav class="q-nav q-nav--settings" aria-label={language.t("quiet.settings.nav")} data-quiet="settingsNav">
            <For each={nav().items}>
              {(item) => (
                <a
                  href="#"
                  class="q-nav-row q-nav-row--setting"
                  classList={{
                    "q-nav-row--active": item.active,
                    "q-nav-row--indent": item.indent,
                    "q-nav-row--back": item.back,
                  }}
                  aria-current={item.active ? "page" : undefined}
                  data-quiet={item.active ? "navActive" : undefined}
                  onClick={(event) => {
                    event.preventDefault()
                    props.actions.settings(item.key)
                  }}
                >
                  {item.label}
                </a>
              )}
            </For>
          </nav>
        )}
      </Match>
    </Switch>
  )
}

/** "3/6": the steps done of a session's plan, at the end of its row. */
function ProgressMark(props: { progress: QuietPlanProgress | undefined }) {
  const language = useLanguage()

  return (
    <Show when={props.progress}>
      {(progress) => (
        <span
          class="q-nav-progress q-muted q-mono"
          data-quiet="planProgress"
          data-live={progress().live ? "true" : "false"}
          title={language.t(progress().live ? "quiet.plan.progress" : "quiet.plan.progress.left", {
            done: progress().done,
            total: progress().total,
          })}
        >
          {progress().done}/{progress().total}
        </span>
      )}
    </Show>
  )
}

/** The worktree a session runs in, in its sidebar row: its folder name beside a branch mark. */
function PlaceMark(props: { place: string | undefined }) {
  const language = useLanguage()

  return (
    <Show when={props.place}>
      {(place) => (
        <span class="q-nav-place q-muted q-mono" data-quiet="sessionPlace" title={language.t("quiet.session.worktree", { name: place() })}>
          <BranchIcon size={11} />
          <span class="q-ellipsis">{place()}</span>
        </span>
      )}
    </Show>
  )
}

function SessionRow(props: { session: QuietSessionRow; actions: QuietNavActions; parent?: boolean }) {
  return (
    <a
      href="#"
      class="q-nav-row q-nav-row--session"
      classList={{ "q-nav-row--active": props.session.mark === "active", "q-nav-row--parent": props.parent }}
      aria-current={props.session.mark === "active" ? "page" : undefined}
      data-quiet={props.session.mark === "active" ? "activeSession" : undefined}
      onClick={(event) => {
        event.preventDefault()
        props.actions.openSession(props.session.key)
      }}
    >
      <span class="q-dot" data-mark={props.session.mark} aria-hidden="true" />
      <span class="q-ellipsis">{props.session.title}</span>
      <PlaceMark place={props.session.place} />
      <ProgressMark progress={props.session.progress} />
      <Show when={props.session.pr}>
        {(pr) => (
          <span class="q-nav-pr q-mono" data-quiet="sessionPr" data-tone={pr().tone} data-state={pr().state} title={pr().label} role="img" aria-label={pr().label}>
            <span class="q-git-dot" data-tone={pr().tone} aria-hidden="true" />#{pr().number}
          </span>
        )}
      </Show>
    </a>
  )
}

/** How many sub-sessions a parent shows before the rest go behind "Show N more". */
const SUB_VISIBLE = 8

/** A session with the sub-sessions it started nested under it, which its chevron folds. */
function SessionBranch(props: { session: QuietSessionRow; rows: NonNullable<QuietSessionRow["children"]>; actions: QuietNavActions }) {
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

  return (
    <div class="q-sub">
      <div class="q-sub-head">
        <SessionRow session={props.session} actions={props.actions} parent />
        <div class="q-sub-controls">
          <span class="q-sub-branch" role="img" aria-label={language.t("quiet.subsessions.branch")}>
            <BranchIcon size={14} />
          </span>
          <Show when={folded()}>
            <span
              class="q-sub-count"
              role="img"
              aria-label={language.plural("quiet.subsessions.count", props.rows.length)}
              data-waiting={asking() ? "" : undefined}
            >
              {props.rows.length}
            </span>
          </Show>
          <button
            type="button"
            class="q-sub-toggle"
            aria-expanded={!folded()}
            aria-label={language.t(folded() ? "quiet.subsessions.expand" : "quiet.subsessions.collapse")}
            onClick={() => props.actions.toggleChildren?.(props.session.key)}
          >
            {folded() ? <ChevronRightIcon size={14} /> : <ChevronDownIcon size={14} />}
          </button>
        </div>
      </div>
      <Show when={!folded()}>
        <div class="q-sub-list" role="group" aria-label={language.t("quiet.subsessions.list", { title: props.session.title })}>
          <Key each={shown()} by={(row) => row.key}>
            {(row) => (
              <div class="q-sub-item" classList={{ "q-sub-item--active": row().active }}>
                <a
                  href="#"
                  class="q-sub-row"
                  aria-current={row().active ? "page" : undefined}
                  onClick={(event) => {
                    event.preventDefault()
                    props.actions.openSession(row().key)
                  }}
                >
                  <span class="q-sub-dot" data-status={row().status} role="img" aria-label={language.t(`quiet.subsessions.status.${row().status}`)} />
                  <span class="q-ellipsis">{row().title}</span>
                  <PlaceMark place={row().place} />
                  <ProgressMark progress={row().progress} />
                </a>
                <Show when={row().pr}>
                  {(pr) => (
                    <button
                      type="button"
                      class="q-sub-pr"
                      aria-label={language.t("quiet.subsessions.pr", { number: pr().number })}
                      onClick={() => props.actions.openExternal?.(pr().url)}
                    >
                      <Show when={pr().tone}>
                        <span class="q-git-dot" data-tone={pr().tone} aria-hidden="true" />
                      </Show>
                      #{pr().number}
                    </button>
                  )}
                </Show>
              </div>
            )}
          </Key>
          <Show when={hidden() > 0 || (expanded() && props.rows.length > SUB_VISIBLE)}>
            <button type="button" class="q-sub-more" onClick={() => setExpanded(!expanded())}>
              {expanded() ? language.t("quiet.subsessions.less") : language.t("quiet.subsessions.more", { count: hidden() })}
            </button>
          </Show>
        </div>
      </Show>
    </div>
  )
}

/** The way into Settings, at the foot of the sidebar: the artboards do not draw it, so it takes the nav rows' own look. */
function SettingsButton(props: { onClick: () => void }) {
  const language = useLanguage()

  return (
    <button type="button" class="q-nav-settings" data-quiet="navSettings" onClick={() => props.onClick()}>
      <GearIcon size={16} />
      {language.t("quiet.nav.settings")}
    </button>
  )
}

function NewSessionButton(props: { onClick: () => void }) {
  const language = useLanguage()

  return (
    <button type="button" class="q-new" data-quiet="newSession" onClick={() => props.onClick()}>
      <PlusIcon size={16} />
      {language.t("quiet.nav.newSession")}
    </button>
  )
}
