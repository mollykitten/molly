import { createEffect, createSignal, Show, type JSX } from "solid-js"
import { useTheme } from "@opencode/ui/theme/context"
import {
  Button,
  NavMore,
  NavNote,
  NavResults,
  NavScroll,
  NavSearch,
  NavSection,
  NavTools,
  SearchResult,
  SelectionBar,
  SessionItem,
  SideNav,
  StatusDot,
  Text,
} from "@molly/quiet-kit"
import "./shell/tokens.css"

// The sidebar parts of the Quiet kit for a long list of sessions, in every state: session rows (plain, unread, active, with
// marks, in select mode, with the menu of actions), sections that fold and that are being renamed, the search field, result
// rows with the words marked, the notes that stand in for a list, and the bar of select mode.
// `?globals=theme:dark|light` picks the scheme. The whole sidebar on fixtures is in the "Quiet/Sidebar" stories.

export default {
  title: "Quiet/Kit sidebar",
  id: "quiet-kit-sidebar",
  parameters: { layout: "fullscreen" },
}

// Lab-only layout: this file is not held to the kit's discipline, and the page needs rooms to put the components in.
const room: JSX.CSSProperties = {
  border: "1px solid var(--line)",
  "border-radius": "10px",
  overflow: "hidden",
  display: "flex",
  "flex-direction": "column",
  height: "520px",
  width: "260px",
}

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

const menu = (label: string) => ({
  label,
  items: [
    { label: "Pin", onSelect: () => {} },
    { label: "Mark as unread", onSelect: () => {} },
    "divider" as const,
    { label: "Archive", tone: "danger" as const, onSelect: () => {} },
  ],
})

function Rows() {
  const [checked, setChecked] = createSignal(true)

  return (
    <Block title="Session rows" note="Plain, unread (bold title, accent dot), active, one that is gone (muted), with a mark, with the actions menu (hover or focus a row), and in select mode.">
      <div style={{ display: "flex", gap: "24px", "flex-wrap": "wrap", "align-items": "flex-start" }}>
        <div style={{ ...room, height: "auto", padding: "8px" }}>
          <SessionItem quiet="plain" leading={<StatusDot tone="none" />}>
            A plain session
          </SessionItem>
          <SessionItem quiet="unread" unread="Unread" leading={<StatusDot tone="ok" />}>
            An unread session with a long title that is cut at the edge
          </SessionItem>
          <SessionItem quiet="active" active leading={<StatusDot tone="active" />}>
            The open session
          </SessionItem>
          <SessionItem quiet="waiting" leading={<StatusDot tone="waiting" />}>
            Waiting for you
          </SessionItem>
          <SessionItem quiet="failed" leading={<StatusDot tone="failed" />}>
            Failed
          </SessionItem>
          <SessionItem quiet="missing" muted leading={<StatusDot tone="none" />}>
            Session not found
          </SessionItem>
          <SessionItem quiet="menu" menu={menu("Session actions")} leading={<StatusDot tone="working" />}>
            With the actions menu
          </SessionItem>
        </div>
        <div style={{ ...room, height: "auto", padding: "8px" }}>
          <SessionItem quiet="select-off" select={{ checked: false }} onClick={() => setChecked(true)}>
            Not chosen
          </SessionItem>
          <SessionItem quiet="select-on" select={{ checked: checked() }} onClick={() => setChecked(!checked())}>
            Chosen (click to flip)
          </SessionItem>
        </div>
      </div>
    </Block>
  )
}

function Sections() {
  const [open, setOpen] = createSignal(true)
  const [folded, setFolded] = createSignal(false)

  return (
    <Block title="Sections" note="A heading that folds; the count shows when it is folded; a section's heading has a menu; one can be renamed in place.">
      <div style={{ display: "flex", gap: "24px", "flex-wrap": "wrap", "align-items": "flex-start" }}>
        <div style={{ ...room, height: "auto", padding: "8px" }}>
          <NavSection quiet="open" title="Needs review" expanded={open()} onToggle={() => setOpen(!open())} count={3} listLabel="Needs review sessions">
            <SessionItem leading={<StatusDot tone="none" />}>First</SessionItem>
            <SessionItem leading={<StatusDot tone="none" />}>Second</SessionItem>
            <NavMore onClick={() => {}}>Show 4 more</NavMore>
          </NavSection>
          <NavSection quiet="menu" title="Later" expanded={!folded()} onToggle={() => setFolded(!folded())} count={5} menu={menu("Section actions")}>
            <SessionItem leading={<StatusDot tone="none" />}>Row</SessionItem>
          </NavSection>
          <NavSection quiet="folded" title="Folded" expanded={false} onToggle={() => {}} count={12}>
            <SessionItem>Hidden</SessionItem>
          </NavSection>
        </div>
      </div>
    </Block>
  )
}

function Search() {
  const [value, setValue] = createSignal("walrus")

  return (
    <Block title="Search" note="The field, the result rows with the words marked, an archived result, and the notes that stand in for the list.">
      <div style={{ display: "flex", gap: "24px", "flex-wrap": "wrap", "align-items": "flex-start" }}>
        <div style={room}>
          <SideNav label="Search" variant="groups" width="session">
            <NavTools>
              <NavSearch label="Search sessions" placeholder="Search sessions" clearLabel="Clear search" value={value()} onInput={setValue} />
            </NavTools>
            <NavResults label="Results">
              <SearchResult
                title="Sidebar for many sessions"
                titleRanges={[[0, 7]]}
                snippet="The walrus module reads the config before the tunnel starts."
                snippetRanges={[[4, 10]]}
                meta="molly · 7 hours ago"
                onClick={() => {}}
              />
              <SearchResult
                title="Tunnel on network switch"
                snippet="Pin the walrus section to the top of the sidebar."
                snippetRanges={[[8, 14]]}
                meta="sota-client · Archived"
                dim
                onClick={() => {}}
              />
            </NavResults>
          </SideNav>
        </div>
        <div style={{ ...room, height: "auto", padding: "8px" }}>
          <NavNote quiet="empty">Nothing found for “zzyzx”.</NavNote>
          <NavNote quiet="building">Reading history: 40%. Results so far.</NavNote>
          <NavNote quiet="warn" tone="warn">
            Search is off on this server.
          </NavNote>
        </div>
      </div>
    </Block>
  )
}

function Selection() {
  return (
    <Block title="Selection bar" note="Under the list in select mode: how many are chosen and what the choice can do.">
      <div style={{ ...room, height: "auto", padding: "8px" }}>
        <SelectionBar quiet="bar" label="Selected sessions" count="3 sessions selected">
          <Button size="sm">Pin</Button>
          <Button size="sm">Move</Button>
          <Button size="sm">Archive</Button>
          <Button size="sm" variant="ghost">
            Done
          </Button>
        </SelectionBar>
        <SelectionBar quiet="bar-empty" label="Selected sessions" count="Choose sessions">
          <Button size="sm" disabled>
            Pin
          </Button>
          <Button size="sm" variant="ghost">
            Done
          </Button>
        </SelectionBar>
      </div>
    </Block>
  )
}

function Scroll() {
  return (
    <Block title="Scrolling list" note="The list scrolls inside the sidebar; the tools row and the bar stay.">
      <div style={room}>
        <SideNav label="Scroll" variant="groups" width="session">
          <NavTools>
            <NavSearch label="Search sessions" placeholder="Search sessions" clearLabel="Clear search" value="" onInput={() => {}} />
          </NavTools>
          <NavScroll>
            {Array.from({ length: 30 }, (_, index) => (
              <SessionItem leading={<StatusDot tone="none" />}>Session number {index + 1}</SessionItem>
            ))}
          </NavScroll>
        </SideNav>
      </div>
    </Block>
  )
}

export const Components = {
  render: () => {
    const theme = useTheme()

    createEffect(() => theme.themeId() !== "quiet" && theme.setTheme("quiet"))

    return (
      <Show when={theme.themeId() === "quiet"}>
        <div class="q-root" data-th={theme.mode()} data-screen="home" data-quiet="root" style={{ height: "auto", overflow: "visible", "min-height": "100vh" }}>
          <main class="qk-page" style={{ display: "flex", "flex-direction": "column", gap: "40px", padding: "32px" }}>
            <Rows />
            <Sections />
            <Search />
            <Selection />
            <Scroll />
          </main>
        </div>
      </Show>
    )
  },
}
