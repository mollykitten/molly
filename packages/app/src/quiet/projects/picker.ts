import { sameDirectory } from "@opencode/util/path"
import type { ProjectStart } from "@/new-session/machine"
import type { List, ProjectSettings } from "./client"

// The project part of the start screen's place popover, as view data: what a project row says about its settings, what the
// draft keeps of them (the worktree default, the extra folders it does not leave out, the model and effort), what "Save as
// project settings" saves, and what a start with extra folders needs. No component here; `quiet/location` draws it.

/** The saved settings of a project, or nothing for one that starts with the defaults. */
export const settingsOf = (list: List | undefined, projectID: string | undefined): ProjectSettings | undefined =>
  projectID ? list?.projects.find((entry) => entry.projectID === projectID)?.settings : undefined

/** "+2 folders", "worktree": what a project's settings add to a session, for its row. Nothing for one without settings. */
export function badges(settings: ProjectSettings | undefined, labels: { worktree: string; folders: (count: number) => string }): string[] {
  if (!settings) return []
  const extra = settings.additionalFolders.length

  return [...(extra > 0 ? [labels.folders(extra)] : []), ...(settings.worktree ? [labels.worktree] : [])]
}

/** Whether a session in the project starts in a new worktree unless the person says otherwise: its settings, else the defaults. */
export function wantsWorktree(list: List | undefined, projectID: string | undefined): boolean {
  return settingsOf(list, projectID)?.worktree ?? list?.defaults.worktree ?? false
}

/** The model and effort a new draft in the project takes: its settings', else the defaults'. */
export function modelOf(list: List | undefined, projectID: string | undefined) {
  const settings = settingsOf(list, projectID)

  if (settings?.model) return { model: settings.model, variant: settings.variant }

  return { model: list?.defaults.model, variant: list?.defaults.model ? list.defaults.variant : undefined }
}

/** The extra folders the session keeps: the project's, less the ones left out. */
export function keptFolders(settings: ProjectSettings | undefined, removed: readonly string[]): string[] {
  return (settings?.additionalFolders ?? []).filter((path) => !removed.some((item) => sameDirectory(item, path)))
}

/**
 * What "Save as project settings" saves: the folders the draft keeps (each with its own settings), the worktree choice and
 * its base. The model and effort the project had stay: the popover does not choose them.
 */
export function draftSettings(input: { current?: ProjectSettings; kept: readonly string[]; worktree: boolean; base?: string }): ProjectSettings {
  const folderSettings = Object.fromEntries(
    input.kept.flatMap((path) => {
      const entry = input.current?.folderSettings[path]

      return entry ? [[path, { ...entry }]] : []
    }),
  )

  const settings: Mutable<ProjectSettings> = { additionalFolders: [...input.kept], folderSettings, worktree: input.worktree }

  if (input.base) settings.branch = input.base

  if (input.current?.model) settings.model = { ...input.current.model }

  if (input.current?.variant) settings.variant = input.current.variant

  return settings
}

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] }

/**
 * The start of a session that keeps extra folders, or nothing when it keeps none (the plain folder or worktree start is
 * then the whole story). `main` is where the session runs, or the checkout its new worktree is made from.
 */
export function projectStart(input: {
  settings: ProjectSettings | undefined
  removed: readonly string[]
  main: ProjectStart["main"]
  prefix: string
  typed?: string
  task: string
}): ProjectStart | undefined {
  const kept = keptFolders(input.settings, input.removed)

  if (kept.length === 0) return undefined

  return {
    main: input.main,
    additionalFolders: kept,
    folderSettings: Object.fromEntries(kept.flatMap((path) => (input.settings?.folderSettings[path] ? [[path, input.settings.folderSettings[path]!]] : []))),
    prefix: input.prefix,
    typed: input.typed,
    task: input.task,
  }
}