import "../location/location.css"
import { createMediaQuery } from "@solid-primitives/media"
import { createEffect, createSignal, For, Match, on, Show, Switch, type JSX } from "solid-js"
import { useLanguage } from "@/runtime/i18n/language"
import {
  Button,
  IconButton,
  NavFold,
  NavGroup,
  NavItem,
  NavMeta,
  Scrim,
  Segmented,
  Sheet,
  SideNav,
  StatusText,
  TopBar,
  TopBarEnd,
  TopBarHold,
  TopBarMuted,
  TopBarNote,
  TopBarSpacer,
  TopBarStatus,
  TopBarTitle,
  TopBarWindow,
} from "@molly/quiet-kit"
import {
  BranchIcon,
  CalendarIcon,
  CircleCheckIcon,
  CircleIcon,
  GearIcon,
  InboxIcon,
  InspectorIcon,
  MemoryIcon,
  MenuIcon,
  PlusIcon,
  ShieldIcon,
  SidebarIcon,
} from "@molly/quiet-kit/icons"
import {
  noNavActions,
  openFold,
  type QuietAppNav,
  type QuietFold,
  type QuietNavActions,
  type QuietNavWidth,
  type QuietPagesNav,
  type QuietPlace,
  type QuietPlaces,
  type QuietScreen,
  type QuietSettingsPage,
  type QuietTopbarModel,
} from "./model"
import { QuietSessionList } from "./sidebar"
import { createSidebarWidth, NAV_WIDTH } from "./width"
import "./tokens.css"
import "./shell.css"
import "../git/git.css"

/** The places beside the sessions, in the sidebar's order, with their icon and the key the e2e and the fidelity suite find them by. */
const PLACES: readonly { key: QuietPlace; quiet: string; icon: () => JSX.Element }[] = [
  { key: "inbox", quiet: "navInbox", icon: () => <InboxIcon size={16} /> },
  { key: "automations", quiet: "navAutomations", icon: () => <CalendarIcon size={16} /> },
  { key: "memory", quiet: "navMemory", icon: () => <MemoryIcon size={16} /> },
]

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
  /** The one sidebar's sessions. */
  nav: QuietAppNav
  /** On the Settings screen: the list of its pages, a column beside the page (a sheet in a narrow window). */
  pages?: QuietPagesNav
  /** The places beside the sessions (Inbox, Automations, Memory): the one on screen and Inbox's count. */
  places?: QuietPlaces
  /** Whether the sidebar is folded to its strip, and its buttons. Fixtures leave it open. */
  fold?: QuietFold
  /** The open sidebar's width and its handle. Fixtures get a width of their own, never read or kept. */
  navWidth?: QuietNavWidth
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
  // The one sidebar folds to its strip in a narrow window and opens over the page; the list of Settings pages becomes a sheet.
  const navSheet = () => compact() && !!props.pages
  const fold = () => props.fold ?? openFold

  // The Lab's stories drag the handle too, on a width that lives as long as the story.
  const ownWidth = createSidebarWidth({ keep: false })

  const navWidth = (): QuietNavWidth =>
    props.navWidth ?? {
      width: ownWidth.width(),
      onResize: ownWidth.resize,
      onResizeEnd: ownWidth.commit,
      onReset: ownWidth.reset,
    }

  // The session's inspector has its own toggle in its top bar; the other pages' aside gets one from the shell.
  const asideSheet = () => compact() && !!props.aside && props.screen !== "session" && props.screen !== "focus"
  const navShown = () => navSheet() && navOpen()
  const asideShown = () => asideSheet() && asideOpen()
  const closeSheets = () => (setNavOpen(false), setAsideOpen(false))

  createEffect(on(compact, (value) => value || closeSheets()))
  createEffect(on(() => props.screen, () => (closeSheets(), fold().onClose()), { defer: true }))

  // A choice in the navigation closes it, so the page it leads to is the one in sight.
  const actions = (): QuietNavActions => {
    const base = props.actions ?? noNavActions

    const close = () => (setNavOpen(false), fold().onClose())

    return {
      newSession: () => (close(), base.newSession()),
      openSession: (key) => (close(), base.openSession(key)),
      openProject: (key) => (close(), base.openProject(key)),
      place: (key) => (close(), base.place(key)),
      settings: (key) => (close(), base.settings(key)),
      toggleChildren: base.toggleChildren,
      openExternal: base.openExternal,
      sidebar: base.sidebar && {
        ...base.sidebar,
        // Opening a result is a choice in the navigation too.
        openResult: (row) => (close(), base.sidebar?.openResult(row)),
      },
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
        <AppSidebar
          nav={props.nav}
          places={props.places}
          fold={fold()}
          navWidth={navWidth()}
          settings={props.screen === "settings"}
          actions={actions()}
        />
        {/* Settings lists its pages in a column of the page area, beside the page; a narrow window puts the list in a sheet,
            which holds the page behind it inert, takes focus, closes on Escape and hands focus back to its toggle. The page
            itself is never moved: it publishes the list, and a page rebuilt by its own list would take the list away again. */}
        <Show when={props.pages}>
          {(pages) => (
            <Sheet open={navShown()} onClose={closeSheets} docked={!navSheet()} side="left">
              <SettingsPages nav={pages()} actions={actions()} />
            </Sheet>
          )}
        </Show>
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
        <Show when={navShown() || asideShown() || fold().over}>
          <Scrim label={language.t("quiet.sheet.close")} onClick={() => (closeSheets(), fold().onClose())} />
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

  // One height on every screen (not the artboard 03's compact 40 on Home): the sidebar under the bar starts at one y, so
  // "New session" stays where it is when a session opens.
  return (
    <TopBar
      variant={props.model.type}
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
              {/* Where it is on a session: at the end, before the inspector's room, so pressing Kanban leaves it under the pointer. */}
              <TopBarSpacer />
              <ModeSegment mode={model().mode} onMode={model().onMode} />
              <TopBarHold />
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

/**
 * The list of the Settings pages, with the way back out at its end. Its rows are the app sidebar's place rows (36px) on every
 * page: the artboards drew them at 36 for Models, Safety and Bench and at 38 for the rest, and the list jumped between pages.
 */
function SettingsPages(props: { nav: QuietPagesNav; actions: QuietNavActions }) {
  const language = useLanguage()

  return (
    <SideNav label={language.t("quiet.settings.nav")} variant="settings" quiet="settingsNav">
      <For each={props.nav.items}>
        {(item) => (
          <NavItem
            size="row"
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
  )
}

/**
 * The one sidebar of every screen but Settings: a new session, the places beside the sessions, the sessions, and at its foot
 * the fold and Settings. Folded, it is a strip of the same rows' icons with their names on hover; the sessions leave it, and
 * Inbox counts on its icon those that wait on the person or are at work.
 */
function AppSidebar(props: {
  nav: QuietAppNav
  places?: QuietPlaces
  fold: QuietFold
  navWidth: QuietNavWidth
  settings: boolean
  actions: QuietNavActions
}) {
  const language = useLanguage()
  // The names show beside the icons only while the strip is what is seen.
  const strip = () => props.fold.folded && !props.fold.over
  const tip = (label: string) => (strip() ? label : undefined)
  const waiting = () => props.places?.waiting ?? 0
  const running = () => props.places?.running ?? 0

  // Inbox's name in the strip says what its count holds: "Inbox: 1 session needs you, 2 sessions running".
  const inboxSaid = () => {
    const parts = [
      waiting() > 0 ? language.plural("quiet.nav.inboxWaiting", waiting()) : undefined,
      running() > 0 ? language.plural("quiet.nav.inboxRunning", running()) : undefined,
    ].filter((part) => part !== undefined)

    return parts.length ? parts.join(", ") : language.t("quiet.nav.inbox")
  }

  return (
    <SideNav
      label={language.t("quiet.nav.label")}
      variant="app"
      quiet="sidebar"
      id="quiet-sidebar"
      folded={props.fold.folded}
      over={props.fold.over}
      still={props.fold.still}
      onClose={() => props.fold.onClose()}
      navWidth={props.navWidth.width}
      resize={{
        label: language.t("quiet.nav.resize"),
        min: NAV_WIDTH.min,
        max: NAV_WIDTH.max,
        onResize: (width) => props.navWidth.onResize(width),
        onResizeEnd: () => props.navWidth.onResizeEnd(),
        onReset: () => props.navWidth.onReset(),
      }}
    >
      <NavGroup quiet="start">
        <NavItem
          as="button"
          size="new"
          leading={<PlusIcon size={16} />}
          tip={tip(language.t("quiet.nav.newSession"))}
          aria-label={strip() ? language.t("quiet.nav.newSession") : undefined}
          quiet="newSession"
          onClick={() => props.actions.newSession()}
        >
          {language.t("quiet.nav.newSession")}
        </NavItem>
      </NavGroup>
      <NavGroup quiet="places">
        <For each={PLACES}>
          {(place) => {
            const label = () => language.t(`quiet.nav.${place.key}`)
            const inbox = place.key === "inbox"
            // Open, the row counts what waits on the person; the strip counts on the icon the sessions at work too.
            const count = () => (inbox ? waiting() : 0)
            const total = () => (inbox ? waiting() + running() : 0)
            const said = () => (inbox ? inboxSaid() : label())

            return (
              <NavItem
                as="button"
                leading={place.icon()}
                active={props.places?.active === place.key}
                badge={total()}
                badgeTone={waiting() > 0 ? "warn" : "accent"}
                trailing={count() > 0 ? <NavMeta>{count()}</NavMeta> : undefined}
                tip={tip(said())}
                aria-label={tip(said())}
                quiet={place.quiet}
                onClick={() => props.actions.place(place.key)}
              >
                {label()}
              </NavItem>
            )
          }}
        </For>
      </NavGroup>
      <NavFold quiet="navSessions" open={<QuietSessionList nav={props.nav} actions={props.actions} />} />
      <NavItem
        as="button"
        foot
        leading={<SidebarIcon size={16} />}
        tip={tip(language.t("quiet.nav.unfold"))}
        aria-label={strip() ? language.t("quiet.nav.unfold") : undefined}
        aria-expanded={!props.fold.folded || props.fold.over}
        aria-controls="quiet-sidebar"
        quiet="navFold"
        onClick={() => props.fold.onToggle()}
      >
        {language.t("quiet.nav.fold")}
      </NavItem>
      <NavItem
        as="button"
        leading={<GearIcon size={16} />}
        tip={tip(language.t("quiet.nav.settings"))}
        aria-label={strip() ? language.t("quiet.nav.settings") : undefined}
        quiet="navSettings"
        active={props.settings}
        onClick={() => props.actions.settings("appearance")}
      >
        {language.t("quiet.nav.settings")}
      </NavItem>
    </SideNav>
  )
}
