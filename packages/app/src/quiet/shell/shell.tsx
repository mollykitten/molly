import "../location/location.css"
import { createMediaQuery } from "@solid-primitives/media"
import { createEffect, createMemo, createSignal, For, Match, on, Show, Switch, type JSX } from "solid-js"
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
  type QuietPagesNav,
  type QuietPlace,
  type QuietPlaces,
  type QuietScreen,
  type QuietSessionRow,
  type QuietSettingsPage,
  type QuietTopbarModel,
} from "./model"
import { QuietSessionList } from "./sidebar"
import "./tokens.css"
import "./shell.css"
import "../git/git.css"

/** The places beside the sessions, in the sidebar's order, with their icon and the key the e2e and the fidelity suite find them by. */
const PLACES: readonly { key: QuietPlace; quiet: string; icon: () => JSX.Element }[] = [
  { key: "inbox", quiet: "navInbox", icon: () => <InboxIcon size={16} /> },
  { key: "automations", quiet: "navAutomations", icon: () => <CalendarIcon size={16} /> },
  { key: "memory", quiet: "navMemory", icon: () => <MemoryIcon size={16} /> },
]

/** How many sessions the folded strip lists, as dots, of those that need the person or are working. */
const STRIP_SESSIONS = 8

/** The Settings pages whose artboards (15 and 16) draw their sidebar rows at 36px; the others (09) at 38. */
const SHORT_SETTINGS_ROWS: ReadonlySet<QuietSettingsPage | undefined> = new Set(["safety", "bench", "models"])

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
        <AppSidebar nav={props.nav} places={props.places} fold={fold()} settings={props.screen === "settings"} actions={actions()} />
        {/* Settings lists its pages in a column of the page area, beside the page; a narrow window puts the list in a sheet,
            which holds the page behind it inert, takes focus, closes on Escape and hands focus back to its toggle. The page
            itself is never moved: it publishes the list, and a page rebuilt by its own list would take the list away again. */}
        <Show when={props.pages}>
          {(pages) => (
            <Sheet open={navShown()} onClose={closeSheets} docked={!navSheet()} side="left">
              <SettingsPages nav={pages()} actions={actions()} page={props.page} />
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

/** The list of the Settings pages, with the way back out at its end. */
function SettingsPages(props: { nav: QuietPagesNav; actions: QuietNavActions; page?: QuietSettingsPage }) {
  const language = useLanguage()

  return (
    <SideNav label={language.t("quiet.settings.nav")} variant="settings" quiet="settingsNav">
      <For each={props.nav.items}>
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
  )
}

/** A session's dot in the strip: a finished one is green, the rest take the tone of the same name. */
const stripTone = (mark: QuietSessionRow["mark"]) => (mark === "done" ? "ok" : mark)

/**
 * The one sidebar of every screen but Settings: a new session, the places beside the sessions, the sessions, and at its foot
 * the fold and Settings. Folded, it is a strip of the same rows' icons with their names on hover, Inbox's dot, and the
 * sessions that need the person or are working as dots.
 */
function AppSidebar(props: { nav: QuietAppNav; places?: QuietPlaces; fold: QuietFold; settings: boolean; actions: QuietNavActions }) {
  const language = useLanguage()
  // The names show beside the icons only while the strip is what is seen.
  const strip = () => props.fold.folded && !props.fold.over
  const tip = (label: string) => (strip() ? label : undefined)
  const waiting = () => props.places?.waiting ?? 0

  // The session on screen first, then those that wait, fail, work or have news, once each, a few.
  const dots = createMemo(() => {
    const rows = new Map<string, QuietSessionRow>()

    for (const group of props.nav.groups)
      for (const row of group.sessions)
        // A row with nothing to say has no dot to show: it stays in the open list.
        if (row.mark !== "none") rows.set(row.key, row)

    const rank = (row: QuietSessionRow) => ["active", "waiting", "failed", "working"].indexOf(row.mark)

    return [...rows.values()]
      .sort((a, b) => (rank(a) < 0 ? 9 : rank(a)) - (rank(b) < 0 ? 9 : rank(b)))
      .slice(0, STRIP_SESSIONS)
  })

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
            const count = () => (place.key === "inbox" ? waiting() : 0)
            // The strip shows the count only as a dot: its name says the number.
            const said = () => (count() > 0 ? language.plural("quiet.nav.inboxWaiting", count()) : label())

            return (
              <NavItem
                as="button"
                leading={place.icon()}
                active={props.places?.active === place.key}
                badge={count() > 0}
                trailing={count() > 0 ? <NavMeta>{count()}</NavMeta> : undefined}
                tip={tip(said())}
                aria-label={strip() ? said() : undefined}
                // Inbox opens the newest session that waits for the person: with none waiting there is nothing to open.
                disabled={place.key === "inbox" && count() === 0}
                quiet={place.quiet}
                onClick={() => props.actions.place(place.key)}
              >
                {label()}
              </NavItem>
            )
          }}
        </For>
      </NavGroup>
      <NavFold
        quiet="navSessions"
        open={<QuietSessionList nav={props.nav} actions={props.actions} />}
        folded={
          <For each={dots()}>
            {(row) => (
              <NavItem
                leading={<StatusDot tone={stripTone(row.mark)} />}
                active={row.mark === "active"}
                tip={row.title}
                aria-label={row.title}
                quiet="stripSession"
                onClick={() => props.actions.openSession(row.key)}
              >
                {row.title}
              </NavItem>
            )}
          </For>
        }
      />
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
