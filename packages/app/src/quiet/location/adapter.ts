import { displayName } from "@opencode/ui/project-avatar"
import type { PromptProject } from "@/new-session/project/selector"
import type { NewSessionWorkspaceController } from "@/new-session/workspace/controller"
import { checkBranchName, directoryLabel, type BranchNameProblem } from "@/new-session/workspace/plan"
import type { QuietLocationModel, QuietPlaceMode, QuietPlaceModel } from "./model"

type Translate = (key: string, params?: Record<string, string | number>) => string

const modeOf = (value: string): QuietPlaceMode =>
  value === "main" ? "folder" : value === "create" ? "new" : "existing"

/** The reason `typed` is not a branch name, or nothing while it is empty (the name then comes from the task) or fine. */
export function branchProblem(typed: string): BranchNameProblem | undefined {
  if (typed.trim().length === 0) return undefined
  const checked = checkBranchName(typed)

  return checked.ok ? undefined : checked.reason
}

/**
 * The project chip and place chip of the start screen, from the new-session workspace controller. `place` is absent for a
 * project that is not a git repository (`onWorktree` is then undefined: nothing to choose).
 */
export function quietLocationModel(input: {
  project: PromptProject
  workspace: NewSessionWorkspaceController
  /** The branch name typed for a new worktree. */
  newBranch: () => string
  setNewBranch: (name: string) => void
  t: Translate
  onProjects: () => void
  /** Whether the project has places to choose from: a git repository the server knows. */
  worktrees: () => boolean
  onDone: () => void
}): QuietLocationModel {
  const { workspace, t } = input
  const value = () => workspace.selection.value()
  const mode = () => modeOf(value())
  const branch = () => workspace.bar.checkout()?.branch
  const problem = () => branchProblem(input.newBranch())

  const place: QuietPlaceModel = {
    get mode() {
      return mode()
    },
    get label() {
      return mode() === "folder"
        ? t("quiet.place.folder")
        : mode() === "new"
          ? t("quiet.place.new")
          : directoryLabel(value())
    },
    get branch() {
      if (mode() === "new") return checkBranchName(input.newBranch()).ok ? input.newBranch().trim() : undefined

      return branch()
    },
    get folderBranch() {
      return mode() === "folder" ? branch() : undefined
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
        selected: value() === directory,
      }))
    },
    copy: {
      title: t("quiet.place.title"),
      trigger: t("quiet.place.trigger"),
      folder: t("quiet.place.folder"),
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
        const reason = problem()

        return reason ? t(`quiet.place.problem.${reason}`) : undefined
      },
    },
    onFolder: () => workspace.selection.set("main"),
    onNew: () => workspace.selection.set("create"),
    onExisting: (id) => workspace.selection.set(id),
    onNewBranch: input.setNewBranch,
    branches: (search, signal) => workspace.branches(search, signal),
    onBase: (next) => workspace.selection.branch(next),
    onDone: input.onDone,
  }

  return {
    get project() {
      return { name: displayName(input.project), onSelect: input.onProjects }
    },
    get place() {
      return input.worktrees() ? place : undefined
    },
  }
}
