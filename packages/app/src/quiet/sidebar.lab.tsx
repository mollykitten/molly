import { createSidebarFixture, type SidebarFixtureOptions } from "./fixture/sidebar"
import { Frame } from "./fixture/frame"
import { sessionTitle } from "./fixture/session"

// The sidebar of a person with many sessions, on 62 made-up ones: pins and two sections above the projects, unread marks, every
// status dot, a search that finds words in titles and transcripts, and select mode with its bar. The same `arrange` the app uses
// builds the groups; the actions work on local signals, so the rows, the menus, the folds and the search can be tried here.
// `?globals=theme:dark|light` picks the scheme. Screenshots of these states are in the sidebar's pull request.

export default {
  title: "Quiet/Sidebar",
  id: "quiet-sidebar",
  parameters: { layout: "fullscreen" },
}

function Screen(props: SidebarFixtureOptions) {
  const sidebar = createSidebarFixture(props)

  return (
    <Frame
      screen="session"
      topbar={{ type: "title", text: sessionTitle }}
      nav={sidebar.nav()}
      actions={sidebar.actions}
    >
      <div />
    </Frame>
  )
}

/** The same 62 sessions as the list was before: a group per project and nothing else. For comparison. */
export const Before = { render: () => <Screen legacy /> }

/** 62 sessions: pins on top, two sections (one folded), then each project with its first eight rows. */
export const Many = { render: () => <Screen /> }

/** A search over titles and transcripts: the words are marked in the title and in the line they were found in. An archived hit
 * is quieter and offers "Unarchive" on hover and focus. */
export const Search = { render: () => <Screen query="walrus" /> }

/** A search that finds nothing. */
export const SearchEmpty = { render: () => <Screen query="zzyzx" /> }

/** The index is still reading history: results so far, and how far it got. */
export const SearchBuilding = { render: () => <Screen query="sidebar" searchStatus="building" progress={0.4} /> }

/** This server has no search index. */
export const SearchOff = { render: () => <Screen query="walrus" searchStatus="off" /> }

/** Select mode: boxes where the dots were, and the bar of what the chosen sessions can do. */
export const Selecting = { render: () => <Screen selecting selected={["s0", "s4", "s8"]} /> }

/** The Archive section open under the projects: muted rows, newest archived first, each one's menu brings it back. */
export const Archive = { render: () => <Screen archiveOpen /> }

/** Every project folded, the Later section folded: the whole list is a screenful of headings. */
export const Folded = {
  render: () => <Screen folded={["pinned", "local\nmolly", "local\nacme-kit", "local\nacme-core", "local\nacme-app"]} />,
}
