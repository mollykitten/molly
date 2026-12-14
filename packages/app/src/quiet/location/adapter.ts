import { sameDirectory } from "@opencode/util/path"
import type { PromptProject } from "@/new-session/project/selector"
import type { NewSessionWorkspaceController } from "@/new-session/workspace/controller"
import { checkBranchName, directoryLabel, type BranchNameProblem } from "@/new-session/workspace/plan"
import { createMemo, createSignal } from "solid-js"
import type { List, ProjectSettings } from "@/quiet/projects/client"
import { badges, draftSettings, keptFolders, settingsOf } from "@/quiet/projects/picker"
import { failure } from "@/quiet/projects/deps"
import type { QuietPlaceMode, QuietPlaceModel, QuietProjectModel } from "./model"
import { folderName, projectName, recentPlaces } from "./places"

type Translate = (key: string, params?: Record<string, string | number>) => string

type Plural = (key: string, count: number) => string

/** The reason `typed` is not a branch name, or nothing while it is empty (the name then comes from the task) or fine. */
export function branchProblem(typed: string): BranchNameProblem | undefined {
  if (typed.trim().length === 0) return undefined
  const checked = checkBranchName(typed)

  return checked.ok ? undefined : checked.reason
}

/** An ask to open the place popover: `pending` until the popover `take`s it. */
export type OpenRequest = { pending: () => boolean; take: () => void }

/** What the place chip reads and changes of the new-session workspace controller. */
export type PlaceWorkspace = {
  selection: Pick<NewSessionWorkspaceController["selection"], "value" | "set" | "picked" | "branch">
  project: Pick<NewSessionWorkspaceController["project"], "root" | "workspaces">
  bar: Pick<NewSessionWorkspaceController["bar"], "checkout">
  branches: NewSessionWorkspaceController["branches"]
}

export type QuietPlaceInput = {
  /** The project the draft is in; absent before there is any. */
  project?: PromptProject
  /** Every project this client can start in. */
  projects: () => readonly PromptProject[]
  /** The draft's server, when several are listed (the projects then carry theirs). */
  server?: string
  /** The draft's folder: the project's checkout, or a folder inside it. */
  directory: () => string
  workspace: PlaceWorkspace
  /** The branch name typed for a new worktree. */
  newBranch: () => string
  setNewBranch: (name: string) => void
  t: Translate
  /** Count-sensitive copy (`language.plural`). */
  plural: Plural
  /** Moves the draft to a folder of a project; `workspace` is "main" or the folder the session runs in. */
  moveTo: (directory: string, server: string | undefined, workspace: string) => void
  /** Opens the folder dialog of the draft's server: the system's on this computer, the in-app one elsewhere. */
  browse: () => void
  /** The other ready servers, each with the way to choose a folder there. */
  elsewhere?: readonly { key: string; name: string; current: boolean; browse: () => void }[]
  /** The draft's server by name, when it is not this computer and several are listed. */
  remote?: string
  /** Whether the project has worktree choices: a git repository the server knows. */
  worktrees: () => boolean
  onDone: () => void
  /** A pending ask for the popover from the project search key, taken once the popover opens. */
  openRequest?: OpenRequest
  /** The project settings, when the server answers for them. */
  settings?: {
    list: () => List | undefined
    /** The extra folders the draft leaves out of its project's. */
    removed: () => readonly string[]
    toggle: (path: string) => void
    reload: () => void
    /** Saves the draft's project's settings. Rejects with the server's own words. */
    save: (settings: ProjectSettings) => Promise<void>
    /** Opens Settings → Projects on the draft's project. */
    open: () => void
  }
}

/** The one place chip of the start screen and its popover, from the new-session controllers. */
export function quietPlaceModel(input: QuietPlaceInput): QuietPlaceModel {
  const { workspace, t } = input
  const value = () => workspace.selection.value()
  const isWorktree = (directory: string) => workspace.project.workspaces().some((item) => sameDirectory(item, directory))

  const mode = (): QuietPlaceMode => {
    if (!input.project) return "none"
    const current = value()

    if (current === "main") return "folder"

    if (current === "create") return "new"

    return isWorktree(current) ? "existing" : "folder"
  }

  const settingsFor = (project: PromptProject) => settingsOf(input.settings?.list(), project.id)

  const marks = (project: PromptProject) =>
    badges(settingsFor(project), {
      worktree: t("quiet.projects.badge.worktree"),
      folders: (count) => input.plural("quiet.projects.badge.folders", count),
    })

  const recent = createMemo(() =>
    recentPlaces({
      projects: input.projects(),
      current: input.project ? { server: input.server, directory: input.project.worktree } : undefined,
      marks,
    }),
  )

  const current = () => (input.project ? settingsFor(input.project) : undefined)
  const kept = () => keptFolders(current(), input.settings?.removed() ?? [])

  const [saving, setSaving] = createSignal(false)
  const [saveError, setSaveError] = createSignal<string>()

  const project = (settings: NonNullable<QuietPlaceInput["settings"]>): QuietProjectModel => ({
    get foldersTitle() {
      const count = current()?.additionalFolders.length ?? 0

      return count > 0 ? input.plural("quiet.projects.badge.folders", count) : undefined
    },
    get folders() {
      return (current()?.additionalFolders ?? []).map((path) => {
        const keep = kept().some((item) => sameDirectory(item, path))

        return {
          path,
          name: folderName(path),
          kept: keep,
          toggle: keep ? t("quiet.projects.place.leaveOut") : t("quiet.projects.place.include"),
          onToggle: () => settings.toggle(path),
        }
      })
    },
    save: {
      label: t("quiet.projects.place.save"),
      get busy() {
        return saving()
      },
      get error() {
        return saveError()
      },
      onSave: () => {
        setSaving(true)
        setSaveError(undefined)
        void settings
          .save(draftSettings({ current: current(), kept: kept(), worktree: value() === "create", base: workspace.selection.picked() }))
          .catch((error: Parameters<typeof failure>[0]) => setSaveError(failure(error)))
          .finally(() => setSaving(false))
      },
    },
    settings: { label: t("quiet.projects.place.settings"), onOpen: settings.open },
    onOpen: settings.reload,
  })

  const branch = () => workspace.bar.checkout()?.branch

  const folders = () => {
    const count = kept().length

    return count > 0 ? input.plural("quiet.projects.badge.folders", count) : undefined
  }

  return {
    get runIn() {
      return !!input.project && input.worktrees()
    },
    get project() {
      return input.project && input.project.id && input.settings ? project(input.settings) : undefined
    },
    get mode() {
      return mode()
    },
    get label() {
      if (!input.project) return t("quiet.place.choose")

      const selection = value()

      if (mode() === "existing") return directoryLabel(selection)

      if (mode() === "folder" && selection !== "main") return folderName(selection)

      return projectName(input.project)
    },
    get tail() {
      if (!input.project) return undefined

      const place = mode() === "new" ? (checkBranchName(input.newBranch()).ok ? input.newBranch().trim() : t("quiet.place.newTail")) : branch()
      const parts = [input.remote, place, folders()].filter((part): part is string => !!part)

      return parts.length > 0 ? parts.join(" · ") : undefined
    },
    get recent() {
      return recent()
    },
    onRecent: (id) => {
      const row = recent().find((item) => item.id === id)

      if (!row || row.selected) return
      input.moveTo(row.project.worktree, row.project.server?.key, "main")
    },
    onBrowse: input.browse,
    get elsewhere() {
      return (input.elsewhere ?? []).map((server) => ({
        key: server.key,
        label: server.current ? t("quiet.place.browseHere") : t("quiet.place.browseOn", { name: server.name }),
        onBrowse: server.browse,
      }))
    },
    get newBranch() {
      return input.newBranch()
    },
    get base() {
      return mode() === "new" ? workspace.selection.picked() : undefined
    },
    get existing() {
      return workspace.project.workspaces().map((directory) => ({
        id: directory,
        name: directoryLabel(directory),
        selected: mode() === "existing" && value() === directory,
      }))
    },
    copy: {
      title: t("quiet.place.title"),
      trigger: t("quiet.place.trigger"),
      recent: t("quiet.projects.place.list"),
      search: t("quiet.projects.place.search"),
      searchEmpty: t("quiet.projects.place.searchEmpty"),
      browse: t("quiet.place.browse"),
      worktree: t("quiet.place.worktree"),
      folder: t("quiet.projects.place.noWorktree"),
      fresh: t("quiet.place.new"),
      existing: t("quiet.place.existing"),
      existingEmpty: t("quiet.place.existingEmpty"),
      branchLabel: t("quiet.place.branch"),
      branchPlaceholder: t("quiet.place.branchPlaceholder"),
      baseLabel: t("quiet.place.from"),
      baseCurrent: t("quiet.place.fromCurrent"),
      baseSearch: t("quiet.place.fromSearch"),
      baseEmpty: t("quiet.place.fromEmpty"),
      baseLoading: t("quiet.place.fromLoading"),
      get problem() {
        const reason = branchProblem(input.newBranch())

        return reason ? t(`quiet.place.problem.${reason}`) : undefined
      },
    },
    // The folder itself: the checkout, or the folder inside it the draft was opened in.
    onFolder: () => {
      const directory = input.directory()

      workspace.selection.set(input.project && !sameDirectory(directory, workspace.project.root()) ? directory : "main")
    },
    onNew: () => workspace.selection.set("create"),
    onExisting: (id) => workspace.selection.set(id),
    onNewBranch: input.setNewBranch,
    branches: (search, signal) => workspace.branches(search, signal),
    onBase: (next) => workspace.selection.branch(next),
    onDone: input.onDone,
    get openRequested() {
      return input.openRequest?.pending() ?? false
    },
    onOpenRequest: () => input.openRequest?.take(),
  }
}