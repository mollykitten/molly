import { createSignal } from "solid-js"
import { Frame } from "./fixture/frame"
import type { List, ProjectSettings } from "./projects/client"
import { QuietProjects, noProjectsActions, type Mode, type ProjectsActions } from "./projects/page"
import { damagedList, emptyList, known, list, models, projectsNav } from "./projects/fixture"
import { formFromRow, projectRows } from "./projects/view"

// Settings → Projects on invented content: no server, the real components. `?globals=theme:dark|light` picks the scheme.
// The states without a click are what `quiet-fidelity/shots-worktrees.mjs` photographs (projects-list, -editor).

export default {
  title: "Quiet/Settings Projects",
  id: "quiet-settings-projects",
  parameters: { layout: "fullscreen" },
}

const topbar = { type: "title", text: "Settings", suffix: "Projects" } as const

function Page(props: { list: List; initial?: Mode; actions?: ProjectsActions; canPick?: boolean }) {
  return (
    <Frame screen="settings" page="projects" topbar={topbar} nav={projectsNav}>
      <QuietProjects
        list={props.list}
        known={known}
        models={models}
        canPick={props.canPick ?? true}
        initial={props.initial}
        actions={props.actions ?? noProjectsActions}
      />
    </Frame>
  )
}

// What the system's folder dialog would answer, one after the other.
const FOLDERS = ["~/dev/acme-proxy", "~/dev/molly-docs", "~/dev/kitten-infra", "~/dev/acme-kit-server"]

const editorOf = (projectID: string, from: List = list): Mode => ({
  type: "edit",
  form: formFromRow(projectRows(from, known).find((row) => row.projectID === projectID)!, from.defaults),
})

/** Two projects with settings, the latest first, and one that starts with the defaults. */
export const ProjectsList = {
  render: () => <Page list={list} />,
}

/** Nothing saved yet: every project starts with the defaults. */
export const ProjectsEmpty = {
  render: () => <Page list={emptyList} />,
}

/** The file cannot be read: its own message, and every button that writes is off. */
export const ProjectsDamaged = {
  render: () => <Page list={damagedList} />,
}

/** A project with two extra folders (one in a worktree of its own base), a model and an effort. */
export const ProjectsEditor = {
  render: () => <Page list={list} initial={editorOf("prj-acme-kit")} />,
}

/** A project without settings: the editor starts from the defaults. */
export const ProjectsDefaults = {
  render: () => <Page list={list} initial={editorOf("prj-notes")} />,
}

/** The page on a memory instead of a server: save and reset change the list, as the server would answer. */
export const ProjectsInteractive = {
  render: () => {
    const [current, setCurrent] = createSignal<List>(list)
    let picked = 0

    const store = (projectID: string, settings: ProjectSettings | undefined) => {
      const others = current().projects.filter((entry) => entry.projectID !== projectID)
      const directory = known.find((item) => item.projectID === projectID)?.directory ?? ""

      setCurrent({ ...current(), projects: settings ? [{ projectID, directory, settings }, ...others] : others })
    }

    const actions: ProjectsActions = {
      ...noProjectsActions,
      save: async (projectID, settings) => store(projectID, settings),
      reset: async (projectID) => store(projectID, undefined),
      pickFolder: async () => FOLDERS[picked++ % FOLDERS.length],
    }

    return <Page list={current()} actions={actions} />
  },
}

/** Without the system's folder dialog (the web build) a path is typed. */
export const ProjectsTypedPaths = {
  render: () => <Page list={list} canPick={false} initial={editorOf("prj-acme-kit")} />,
}