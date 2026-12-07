import { Key } from "@solid-primitives/keyed"
import "../location/location.css"
import { createMediaQuery } from "@solid-primitives/media"
import { createEffect, createSignal, For, Match, on, Show, Switch, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import {
  Button,
  IconButton,
  NavAction,
  NavGroup,
  NavItem,
  NavMeta,
  Scrim,
  Segmented,
  Sheet,
  SideNav,
  StatusDot,
  StatusText,
  TopBar,
  TopBarEnd,
  TopBarMuted,
  TopBarNote,
  TopBarSpacer,
  TopBarStatus,
  TopBarTitle,
  TopBarWindow,
  TreeItem,
  TreeLeaf,
  type StatusTone,
} from "@molly/quiet-kit"
import {
  BranchIcon,
  CalendarIcon,
  ChatIcon,
  CircleCheckIcon,
  CircleIcon,
  GearIcon,
  InboxIcon,
  InspectorIcon,
  MemoryIcon,
  MenuIcon,
  PlusIcon,
  ShieldIcon,
} from "@molly/quiet-kit/icons"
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
import "../git/git.css"

/** The key each rail button is tagged with for the fidelity suite. */
const RAIL_KEYS = { new: "railNew", sessions: undefined, memory: "railMemory", inbox: "railInbox", automations: "railAutomations" } as const

/** The Settings pages whose artboards (15 and 16) draw their sidebar rows at 36px; the others (09) at 38. */
const SHORT_SETTINGS_ROWS: ReadonlySet<QuietSettingsPage | undefined> = new Set(["safety", "bench", "models"])

/** The member of a discriminated union that has the given `type`, or nothing, for a `<Match when>`. */
function narrow<T extends { type: string }, K extends T["type"]>(value: T, type: K): Extract<T, { type: K }> | undefined {
  // SAFETY: `value.type === type` is checked, and `type` is the discriminant of the member `Extract` selects.
  return value.type === type ? (value as Extract<T, { type: K }>) : undefined
}

/** A pull request's tone (what its checks and conflicts say) as the dot that draws it. */
function prTone(tone: "ok" | "warn" | "bad" | "muted" | "accent"): StatusTone {
  return tone === "bad" ? "failed" : tone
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
  const navShown = () => navSheet() && navOpen()
  const asideShown = () => asideSheet() && asideOpen()
  const closeSheets = () => (setNavOpen(false), setAsideOpen(false))

  createEffect(on(compact, (value) => value || closeSheets()))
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
      data-nav-open={navShown() ? "" : undefined}
      data-aside-open={asideShown() ? "" : undefined}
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
        {/* A sheet holds the page behind it inert, takes focus, closes on Escape and hands focus back to its toggle. */}
        <Sheet open={navShown()} onClose={closeSheets} docked={!navSheet()} side="left">
          <QuietNavigation nav={props.nav} actions={actions()} screen={props.screen} page={props.page} />
        </Sheet>
        <main class="q-main" data-quiet="main" data-split={props.split ? "" : undefined}>
          {props.children}
        </main>
        <Show when={props.aside}>
          {(aside) => (
            <Sheet open={asideShown()} onClose={closeSheets} docked={!compact()} side="right">
              {aside()}
            </Sheet>
          )}
        </Show>
        <Show when={navShown() || asideShown()}>
          <Scrim label={language.t("quiet.sheet.close")} onClick={closeSheets} />
        </Show>
      </div>
    </div>
  )
}

type SheetToggle = { open: boolean; toggle: () => void }

function QuietTopbar(props: {
  model: QuietTopbarModel
  screen: QuietScreen
  emulateWindow?: boolean
  draggable?: boolean
  /** The buttons that open the navigation and the aside as sheets, in a narrow window. */
  sheets?: { nav?: SheetToggle; aside?: SheetToggle }
}) {
  const language = useLanguage()
  const home = () => props.screen === "home"

  return (
    <TopBar
      variant={props.model.type}
      compact={home()}
      roomy={home()}
      mono={home()}
      wrap={props.screen === "settings"}
      draggable={props.draggable}
      quiet="topbar"
    >
      <TopBarWindow emulate={props.emulateWindow} />
      <Show when={props.sheets?.nav}>
        {(sheet) => (
          <IconButton
            quiet="navToggle"
            label={language.t(sheet().open ? "quiet.nav.hide" : "quiet.nav.show")}
            expanded={sheet().open}
            onClick={() => sheet().toggle()}
          >
            <MenuIcon size={18} />
          </IconButton>
        )}
      </Show>
      <Switch>
        <Match when={narrow(props.model, "label")}>
          {(model) => (
            <>
              <TopBarSpacer />
              <span>{model().text}</span>
            </>
          )}
        </Match>
        <Match when={narrow(props.model, "title")}>
          {(model) => (
            <>
              <TopBarTitle quiet="headerTitle">
                {model().text}
                <Show when={model().suffix}>{(suffix) => <TopBarMuted> · {suffix()}</TopBarMuted>}</Show>
              </TopBarTitle>
              <Show when={!model().suffix}>
                <Show when={model().action} fallback={<TopBarEnd />}>
                  {(action) => (
                    <Button variant="inverse" size="md" quiet="newAutomation" onClick={() => action().onSelect()}>
                      {action().label}
                    </Button>
                  )}
                </Show>
              </Show>
            </>
          )}
        </Match>
        <Match when={narrow(props.model, "board")}>
          {(model) => (
            <>
              <TopBarSpacer />
              <ModeSegment mode={model().mode} onMode={model().onMode} />
              <TopBarSpacer />
            </>
          )}
        </Match>
        <Match when={narrow(props.model, "page")}>
          {(model) => (
            <>
              <TopBarTitle quiet="headerTitle">
                {model().title} <TopBarMuted>· {model().suffix}</TopBarMuted>
              </TopBarTitle>
              <Show when={model().note}>
                <TopBarNote quiet="headerStatus">{model().note}</TopBarNote>
              </Show>
            </>
          )}
        </Match>
        <Match when={narrow(props.model, "session")}>
          {(m) => (
            <>
              <TopBarTitle quiet="headerTitle">
                {m().title} <TopBarMuted>· {m().project}</TopBarMuted>
                <Show when={m().folders}>
                  {(folders) => (
                    <TopBarMuted quiet="headerFolders" title={folders().names}>
                      {" "}
                      · +{folders().count}
                    </TopBarMuted>
                  )}
                </Show>
                <Show when={m().git}>{m().git}</Show>
                <Show when={!m().git && m().place}>
                  {(place) => (
                    <TopBarMuted quiet="headerPlace" title={language.t("quiet.session.worktree", { name: place().name })}>
                      {" "}
                      ·{" "}
                      <span class="q-topbar-branch">
                        <BranchIcon size={12} />
                        <span class="q-topbar-branch-name">{place().branch ?? place().name}</span>
                      </span>
                    </TopBarMuted>
                  )}
                </Show>
              </TopBarTitle>
              <TopBarStatus quiet="headerStatus">
                <Show
                  when={m().status}
                  fallback={
                    <>
                      <Show when={m().sandbox}>
                        <StatusText tone="busy" icon={<ShieldIcon size={14} />}>
                          {language.t("quiet.status.sandbox")}
                        </StatusText>
                      </Show>
                      <Show when={m().checks !== "none"}>
                        <StatusText
                          size="small"
                          tone={m().checks === "passed" ? "ok" : undefined}
                          icon={m().checks === "passed" ? <CircleCheckIcon size={14} /> : <CircleIcon size={14} />}
                        >
                          {m().checks === "passed" ? language.t("quiet.status.checks.passed") : language.t("quiet.status.checks.pending")}
                        </StatusText>
                      </Show>
                    </>
                  }
                >
                  {m().status}
                </Show>
              </TopBarStatus>
              <ModeSegment mode={m().mode} onMode={m().onMode} narrowHide />
              <IconButton
                quiet="inspectorToggle"
                label={m().inspector ? language.t("quiet.inspector.close") : language.t("quiet.inspector.open")}
                pressed={m().inspector ? true : undefined}
                onClick={() => m().onInspector?.()}
              >
                <InspectorIcon size={18} />
              </IconButton>
            </>
          )}
        </Match>
      </Switch>
      <Show when={props.sheets?.aside}>
        {(sheet) => (
          <IconButton
            quiet="asideToggle"
            label={language.t(sheet().open ? "quiet.inspector.close" : "quiet.inspector.open")}
            expanded={sheet().open}
            onClick={() => sheet().toggle()}
          >
            <InspectorIcon size={18} />
          </IconButton>
        )}
      </Show>
    </TopBar>
  )
}

function ModeSegment(props: { mode: "chat" | "kanban"; onMode?: (mode: "chat" | "kanban") => void; narrowHide?: boolean }) {
  const language = useLanguage()

  return (
    <Segmented
      quiet="segment"
      label={language.t("quiet.mode.label")}
      value={props.mode}
      narrowHide={props.narrowHide}
      onChange={(mode) => props.onMode?.(mode)}
      items={[
        { value: "chat", label: language.t("quiet.mode.chat") },
        {
          value: "kanban",
          label: language.t("quiet.mode.kanban"),
          // Without a handler the board is not built yet (a fixture): the choice shows, and says so.
          unavailable: !props.onMode,
          title: props.onMode ? undefined : language.t("quiet.mode.kanbanSoon"),
        },
      ]}
    />
  )
}

function QuietNavigation(props: { nav: QuietNav; actions: QuietNavActions; screen: QuietScreen; page?: QuietSettingsPage }) {
  const language = useLanguage()

  return (
    <Switch>
      <Match when={narrow(props.nav, "home")}>
        {(home) => (
          <SideNav label={language.t("quiet.nav.label")} variant="home" quiet="sidebar">
            <NewSessionButton onClick={props.actions.newSession} />
            <NavGroup label={language.t("quiet.nav.projects")} quiet="projects">
              <For each={home().projects}>
                {(project) => (
                  <NavItem trailing={<NavMeta>{project.count}</NavMeta>} onClick={() => props.actions.openProject(project.key)}>
                    {project.name}
                  </NavItem>
                )}
              </For>
            </NavGroup>
            <NavGroup label={language.t("quiet.nav.recent")} quiet="recent">
              <For each={home().recent}>
                {(session) => <NavItem onClick={() => props.actions.openSession(session.key)}>{session.title}</NavItem>}
              </For>
            </NavGroup>
            <SettingsButton onClick={() => props.actions.settings("appearance")} />
          </SideNav>
        )}
      </Match>
      <Match when={narrow(props.nav, "groups")}>
        {(nav) => (
          <SideNav label={language.t("quiet.nav.label")} variant="groups" quiet="sidebar">
            <NewSessionButton onClick={props.actions.newSession} />
            <For each={nav().groups}>
              {(group) => (
                <NavGroup label={group.name}>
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
                </NavGroup>
              )}
            </For>
            <SettingsButton onClick={() => props.actions.settings("appearance")} />
          </SideNav>
        )}
      </Match>
      <Match when={narrow(props.nav, "none")}>{null}</Match>
      <Match when={narrow(props.nav, "rail")}>
        {(rail) => {
          const button = (key: QuietRailKey, label: string, icon: JSX.Element) => (
            <IconButton
              size={44}
              label={label}
              // The three-button rail marks the page it stands for; the five-button one has the base button and the current page.
              filled={rail().full ? key === "new" : (rail().active ?? "new") === key}
              current={!!rail().full && rail().active === key}
              quiet={RAIL_KEYS[key]}
              onClick={() => props.actions.rail(key)}
            >
              {icon}
            </IconButton>
          )

          return (
            <SideNav label={language.t("quiet.rail.label")} variant="rail" quiet="rail">
              {button("new", language.t("quiet.rail.newSession"), <PlusIcon size={rail().full ? 18 : 17} width={rail().full ? 1.7 : undefined} />)}
              {button("sessions", language.t("quiet.rail.sessions"), <ChatIcon size={18} />)}
              {button("memory", language.t("quiet.rail.memory"), <MemoryIcon size={18} />)}
              <Show when={rail().full}>
                {button("inbox", language.t("quiet.rail.inbox"), <InboxIcon size={18} />)}
                {button("automations", language.t("quiet.rail.automations"), <CalendarIcon size={18} />)}
              </Show>
              <IconButton size={44} foot label={language.t("quiet.nav.settings")} quiet="railSettings" onClick={() => props.actions.settings("appearance")}>
                <GearIcon size={18} />
              </IconButton>
            </SideNav>
          )
        }}
      </Match>
      <Match when={narrow(props.nav, "settings")}>
        {(nav) => (
          <SideNav label={language.t("quiet.settings.nav")} variant="settings" quiet="settingsNav">
            <For each={nav().items}>
              {(item) => (
                <NavItem
                  size={SHORT_SETTINGS_ROWS.has(props.page) ? "row" : "tall"}
                  active={item.active}
                  indent={item.indent}
                  muted={item.back}
                  foot={item.back}
                  quiet={item.active ? "navActive" : undefined}
                  onClick={() => props.actions.settings(item.key)}
                >
                  {item.label}
                </NavItem>
              )}
            </For>
          </SideNav>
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

/** The worktree a session runs in, in its sidebar row: its folder name beside a branch mark. */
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

function SessionRow(props: { session: QuietSessionRow; actions: QuietNavActions }) {
  const active = () => props.session.mark === "active"
  const marked = () => !!(props.session.place || props.session.progress || props.session.pr)

  return (
    <NavItem
      size="tall"
      active={active()}
      quiet={active() ? "activeSession" : undefined}
      leading={<StatusDot tone={props.session.mark} />}
      trailing={
        marked() ? (
          <>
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
      onClick={() => props.actions.openSession(props.session.key)}
    >
      {props.session.title}
    </NavItem>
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
      head={<SessionRow session={props.session} actions={props.actions} />}
    >
      <Key each={shown()} by={(row) => row.key}>
        {(row) => (
          <TreeLeaf
            active={row().active}
            leading={<StatusDot tone={row().status} label={language.t(`quiet.subsessions.status.${row().status}`)} />}
            trailing={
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

/** The way into Settings, at the foot of the sidebar: the artboards do not draw it, so it takes the nav rows' own look. */
function SettingsButton(props: { onClick: () => void }) {
  const language = useLanguage()

  return (
    <NavItem as="button" foot leading={<GearIcon size={16} />} quiet="navSettings" onClick={() => props.onClick()}>
      {language.t("quiet.nav.settings")}
    </NavItem>
  )
}

function NewSessionButton(props: { onClick: () => void }) {
  const language = useLanguage()

  return (
    <NavItem as="button" size="new" leading={<PlusIcon size={16} />} quiet="newSession" onClick={() => props.onClick()}>
      {language.t("quiet.nav.newSession")}
    </NavItem>
  )
}
