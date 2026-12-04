import { Schema } from "effect"
import { Show } from "solid-js"
import type { ComposerModel } from "@/composer/model"
import { PromptProjectAddButton, type PromptProjectController } from "@/new-session/project/selector"
import type { useNewSessionLocationDialog } from "@/new-session/location/dialog"
import { useLanguage } from "@/runtime/i18n/language"
import { Persistence } from "@/runtime/persistence/schema"
import { QuietLocation } from "@/quiet/location/place"
import { quietLocationModel } from "@/quiet/location/adapter"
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
  environment?: Omit<NonNullable<Parameters<typeof quietLocationModel>[0]["environment"]>, "manage">
  project: PromptProjectController
  workspace: NewSessionWorkspaceController
  location: ReturnType<typeof useNewSessionLocationDialog>
}

// molly: the start screen is molly's own (new-session/quiet).
export function NewSessionView(props: NewSessionViewProps) {
  const settings = useSettingsSurface()
  const language = useLanguage()

  return (
    <QuietNewSession
      composer={props.composer}
      connectModel={() => settings.open("providers")}
      location={() => (
        <Show when={props.project.selected()}>
          {(project) => (
            <QuietLocation
              model={quietLocationModel({
                project: project(),
                workspace: props.workspace,
                newBranch: props.newBranch,
                setNewBranch: props.setNewBranch,
                t: (key, params) => language.t(key as Parameters<typeof language.t>[0], params),
                onProjects: () => props.location({ project: undefined }),
                worktrees: () => !!project().id && project().vcs === "git",
                environment: props.environment && {
                  ...props.environment,
                  // SAFETY: "environments" is the key of the page the Environments settings add.
                  manage: () => settings.open("environments" as Parameters<typeof settings.open>[0]),
                },
                onDone: props.composer.restoreFocus,
              })}
            />
          )}
        </Show>
      )}
      addProject={
        <Show when={props.project.empty()}>
          <PromptProjectAddButton controller={props.project} />
        </Show>
      }
    />
  )
}
