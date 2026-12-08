import { createEffect, createSignal, Show, type JSX } from "solid-js"
import { useTheme } from "@opencode/ui/theme/context"
import {
  Button,
  ColumnHeader,
  HeroNotice,
  IconButton,
  Inline,
  KanbanBoard,
  KanbanCard,
  KanbanColumn,
  NavAction,
  NavFold,
  NavGroup,
  NavItem,
  NavMeta,
  Scrim,
  Segmented,
  Sheet,
  SideNav,
  Stack,
  StatusDot,
  StatusText,
  Tabs,
  Text,
  TopBar,
  TopBarEnd,
  TopBarHold,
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
import "./shell/tokens.css"
import { BranchIcon, CalendarIcon, ChatIcon, GearIcon, InboxIcon, InspectorIcon, MemoryIcon, MenuIcon, PlusIcon, SidebarIcon } from "@molly/quiet-kit/icons"

// The shell components of the Quiet kit in every variant and state: sidebar rows (all four heights), groups, the tree of
// sub-sessions, dots, icon buttons, the sheet of a narrow window, the top bar, the full-screen notice and the board.
// `?globals=theme:dark|light` picks the scheme. `quiet-fidelity` reads the `data-quiet` boxes of this page for the row
// heights (38 / 36 / 44 / 32 / 28, icon buttons 36 and 24, top bar 48 and 40).

export default {
  title: "Quiet/Kit shell",
  id: "quiet-kit-shell",
  parameters: { layout: "fullscreen" },
}

// Lab-only layout: this file is not held to the kit's discipline, and the page needs rooms to put the components in.
const frame = (extra: JSX.CSSProperties = {}): JSX.CSSProperties => ({
  border: "1px solid var(--line)",
  "border-radius": "10px",
  overflow: "hidden",
  display: "flex",
  "flex-direction": "column",
  ...extra,
})

function Block(props: { title: string; note: string; children: JSX.Element }) {
  return (
    <section style={{ display: "flex", "flex-direction": "column", gap: "12px" }}>
      <div>
        <Text size="heading" tone="strong">
          {props.title}
        </Text>
        <div>
          <Text size="caption" tone="muted">
            {props.note}
          </Text>
        </div>
      </div>
      {props.children}
    </section>
  )
}

// The one sidebar, open or folded to its strip: the same rows, the strip showing only their icons with the names on hover. The
// sessions leave the strip; Inbox counts on its icon those that wait or are at work.
function AppNav(props: { label: string; folded?: boolean; over?: boolean; quiet?: string }) {
  const [expanded, setExpanded] = createSignal(true)
  const [more, setMore] = createSignal(false)
  const [active, setActive] = createSignal("two")
  const tip = (label: string) => (props.folded ? label : undefined)
  // Only the open one carries the keys, so each key names one box on the page.
  const key = (name: string) => (props.folded ? undefined : name)

  return (
    <SideNav label={props.label} variant="app" folded={props.folded} over={props.over} quiet={props.quiet}>
      <NavGroup>
        <NavItem
          as="button"
          size="new"
          leading={<PlusIcon size={16} />}
          tip={tip("New session")}
          aria-label={props.folded ? "New session" : undefined}
          quiet={key("newSession")}
        >
          New session
        </NavItem>
      </NavGroup>
      <NavGroup>
        <NavItem
          as="button"
          leading={<InboxIcon size={16} />}
          badge={3}
          trailing={<NavMeta>2</NavMeta>}
          tip={tip("Inbox: 2 sessions need you, 1 session running")}
          aria-label={props.folded ? "Inbox: 2 sessions need you, 1 session running" : undefined}
        >
          Inbox
        </NavItem>
        <NavItem as="button" leading={<CalendarIcon size={16} />} tip={tip("Automations")} aria-label={props.folded ? "Automations" : undefined}>
          Automations
        </NavItem>
        <NavItem as="button" active leading={<MemoryIcon size={16} />} tip={tip("Memory")} aria-label={props.folded ? "Memory" : undefined}>
          Memory
        </NavItem>
      </NavGroup>
      <NavFold
        open={
          <NavGroup label="Today">
            <NavItem size="tall" active leading={<StatusDot tone="active" />} quiet={key("activeSession")}>
              Active session
            </NavItem>
            <NavItem
              size="tall"
              leading={<StatusDot tone="waiting" />}
              trailing={
                <>
                  <NavMeta icon={<BranchIcon size={11} />} clip label="Worktree wave-two">
                    wave-two
                  </NavMeta>
                  <NavMeta dim>3/6</NavMeta>
                </>
              }
            >
              Waiting, with marks
            </NavItem>
            <NavItem size="tall" leading={<StatusDot tone="none" />} trailing={<NavMeta label="Pull request 57, open"><StatusDot tone="ok" size={7} /> #57</NavMeta>}>
              Pull request
            </NavItem>
            <TreeItem
              expanded={expanded()}
              onToggle={() => setExpanded(!expanded())}
              toggleLabel={expanded() ? "Collapse sub-sessions" : "Expand sub-sessions"}
              branchLabel="Started sub-sessions"
              count={{ value: 3, label: "3 sub-sessions", waiting: true }}
              groupLabel="Sub-sessions of Parent session"
              more={more() ? { label: "Show less", onClick: () => setMore(false) } : { label: "Show 2 more", onClick: () => setMore(true) }}
              head={
                <NavItem size="tall" leading={<StatusDot tone="active" />}>
                  Parent session
                </NavItem>
              }
            >
              <TreeLeaf
                active={active() === "one"}
                leading={<StatusDot tone="working" label="Working" />}
                onClick={() => setActive("one")}
                action={
                  <NavAction label="Pull request 12" onClick={() => {}}>
                    <StatusDot tone="warn" size={7} /> #12
                  </NavAction>
                }
              >
                A child that works
              </TreeLeaf>
              <TreeLeaf active={active() === "two"} leading={<StatusDot tone="idle" label="Idle" />} onClick={() => setActive("two")}>
                An idle child
              </TreeLeaf>
              <TreeLeaf leading={<StatusDot tone="failed" label="Failed" />}>A child that failed, with a long title that is cut</TreeLeaf>
              <Show when={more()}>
                <TreeLeaf leading={<StatusDot tone="waiting" label="Waiting" />}>A child that waits</TreeLeaf>
              </Show>
            </TreeItem>
            <TreeItem
              expanded={false}
              onToggle={() => {}}
              toggleLabel="Expand sub-sessions"
              branchLabel="Started sub-sessions"
              count={{ value: 2, label: "2 sub-sessions" }}
              groupLabel="Sub-sessions of Folded"
              head={
                <NavItem size="tall" leading={<StatusDot tone="idle" />}>
                  Folded parent
                </NavItem>
              }
            >
              <></>
            </TreeItem>
          </NavGroup>
        }
      />
      <NavItem
        as="button"
        foot
        leading={<SidebarIcon size={16} />}
        tip={tip("Show the sidebar")}
        aria-label={props.folded ? "Show the sidebar" : undefined}
        aria-expanded={!props.folded}
      >
        Hide the sidebar
      </NavItem>
      <NavItem as="button" leading={<GearIcon size={16} />} tip={tip("Settings")} aria-label={props.folded ? "Settings" : undefined} quiet={key("navSettings")}>
        Settings
      </NavItem>
    </SideNav>
  )
}

function Sidebars() {
  return (
    <div style={{ display: "flex", gap: "24px", "flex-wrap": "wrap", "align-items": "flex-start" }}>
      <div style={frame({ height: "560px", width: "238px", "flex-direction": "row" })}>
        <AppNav label="Sessions" quiet="sessionsNav" />
      </div>

      <div style={frame({ height: "560px", width: "238px", "flex-direction": "row" })}>
        <AppNav label="Folded" folded quiet="foldedNav" />
      </div>

      {/* A window too narrow for the open sidebar: opened by hand, it lies over the page, its strip keeping its place. */}
      <div style={frame({ height: "560px", width: "238px", "flex-direction": "row", position: "relative" })}>
        <AppNav label="Over the page" folded over quiet="overNav" />
      </div>

      <div style={frame({ height: "560px", width: "220px", "flex-direction": "row" })}>
        <SideNav label="Settings pages" variant="settings" width="settings" quiet="settingsNav">
          <NavItem size="tall" quiet="item">
            Appearance
          </NavItem>
          <NavItem size="tall" active quiet="navActive">
            Models
          </NavItem>
          <NavItem size="tall" indent>
            Providers (indented)
          </NavItem>
          <NavItem size="row">Safety (a 36px row)</NavItem>
          <NavItem size="tall" muted foot>
            Back to the app
          </NavItem>
        </SideNav>
      </div>
    </div>
  )
}

const TONES: StatusTone[] = ["active", "working", "idle", "waiting", "failed", "ok", "warn", "muted", "accent", "none"]

function Dots() {
  return (
    <Stack gap={4}>
      <Inline gap={5} wrap>
        {TONES.map((tone) => (
          <Inline gap={2}>
            <StatusDot tone={tone} />
            <Text size="caption" tone="muted">
              {tone}
            </Text>
          </Inline>
        ))}
      </Inline>
      <Inline gap={5} wrap>
        {TONES.flatMap((tone) =>
          tone === "none"
            ? []
            : [
                <Inline gap={2}>
                  <StatusDot tone={tone} size={7} quiet={`dot7-${tone}`} />
                  <Text size="caption" tone="muted">
                    {tone} 7px
                  </Text>
                </Inline>,
              ],
        )}
      </Inline>
      <Inline gap={4} wrap>
        <StatusText tone="busy" icon={<StatusDot tone="working" />}>
          Running
        </StatusText>
        <StatusText tone="del" icon={<StatusDot tone="failed" />}>
          Failed
        </StatusText>
        <StatusText tone="accent">Next run in 2 h</StatusText>
        <StatusText tone="warn">Waiting for you</StatusText>
        <StatusText>Idle</StatusText>
      </Inline>
    </Stack>
  )
}

function IconButtons() {
  const [pressed, setPressed] = createSignal(false)

  return (
    <Inline gap={4} wrap>
      <IconButton size={24} label="24px" quiet="ib24">
        <PlusIcon size={14} />
      </IconButton>
      <IconButton size={28} label="28px" quiet="ib28">
        <PlusIcon size={16} />
      </IconButton>
      <IconButton size={36} label="36px" quiet="ib36">
        <MenuIcon size={18} />
      </IconButton>
      <IconButton size={44} label="44px" quiet="ib44">
        <PlusIcon size={18} />
      </IconButton>
      <IconButton label="Pressed toggle" pressed={pressed()} onClick={() => setPressed(!pressed())}>
        <InspectorIcon size={18} />
      </IconButton>
      <IconButton label="Current page" current>
        <ChatIcon size={18} />
      </IconButton>
      <IconButton label="Filled" filled>
        <PlusIcon size={18} />
      </IconButton>
      <IconButton label="Disabled" disabled>
        <MenuIcon size={18} />
      </IconButton>
    </Inline>
  )
}

function SheetDemo() {
  const [left, setLeft] = createSignal(false)
  const [right, setRight] = createSignal(false)
  const [docked, setDocked] = createSignal(false)
  const close = () => (setLeft(false), setRight(false))

  return (
    <Stack gap={3}>
      <Inline gap={3} wrap>
        <Button size="sm" onClick={() => setDocked(!docked())}>
          {docked() ? "Docked: on (a wide window)" : "Docked: off (a narrow window)"}
        </Button>
        <Text size="caption" tone="muted">
          Open a sheet, then press Escape: focus returns to the button that opened it.
        </Text>
      </Inline>
      <div style={frame({ width: "420px", height: "400px", position: "relative" })}>
        <TopBar variant="page" draggable={false} quiet="sheetTopbar">
          <TopBarWindow emulate />
          <IconButton label="Show the navigation" expanded={left()} onClick={() => (setRight(false), setLeft(!left()))}>
            <MenuIcon size={18} />
          </IconButton>
          <TopBarTitle>Sheet</TopBarTitle>
          <IconButton label="Show the inspector" expanded={right()} onClick={() => (setLeft(false), setRight(!right()))}>
            <InspectorIcon size={18} />
          </IconButton>
        </TopBar>
        <div style={{ position: "relative", flex: "1 1 auto", display: "flex", "min-height": "0" }}>
          <Sheet open={left()} onClose={close} docked={docked()} side="left" quiet="navSheet">
            <SideNav label="Navigation" variant="app">
              <NavItem size="new" leading={<PlusIcon size={16} />}>
                New session
              </NavItem>
              <NavGroup label="Recent">
                <NavItem>First</NavItem>
                <NavItem>Second</NavItem>
              </NavGroup>
            </SideNav>
          </Sheet>
          <main class="q-main" style={{ padding: "16px", gap: "12px" }}>
            <Text>The page behind the sheet: inert while one is open.</Text>
            <Button size="sm">A button in the page</Button>
          </main>
          <Sheet open={right()} onClose={close} docked={docked()} side="right" quiet="asideSheet">
            <div style={{ padding: "16px" }}>
              <Text>The inspector, as a sheet from the right.</Text>
              <div style={{ "margin-top": "12px" }}>
                <Button size="sm">A button in the sheet</Button>
              </div>
            </div>
          </Sheet>
          <Show when={!docked() && (left() || right())}>
            <Scrim label="Close" onClick={close} />
          </Show>
        </div>
      </div>
    </Stack>
  )
}

function TopBars() {
  const [mode, setMode] = createSignal<"chat" | "kanban">("chat")

  const modes = () => (
    <Segmented
      label="Mode"
      size="sm"
      value={mode()}
      onChange={setMode}
      items={[
        { value: "chat", label: "Chat" },
        { value: "kanban", label: "Kanban" },
      ]}
    />
  )

  return (
    <Stack gap={3}>
      <div style={frame()}>
        <TopBar variant="label" compact roomy mono quiet="topbarLabel">
          <TopBarWindow emulate />
          <TopBarSpacer />
          <span>molly 0.4.0</span>
        </TopBar>
      </div>
      <div style={frame()}>
        <TopBar variant="title" quiet="topbarTitle">
          <TopBarWindow emulate />
          <TopBarTitle quiet="headerTitle">
            Automations <TopBarMuted>· 5 rules</TopBarMuted>
          </TopBarTitle>
          <Button variant="inverse" size="md">
            New automation
          </Button>
        </TopBar>
      </div>
      <div style={frame()}>
        <TopBar variant="board" quiet="topbarBoard">
          <TopBarWindow emulate />
          <TopBarSpacer />
          {modes()}
          <TopBarHold />
        </TopBar>
      </div>
      <div style={frame()}>
        <TopBar variant="page" quiet="topbarPage">
          <TopBarWindow emulate />
          <TopBarTitle>
            Memory <TopBarMuted>· Molly</TopBarMuted>
          </TopBarTitle>
          <TopBarNote>Last review 11:58</TopBarNote>
        </TopBar>
      </div>
      <div style={frame()}>
        <TopBar variant="session" quiet="topbarSession">
          <TopBarWindow emulate />
          <TopBarTitle>
            Wave two <TopBarMuted>· molly</TopBarMuted>
          </TopBarTitle>
          <TopBarStatus>
            <StatusText icon={<StatusDot tone="ok" />}>Checks passed</StatusText>
          </TopBarStatus>
          {modes()}
          <IconButton label="Open the inspector" pressed quiet="inspectorToggle">
            <InspectorIcon size={18} />
          </IconButton>
        </TopBar>
      </div>
      <div style={frame()}>
        <TopBar variant="settings" wrap>
          <TopBarWindow emulate />
          <TopBarTitle>
            Settings <TopBarMuted>· Safety</TopBarMuted>
          </TopBarTitle>
          <TopBarEnd />
        </TopBar>
      </div>
    </Stack>
  )
}

function LinkTabs() {
  const [value, setValue] = createSignal("all")

  return (
    <Tabs
      variant="links"
      label="Projects"
      value={value()}
      onChange={setValue}
      items={[
        { value: "all", label: "All projects" },
        { value: "molly", label: "molly", count: 4 },
        { value: "acme-kit", label: "acme-kit-connect" },
      ]}
    />
  )
}

function FilterTabs() {
  const [value, setValue] = createSignal("all")

  return (
    <Tabs
      variant="filters"
      label="Skills"
      value={value()}
      onChange={setValue}
      items={[
        { value: "all", label: "All" },
        { value: "new", label: "New" },
        { value: "pinned", label: "Pinned" },
        { value: "rare", label: "Rarely used" },
      ]}
    />
  )
}

function Heroes() {
  return (
    <div style={{ display: "flex", "flex-direction": "column", gap: "24px" }}>
      <div style={frame({ "min-height": "520px" })}>
        <HeroNotice
          state="crash"
          title="Molly stopped working"
          body="Something went wrong and the window could not recover. Your sessions are safe."
          actions={[
            { label: "Reload", kind: "primary", onSelect: () => {} },
            { label: "Copy the report", onSelect: () => {} },
            { label: "Quit", kind: "text", onSelect: () => {} },
          ]}
          footnote="molly 0.4.0 · desktop · macos"
          details={{ label: "Show the report", note: "Secrets are removed.", text: "TypeError: Cannot read properties of undefined\n    at SessionRoute (route.tsx:88:21)" }}
        />
      </div>
      <div style={frame({ "min-height": "560px" })}>
        <HeroNotice
          large
          tone="info"
          state="welcome"
          title="Welcome to Molly"
          body="Connect a model to start. It takes a minute."
          actions={[{ label: "Connect a model", kind: "primary", onSelect: () => {} }]}
        />
      </div>
      <div style={frame({ "min-height": "160px" })}>
        <HeroNotice plain tone="info" title="No cat here" body="A notice with no mascot, for short places." actions={[{ label: "Disabled", disabled: true, onSelect: () => {} }]} />
      </div>
    </div>
  )
}

function Boards() {
  const card = (n: number, extra: { tone?: "warn"; dim?: boolean } = {}) => (
    <KanbanCard
      quiet={`card0${n}`}
      title={`Task ${n}: wire the new shell`}
      onOpen={() => {}}
      where="molly · wave-two"
      ask={n === 2 ? "Allow editing packages/quiet-kit/src?" : undefined}
      state={n === 2 ? "Waiting for you" : "Working"}
      stateTone={n === 2 ? "warn" : "busy"}
      meta="12 min · $0.42"
      tone={extra.tone}
      dim={extra.dim}
      actions={
        n === 2 ? (
          <>
            <Button variant="inverse" size="md">
              Review
            </Button>
            <Button variant="ghost" size="md">
              Open
            </Button>
          </>
        ) : undefined
      }
      actionsQuiet={`card0${n}Actions`}
    />
  )

  return (
    <Stack gap={5}>
      <div style={frame()}>
        <KanbanBoard quiet="columns">
          <KanbanColumn id="ideas" tall quiet="col0">
            <ColumnHeader title="Ideas" count={2} quiet="col0Head" />
            {card(1)}
          </KanbanColumn>
          <KanbanColumn id="waiting" tall quiet="col1">
            <ColumnHeader title="Waiting for you" count={1} emphasis="strong" />
            {card(2, { tone: "warn" })}
          </KanbanColumn>
          <KanbanColumn id="done" tall quiet="col2">
            <ColumnHeader title="Done" count={1} emphasis="muted" />
            {card(3, { dim: true })}
          </KanbanColumn>
        </KanbanBoard>
      </div>
      <div style={frame({ padding: "16px" })}>
        <KanbanBoard variant="wrap">
          <KanbanColumn>
            <ColumnHeader level={3} compact title="Today" count={2} emphasis="strong" />
            <KanbanCard
              level={4}
              title="Nightly review"
              glyph={<CalendarIcon size={14} />}
              where="molly"
              state="Running"
              stateTone="busy"
              stateIcon={<StatusDot tone="working" />}
              meta="since 03:00"
              actions={
                <Button variant="primary" size="md">
                  Open
                </Button>
              }
            />
          </KanbanColumn>
          <KanbanColumn>
            <ColumnHeader level={3} compact title="Failed" count={1} />
            <KanbanCard level={4} title="Weekly digest" glyph={<CalendarIcon size={14} />} where="molly" state="Failed" stateTone="del" meta="Mon 09:00" />
          </KanbanColumn>
        </KanbanBoard>
      </div>
    </Stack>
  )
}

function Everything() {
  return (
    <main
      class="q-main"
      data-quiet="main"
      style={{ padding: "32px", gap: "40px", "overflow-y": "visible", "max-width": "1240px" }}
    >
      <Block title="Sidebar" note="The one sidebar open (marks, a tree) and folded to its strip (hover a row for its name), and settings pages. Tab through them.">
        <Sidebars />
      </Block>
      <Block title="Dots and status text" note="tones, the 6 and 7px sizes; working breathes unless reduced motion.">
        <Dots />
      </Block>
      <Block title="Icon buttons" note="24, 28, 36, 44; pressed, current, filled, disabled.">
        <IconButtons />
      </Block>
      <Block title="Sheet and scrim" note="the sidebar and the inspector of a narrow window; docked is the wide window's way.">
        <SheetDemo />
      </Block>
      <Block title="Top bar" note="label (40px, mono), title, board, page, session, settings; 48px otherwise.">
        <TopBars />
      </Block>
      <Block title="Link tabs" note="a nav of links, the current one underlined.">
        <LinkTabs />
      </Block>
      <Block title="Filter tabs" note="the filters beside a section's title: plain words, toggle buttons; the current one pressed, in the text color and underlined.">
        <FilterTabs />
      </Block>
      <Block title="Full-screen notice" note="a problem, the front door, no mascot.">
        <Heroes />
      </Block>
      <Block title="Board" note="the Board's columns and the runs' mini board, one column and one card.">
        <Boards />
      </Block>
    </main>
  )
}

export const Components = {
  render: () => {
    const theme = useTheme()

    createEffect(() => theme.themeId() !== "quiet" && theme.setTheme("quiet"))

    return (
      <Show when={theme.themeId() === "quiet"}>
        <div class="q-root" data-th={theme.mode()} data-screen="home" data-quiet="root" style={{ height: "auto", overflow: "visible", "min-height": "100vh" }}>
          <Everything />
        </div>
      </Show>
    )
  },
}
