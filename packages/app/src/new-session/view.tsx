import { Schema } from "effect"
import type { ComposerModel } from "@/composer/model"
import type { PromptProjectController, PromptProjectControls } from "@/new-session/project/selector"
import { useLanguage } from "@/runtime/i18n/language"
import { Persistence } from "@/runtime/persistence/schema"
import { QuietLocation } from "@/quiet/location/place"
import { quietPlaceModel, type OpenRequest, type QuietPlaceInput } from "@/quiet/location/adapter"
import { useSettingsSurface } from "@/settings/surface"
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
  /** The saved environments (the picker); absent in a lab without a server. `manage` is added here. */
  environment?: Omit<NonNullable<QuietPlaceInput["environment"]>, "manage">
  project: PromptProjectController
  /** Where the draft can move: the projects, the folder dialog, the draft's server. */
  controls: () => PromptProjectControls
  /** The draft's folder. */
  directory: () => string
  workspace: NewSessionWorkspaceController
  /** A pending ask from the project search key to open the place popover. */
  openRequest?: OpenRequest
}

// molly: the start screen is molly's own (new-session/quiet). Where the session runs is one chip: the folder, the
// worktree and the saved environment are chosen in its popover, and the project follows from the folder.
export function NewSessionView(props: NewSessionViewProps) {
  const settings = useSettingsSurface()
  const language = useLanguage()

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
    t: (key, params) => language.t(key as Parameters<typeof language.t>[0], params),
    moveTo: (directory, server, workspace) => props.controls().select(directory, server, workspace),
    browse: () => props.controls().add(language.t("command.project.open"), props.controls().server),
    worktrees: () => {
      const project = props.project.selected()

      return !!project?.id && project.vcs === "git"
    },
    environment: props.environment && {
      ...props.environment,
      // SAFETY: "environments" is the key of the page the Environments settings add.
      manage: () => settings.open("environments" as Parameters<typeof settings.open>[0]),
    },
    onDone: props.composer.restoreFocus,
    openRequest: props.openRequest,
  })

  return <QuietNewSession composer={props.composer} connectModel={() => settings.open("providers")} location={() => <QuietLocation place={place} />} />
}
