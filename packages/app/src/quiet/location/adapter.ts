import { displayName } from "@opencode/ui/project-avatar"
import type { PromptProject } from "@/new-session/project/selector"
import type { NewSessionWorkspaceController } from "@/new-session/workspace/controller"
import { checkBranchName, directoryLabel, type BranchNameProblem } from "@/new-session/workspace/plan"
import { createSignal } from "solid-js"
import type { MollyEnvironments } from "@opencode/schema/molly-environments"
import { chosen, fromDraft, rows, suggestedName, worktreeLine } from "@/quiet/environments/picker"
import { failure } from "@/quiet/environments/deps"
import type { QuietEnvironmentsModel, QuietLocationModel, QuietPlaceMode, QuietPlaceModel } from "./model"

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
  /** The saved environments, when the server answers for them. */
  environment?: {
    list: () => MollyEnvironments.List | undefined
    /** The id of the chosen one, or `local`. */
    selected: () => string
    select: (id: string) => void
    /** The worktrees of the chosen environment are skipped for this session only. */
    withoutWorktrees: () => boolean
    setWithoutWorktrees: (skip: boolean) => void
    reload: () => void
    /** Saves an environment and chooses it. Rejects with the server's own words. */
    save: (input: MollyEnvironments.EnvironmentInput) => Promise<void>
    manage: () => void
  }
}): QuietLocationModel {
  const { workspace, t } = input
  const value = () => workspace.selection.value()
  const mode = () => modeOf(value())
  const branch = () => workspace.bar.checkout()?.branch
  const problem = () => branchProblem(input.newBranch())

  const env = input.environment
  const active = () => (env ? chosen(env.list(), env.selected()) : undefined)
  const [saving, setSaving] = createSignal(false)
  const [saveError, setSaveError] = createSignal<string>()

  const labels = () => ({
    worktree: t("quiet.env.hint.worktree"),
    local: t("quiet.env.hint.local"),
    folders: (count: number) => t(count === 1 ? "quiet.env.folders.one" : "quiet.env.folders.many", { count }),
  })

  const environments: QuietEnvironmentsModel | undefined = env
    ? {
        title: t("quiet.env.title"),
        get rows() {
          return rows({
            list: env.list(),
            selected: env.selected(),
            local: { name: t("quiet.env.local"), hint: displayName(input.project) },
            labels: labels(),
          })
        },
        onSelect: env.select,
        get summary() {
          const current = active()

          return current
            ? [current.target.cwd, ...current.target.additionalFolders].map((path) => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1)).join(", ")
            : undefined
        },
        get hasWorktree() {
          const current = active()

          return (
            !!current &&
            !env.withoutWorktrees() &&
            (current.settings.worktree || Object.values(current.target.folderSettings).some((item) => item.worktree === true))
          )
        },
        get worktree() {
          const current = active()
          const line = current
            ? worktreeLine(current, {
                from: (base) => t("quiet.env.worktree.from", { base }),
                current: t("quiet.env.worktree.current"),
                extras: t("quiet.env.worktree.extras"),
              })
            : undefined
          if (!line) return undefined
          const skipped = env.withoutWorktrees()

          return {
            label: skipped ? t("quiet.env.worktree.skipped") : line,
            skipped,
            toggle: skipped ? t("quiet.env.worktree.use") : t("quiet.env.worktree.skip"),
            onToggle: () => env.setWithoutWorktrees(!skipped),
          }
        },
        save: {
          label: t("quiet.env.save"),
          namePlaceholder: t("quiet.env.save.name"),
          get suggested() {
            return suggestedName(input.project.worktree, env.list())
          },
          confirm: t("quiet.env.save.confirm"),
          cancel: t("quiet.env.save.cancel"),
          get busy() {
            return saving()
          },
          get error() {
            return saveError()
          },
          onSave: (name) => {
            setSaving(true)
            setSaveError(undefined)
            void env
              .save(fromDraft({ name, cwd: workspace.project.root(), worktree: mode() === "new", base: workspace.selection.picked() }))
              .catch((error: unknown) => setSaveError(failure(error)))
              .finally(() => setSaving(false))
          },
        },
        manage: { label: t("quiet.env.manage"), onSelect: env.manage },
        onOpen: env.reload,
      }
    : undefined

  const place: QuietPlaceModel = {
    get runIn() {
      return input.worktrees()
    },
    environments,
    get mode() {
      return active() ? "environment" : mode()
    },
    get label() {
      const current = active()

      if (current) return current.name

      return mode() === "folder"
        ? t("quiet.place.folder")
        : mode() === "new"
          ? t("quiet.place.new")
          : directoryLabel(value())
    },
    get branch() {
      if (active()) return undefined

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
      const current = active()

      // An environment names its own folder: the chip says which, and choosing a project leaves the environment.
      return current
        ? {
            name: current.target.cwd.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) ?? current.target.cwd,
            onSelect: () => {
              env?.select("local")
              input.onProjects()
            },
          }
        : { name: displayName(input.project), onSelect: input.onProjects }
    },
    get place() {
      return input.worktrees() || env ? place : undefined
    },
  }
}
