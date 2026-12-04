import { MollyEnvironments } from "@opencode/schema/molly-environments"
import type { Environment, EnvironmentInput, ImportResult, List, Local, Preset, Settings } from "./client"

// View models of Settings → Environments. Pure: they take the server's answer and what the form holds and return what the
// page draws or sends, so the same markup runs on the server (`data.ts`) and on the Lab's fixtures, and the rules below
// are tested without a screen.

/* ---------------------------------------------------------------- the list */

/** One line of the list: a stored environment, or the built-in Local (first, `cwd` absent: it runs in the project's folder). */
export type EnvironmentRow = {
  id: string
  name: string
  builtin: boolean
  cwd?: string
  extra: number
  worktree: boolean
}

/** Local first, then the environments in the order the server gave (last used first). */
export function environmentRows(list: List): EnvironmentRow[] {
  return [
    { id: list.local.id, name: list.local.name, builtin: true, extra: 0, worktree: list.local.settings.worktree },
    ...list.environments.map((item) => ({
      id: item.id,
      name: item.name,
      builtin: false,
      cwd: item.target.cwd,
      extra: item.target.additionalFolders.length,
      worktree: item.settings.worktree,
    })),
  ]
}

/** The words of a summary line; the page fills them from i18n. */
export type SummaryLabels = {
  /** What Local says where a folder would be. */
  projectFolder: string
  folders: (count: number) => string
  worktree: string
  direct: string
}

/** "cwd · +N folders · Worktree" (or "Local" as the last part when the session runs in the folder itself). */
export function summaryLine(input: { cwd?: string; extra: number; worktree: boolean }, labels: SummaryLabels): string {
  const parts = [input.cwd ?? labels.projectFolder]

  if (input.extra > 0) parts.push(labels.folders(input.extra))
  parts.push(input.worktree ? labels.worktree : labels.direct)

  return parts.join(" · ")
}

export const rowSummary = (row: EnvironmentRow, labels: SummaryLabels) => summaryLine(row, labels)

export const presetSummary = (preset: Preset, labels: SummaryLabels) =>
  summaryLine({ cwd: preset.cwd, extra: preset.additionalFolders.length, worktree: preset.worktree }, labels)

/**
 * "<name> copy", then "<name> copy 2", ...: the first the others do not have. The server compares names without regard to
 * case, and "Local" is taken by the built-in one, so both count.
 */
export function copyName(name: string, taken: Iterable<string>): string {
  const used = new Set([MollyEnvironments.LOCAL_NAME, ...taken].map((item) => item.toLowerCase()))
  const base = `${name} copy`

  if (!used.has(base.toLowerCase())) return base

  for (let suffix = 2; suffix < 1000; suffix++) {
    const candidate = `${base} ${suffix}`

    if (!used.has(candidate.toLowerCase())) return candidate
  }

  return `${base} ${Date.now()}`
}

/** What saving a copy sends: the same folders and settings, no id (the server makes a new one), a free name. */
export function duplicateOf(environment: Environment, list: List): EnvironmentInput {
  return {
    name: copyName(environment.name, list.environments.map((item) => item.name)),
    target: {
      kind: "local",
      cwd: environment.target.cwd,
      additionalFolders: [...environment.target.additionalFolders],
      folderSettings: Object.fromEntries(Object.entries(environment.target.folderSettings).map(([path, item]) => [path, { ...item }])),
    },
    settings: { ...environment.settings },
  }
}

/* ------------------------------------------------------------------ models */

/** A model the editor offers: `value` is `provider/id`, `variants` are its efforts (the model's variants). */
export type ModelChoice = { value: string; label: string; variants: readonly string[] }

export const modelValue = (ref: MollyEnvironments.ModelRef) => `${ref.providerID}/${ref.id}`

/** `provider/id`, cut at the first slash: a model id may hold more (`openrouter/z-ai/glm-5.3`). */
export function modelRef(value: string): MollyEnvironments.ModelRef | undefined {
  const at = value.indexOf("/")

  return at > 0 && at < value.length - 1 ? { providerID: value.slice(0, at), id: value.slice(at + 1) } : undefined
}

type Mutable<T> = { -readonly [Key in keyof T]: T[Key] }

/** The connected models as choices, each with the names of its variants. */
export function modelChoices(
  models: readonly { readonly provider: { readonly id: string }; readonly id: string; readonly variants?: object }[],
): ModelChoice[] {
  return models.map((item) => {
    const value = `${item.provider.id}/${item.id}`

    return { value, label: value, variants: Object.keys(item.variants ?? {}) }
  })
}

/* ------------------------------------------------------------------ editor */

export type FolderForm = { path: string; worktree: boolean; branch: string }

/** What the editor holds. `local` is the built-in Local: no name, no folders, only the settings. */
export type EditorForm = {
  id?: string
  local: boolean
  name: string
  main: FolderForm
  extra: FolderForm[]
  /** `provider/id`, or null for the agent's own. */
  model: string | null
  /** The model's effort, or null for the default. */
  variant: string | null
  /** Not edited here, but kept: saving must not erase what another tool wrote. */
  agent?: string
}

const folder = (path: string, settings?: { worktree?: boolean; branch?: string }): FolderForm => ({
  path,
  worktree: settings?.worktree === true,
  branch: settings?.branch ?? "",
})

export function blankForm(): EditorForm {
  return { local: false, name: "", main: folder(""), extra: [], model: null, variant: null }
}

/** The model, the effort and the agent a form keeps from the settings it was made of. */
function withPicked(form: EditorForm, settings: Settings): EditorForm {
  form.model = settings.model ? modelValue(settings.model) : null
  form.variant = settings.variant ?? null

  if (settings.agent) form.agent = settings.agent

  return form
}

export function formFromEnvironment(environment: Environment): EditorForm {
  const { target, settings } = environment

  return withPicked(
    {
      id: environment.id,
      local: false,
      name: environment.name,
      main: folder(target.cwd, settings),
      extra: target.additionalFolders.map((path) => folder(path, target.folderSettings[path])),
      model: null,
      variant: null,
    },
    settings,
  )
}

export function formFromLocal(local: Local): EditorForm {
  return withPicked(
    { id: local.id, local: true, name: local.name, main: folder("", local.settings), extra: [], model: null, variant: null },
    local.settings,
  )
}

/** The settings the form describes: the main folder's worktree and base branch are the environment's own settings. */
export function settingsFromForm(form: EditorForm): Settings {
  const model = form.model ? modelRef(form.model) : undefined
  const branch = form.main.worktree ? form.main.branch.trim() : ""
  const settings: Mutable<Settings> = { worktree: form.main.worktree }

  if (model) settings.model = model

  if (form.agent) settings.agent = form.agent

  if (form.variant) settings.variant = form.variant

  if (branch) settings.branch = branch

  return settings
}

/** What Save sends. An existing environment keeps its `id`, a new one has none. */
export function inputFromForm(form: EditorForm): EnvironmentInput {
  const paths: string[] = []
  const folderSettings: Record<string, MollyEnvironments.FolderSettings> = {}

  for (const item of form.extra) {
    const path = item.path.trim()
    const branch = item.branch.trim()

    paths.push(path)

    if (!item.worktree) continue

    folderSettings[path] = branch ? { worktree: true, branch } : { worktree: true }
  }

  const input: Mutable<EnvironmentInput> = {
    name: form.name.trim(),
    target: { kind: "local", cwd: form.main.path.trim(), additionalFolders: paths, folderSettings },
    settings: settingsFromForm(form),
  }

  if (form.id) input.id = form.id

  return input
}

/** Another model: the effort stays only if the new model has it. */
export function withModel(form: EditorForm, model: string | null, choices: readonly ModelChoice[]): EditorForm {
  const variants = model ? (choices.find((item) => item.value === model)?.variants ?? []) : []

  return { ...form, model, variant: form.variant && variants.includes(form.variant) ? form.variant : null }
}

export type Problem =
  | { kind: "name" }
  | { kind: "folder" }
  | { kind: "branch"; /** `main`, or the index of the extra folder. */ folder: "main" | number; branch: string; reason: MollyEnvironments.BranchNameProblem }

/**
 * The first thing wrong with the form, for instant feedback only: the server decides (git repositories, folders inside one
 * another, taken names). An empty branch is fine (the current branch); one is checked only where a worktree will use it.
 */
export function checkForm(form: EditorForm): Problem | undefined {
  if (!form.local && form.name.trim() === "") return { kind: "name" }

  if (!form.local && form.main.path.trim() === "") return { kind: "folder" }

  if (!form.local && form.extra.some((item) => item.path.trim() === "")) return { kind: "folder" }

  const branches: { folder: "main" | number; item: FolderForm }[] = [
    { folder: "main", item: form.main },
    ...form.extra.map((item, index) => ({ folder: index, item })),
  ]

  for (const { folder, item } of branches) {
    const branch = item.branch.trim()

    if (!item.worktree || branch === "") continue

    const checked = MollyEnvironments.checkBranchName(branch)

    if (!checked.ok) return { kind: "branch", folder, branch, reason: checked.reason }
  }

  return undefined
}

/* ------------------------------------------------------------------ import */

/** A preset that would not import as it is says why in `problem`; the others can be ticked. */
export const importable = (preset: Preset) => !preset.problem

/**
 * Nothing starts ticked: an imported environment's folders become writable for the agent, so each import is a choice the
 * person makes after looking at the folders in the row.
 */
export const initialSelection = (_presets: readonly Preset[]): Set<string> => new Set()

export function toggled(selection: ReadonlySet<string>, preset: Preset): Set<string> {
  const next = new Set(selection)

  if (!importable(preset)) return next

  if (next.has(preset.key)) next.delete(preset.key)
  else next.add(preset.key)

  return next
}

/** The ticked keys in the order the presets are listed, never one that cannot be imported. */
export const selectedKeys = (presets: readonly Preset[], selection: ReadonlySet<string>): string[] =>
  presets.flatMap((preset) => (importable(preset) && selection.has(preset.key) ? [preset.key] : []))

/** How many were imported, and what was left out with the reason. */
export function importOutcome(result: ImportResult) {
  return { imported: result.imported.length, skipped: result.skipped.map(({ name, reason }) => ({ name, reason })) }
}
