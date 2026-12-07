import { sameDirectory } from "@opencode/util/path"
import type { PromptProject } from "@/new-session/project/selector"
import type { NewSessionWorkspaceController } from "@/new-session/workspace/controller"
import { checkBranchName, directoryLabel, type BranchNameProblem } from "@/new-session/workspace/plan"
import { createMemo, createSignal } from "solid-js"
import type { MollyEnvironments } from "@opencode/schema/molly-environments"
import { chosen, fromDraft, rows, suggestedName, worktreeLine } from "@/quiet/environments/picker"
import { failure } from "@/quiet/environments/deps"
import type { QuietEnvironmentsModel, QuietPlaceMode, QuietPlaceModel } from "./model"
import { folderName, foldersLine, projectName, recentPlaces, repoOf } from "./places"

type Translate = (key: string, params?: Record<string, string | number>) => string

/** The reason `typed` is not a branch name, or nothing while it is empty (the name then comes from the task) or fine. */
export function branchProblem(typed: string): BranchNameProblem | undefined {
  if (typed.trim().length === 0) return undefined
  const checked = checkBranchName(typed)

  return checked.ok ? undefined : checked.reason
}

/** What the place chip reads and changes of the new-session workspace controller. */
/** An ask to open the place popover: `pending` until the popover `take`s it. */
export type OpenRequest = { pending: () => boolean; take: () => void }

export type PlaceWorkspace = {
  selection: Pick<NewSessionWorkspaceController["selection"], "value" | "set" | "picked" | "branch">
  project: Pick<NewSessionWorkspaceController["project"], "root" | "workspaces">
  bar: Pick<NewSessionWorkspaceController["bar"], "checkout">
  branches: NewSessionWorkspaceController["branches"]
}

export type QuietPlaceInput = {
  /** The project the draft is in; absent before there is any. */
  project?: PromptProject
  /** Every project this client can start in, used first, then by recent activity. */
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
  /** Moves the draft to a folder of a project; `workspace` is "main" or the folder the session runs in. */
  moveTo: (directory: string, server: string | undefined, workspace: string) => void
  /** Opens the system's folder dialog. */
  browse: () => void
  /** Whether the project has worktree choices: a git repository the server knows. */
  worktrees: () => boolean
  onDone: () => void
  /** A pending ask for the popover from the project search key, taken once the popover opens. */
  openRequest?: OpenRequest
  /** The saved environments, when the server answers for them. */
  environment?: {
    list: () => MollyEnvironments.List | undefined
    /** The id of the chosen one, or `local` for none. */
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
}

/** The one place chip of the start screen and its popover, from the new-session controllers. */
export function quietPlaceModel(input: QuietPlaceInput): QuietPlaceModel {
  const { workspace, t } = input
  const value = () => workspace.selection.value()
  const isWorktree = (directory: string) => workspace.project.workspaces().some((item) => sameDirectory(item, directory))

  const env = input.environment
  const active = () => (env ? chosen(env.list(), env.selected()) : undefined)

  const mode = (): QuietPlaceMode => {
    if (active()) return "environment"

    if (!input.project) return "none"
    const current = value()

    if (current === "main") return "folder"

    if (current === "create") return "new"

    return isWorktree(current) ? "existing" : "folder"
  }

  // The folder the session runs in, for the recent list's mark: the checkout, a folder inside it, or a worktree.
  const place = () => {
    const current = value()

    if (mode() === "folder") return current === "main" ? workspace.project.root() : current

    if (mode() === "existing") return current

    return undefined
  }

  const repo = (path: string) => {
    const owner = repoOf(path, input.projects())

    return owner ? projectName(owner) : undefined
  }

  const recent = createMemo(() =>
    recentPlaces({
      projects: input.projects(),
      current: place() !== undefined ? { server: input.server, directory: place()! } : undefined,
      worktreeOf: (name) => t("quiet.place.worktreeOf", { repo: name }),
    }),
  )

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
          return rows({ list: env.list(), selected: env.selected(), labels: labels(), repo })
        },
        onSelect: env.select,
        get summary() {
          const current = active()

          return current ? foldersLine(current.target, repo) : undefined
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
            return suggestedName(place() ?? input.directory(), env.list())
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
              .save(
                fromDraft({
                  name,
                  cwd: mode() === "folder" ? place()! : workspace.project.root(),
                  worktree: mode() === "new",
                  base: workspace.selection.picked(),
                }),
              )
              .catch((error: unknown) => setSaveError(failure(error)))
              .finally(() => setSaving(false))
          },
        },
        manage: { label: t("quiet.env.manage"), onSelect: env.manage },
        onOpen: env.reload,
      }
    : undefined

  const branch = () => workspace.bar.checkout()?.branch

  return {
    get runIn() {
      return !!input.project && input.worktrees()
    },
    environments,
    get mode() {
      return mode()
    },
    get label() {
      const current = active()

      if (current) return current.name

      if (!input.project) return t("quiet.place.choose")

      const selection = value()

      if (mode() === "existing") return directoryLabel(selection)

      if (mode() === "folder" && selection !== "main") return folderName(selection)

      return projectName(input.project)
    },
    get tail() {
      const current = active()

      if (current) return repo(current.target.cwd) ?? folderName(current.target.cwd)

      if (!input.project) return undefined

      if (mode() === "new") return checkBranchName(input.newBranch()).ok ? input.newBranch().trim() : t("quiet.place.newTail")

      return branch()
    },
    get recent() {
      return recent()
    },
    onRecent: (id) => {
      const row = recent().find((item) => item.id === id)

      if (!row) return
      env?.select("local")
      const target = row.worktree ?? "main"

      const here =
        !!input.project &&
        row.project.server?.key === input.project.server?.key &&
        sameDirectory(row.project.worktree, input.project.worktree) &&
        sameDirectory(input.directory(), row.project.worktree)

      if (here) workspace.selection.set(target)
      else input.moveTo(row.project.worktree, row.project.server?.key, target)
    },
    onBrowse: input.browse,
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
      recent: t("quiet.place.recent"),
      search: t("quiet.place.search"),
      searchEmpty: t("quiet.place.searchEmpty"),
      browse: t("quiet.place.browse"),
      worktree: t("quiet.place.worktree"),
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
    onNew: () => {
      env?.select("local")
      workspace.selection.set("create")
    },
    onExisting: (id) => {
      env?.select("local")
      workspace.selection.set(id)
    },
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
