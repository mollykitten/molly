import { Schema } from "effect"
import type { JSX } from "solid-js"
import type { ComposerModel } from "@/composer/model"
import type { PromptProjectController, PromptProjectControls } from "@/new-session/project/selector"
import { ServerConnection, useServers } from "@/runtime/server/registry"
import { useLanguage } from "@/runtime/i18n/language"
import { Persistence } from "@/runtime/persistence/schema"
import { QuietLocation } from "@/quiet/location/place"
import { quietPlaceModel, type OpenRequest, type QuietPlaceInput } from "@/quiet/location/adapter"
import { useSettingsSurface } from "@/settings/surface"
import { requestProjectSettings } from "@/quiet/projects/open"
import type { NewSessionWorkspaceController } from "./workspace/controller"
import { QuietNewSession } from "./quiet/screen"

export const WorkspaceOnboardingSchema = Persistence.struct({
  used: Schema.Boolean,
})

type NewSessionViewProps = {
  composer: ComposerModel
  /** The branch name typed for a new worktree; empty means "from the task". */
  newBranch: () => string
  setNewBranch: (name: string) => void
  /** The project settings of the draft's project; absent in a lab without a server. `open` is added here. */
  settings?: Omit<NonNullable<QuietPlaceInput["settings"]>, "open"> & { projectID: () => string | undefined }
  project: PromptProjectController
  /** Where the draft can move: the projects, the folder dialog, the draft's server. */
  controls: () => PromptProjectControls
  /** The draft's folder. */
  directory: () => string
  workspace: NewSessionWorkspaceController
  /** A pending ask from the project search key to open the place popover. */
  openRequest?: OpenRequest
  /** What the server has to ask before work starts on it; absent in a lab without a server. */
  notice?: JSX.Element
}

// molly: the start screen is molly's own (new-session/quiet). Where the session runs is one chip: the project, the folder
// and the worktree are chosen in its popover, with what the session takes of the project's settings.
export function NewSessionView(props: NewSessionViewProps) {
  const settings = useSettingsSurface()
  const language = useLanguage()
  const servers = useServers()

  const place = quietPlaceModel({
    get project() {
      return props.project.selected()
    },
    projects: props.project.projects,
    get server() {
      return props.controls().server
    },
    directory: props.directory,
    workspace: props.workspace,
    newBranch: props.newBranch,
    setNewBranch: props.setNewBranch,
    // SAFETY: the place model asks only for keys of the app's dictionary (`quiet.place.*`, `quiet.projects.*`).
    t: (key, params) => language.t(key as Parameters<typeof language.t>[0], params),
    // SAFETY: as above; the plural keys it asks for have their `.one` and `.other` forms.
    plural: (key, count) => language.plural(key as Parameters<typeof language.plural>[0], count),
    moveTo: (directory, server, workspace) => props.controls().select(directory, server, workspace),
    browse: () => props.controls().add(language.t("command.project.open"), props.controls().server),
    get elsewhere() {
      const controls = props.controls()

      return (controls.servers ?? [])
        .filter((server) => server.key !== controls.server)
        .map((server) => ({
          key: server.key,
          name: server.name,
          current: server.kind === "current",
          browse: () => controls.add(language.t("command.project.open"), server.key),
        }))
    },
    get remote() {
      const connection = servers.list.find((item) => ServerConnection.key(item) === props.controls().server)

      return connection && servers.tag(connection)
    },
    worktrees: () => {
      const project = props.project.selected()

      return !!project?.id && project.vcs === "git"
    },
    settings: props.settings && {
      ...props.settings,
      open: () => {
        const projectID = props.settings?.projectID()

        if (projectID) requestProjectSettings(projectID)
        settings.open("projects")
      },
    },
    onDone: props.composer.restoreFocus,
    openRequest: props.openRequest,
  })

  return (
    <QuietNewSession
      composer={props.composer}
      notice={props.notice}
      connectModel={() => settings.open("providers")}
      location={() => <QuietLocation place={place} />}
    />
  )
}
