import type { MollyEnvironments } from "@opencode/schema/molly-environments"

// The environment picker of the start screen, as view data: the rows (Local first, then the saved environments in the
// order the server gives, which is the last one used first), what each row says about itself, and the environment a
// choice stands for. No component here; `quiet/location` draws it.

export type EnvironmentRow = {
  /** `local` for the built-in one. */
  readonly id: string
  readonly name: string
  /** "Worktree", "Local" (in the folder itself) and, when there are any, "+2 folders". */
  readonly hint: string
  readonly selected: boolean
}

const basename = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path

/** "Worktree · +2 folders": how an environment starts and how many folders besides the main one it brings. */
export function hintOf(environment: Pick<MollyEnvironments.Environment, "target" | "settings">, labels: { worktree: string; local: string; folders: (count: number) => string }): string {
  const extra = environment.target.additionalFolders.length

  return [environment.settings.worktree ? labels.worktree : labels.local, ...(extra > 0 ? [labels.folders(extra)] : [])].join(" · ")
}

export function rows(input: {
  list: MollyEnvironments.List | undefined
  selected: string
  /** The built-in one's name and what it says: the project's own folder. */
  local: { name: string; hint: string }
  labels: { worktree: string; local: string; folders: (count: number) => string }
}): EnvironmentRow[] {
  const saved = (input.list?.environments ?? []).map((environment) => ({
    id: environment.id,
    name: environment.name,
    hint: hintOf(environment, input.labels),
    selected: input.selected === environment.id,
  }))

  // A choice whose environment is gone (removed in Settings, a damaged file) falls back to Local instead of staying selected.
  const known = saved.some((row) => row.selected)

  return [{ id: "local", name: input.local.name, hint: input.local.hint, selected: !known }, ...saved]
}

/** The environment a choice stands for, or nothing for Local and for one that is no longer there. */
export function chosen(list: MollyEnvironments.List | undefined, selected: string): MollyEnvironments.Environment | undefined {
  return selected === "local" ? undefined : list?.environments.find((environment) => environment.id === selected)
}

/** The environment as one draft starts it when the person skipped its worktrees: the same folders, none of them in a worktree. */
export function withoutWorktrees(environment: MollyEnvironments.Environment): MollyEnvironments.Environment {
  const folderSettings = Object.fromEntries(
    Object.entries(environment.target.folderSettings).map(([folder, entry]) => [folder, { ...entry, worktree: false }]),
  )

  return {
    ...environment,
    target: { ...environment.target, folderSettings },
    settings: { ...environment.settings, worktree: false },
  }
}

/** What the worktree line says about the environment: where its main worktree starts from, or that only extra folders get one. */
export function worktreeLine(
  environment: Pick<MollyEnvironments.Environment, "target" | "settings">,
  labels: { from: (base: string) => string; current: string; extras: string },
): string | undefined {
  if (environment.settings.worktree) return labels.from(environment.settings.branch || labels.current)
  if (Object.values(environment.target.folderSettings).some((entry) => entry.worktree === true)) return labels.extras

  return undefined
}

/** A name for an environment saved from the draft: the project's folder, numbered while a saved one has it. */
export function suggestedName(cwd: string, list: MollyEnvironments.List | undefined): string {
  const taken = new Set((list?.environments ?? []).map((environment) => environment.name.toLowerCase()))
  const base = basename(cwd)

  if (!taken.has(base.toLowerCase())) return base

  for (let n = 2; n < 100; n++) if (!taken.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`

  return base
}

/** What "Save current as environment" saves: this folder, with the worktree choice the draft has now. */
export function fromDraft(input: {
  name: string
  cwd: string
  worktree: boolean
  /** The base picked for a new worktree; absent is the current branch. */
  base?: string
}): MollyEnvironments.EnvironmentInput {
  return {
    name: input.name.trim(),
    target: { kind: "local", cwd: input.cwd, additionalFolders: [], folderSettings: {} },
    settings: { worktree: input.worktree, ...(input.base ? { branch: input.base } : {}) },
  }
}
