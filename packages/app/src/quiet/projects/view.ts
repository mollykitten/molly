import { MollyProjects } from "@opencode/schema/molly-projects"
import type { Defaults, ImportResult, List, Preset, ProjectSettings } from "./client"

// View models of Settings → Projects. Pure: they take the server's answer and what the form holds and return what the page
// draws or sends, so the same markup runs on the server (`data.ts`) and on the Lab's fixtures, and the rules below are
// tested without a screen.

/* ---------------------------------------------------------------- the list */

/** A project the server knows, with settings or without. */
export type KnownProject = { projectID: string; directory: string; name?: string }

/** One line of the list: a project, and its settings when it has any. */
export type ProjectRow = KnownProject & { settings?: ProjectSettings }

const basename = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path

/** The project's name, or its folder's when it has none. */
export const rowName = (row: Pick<KnownProject, "name" | "directory">) => row.name || basename(row.directory)

/**
 * The projects with settings first, in the order the server gave (most recently active first), then the other projects
 * the server knows, by name. A project with settings the server does not list among the known ones still shows.
 */
export function projectRows(list: List, known: readonly KnownProject[]): ProjectRow[] {
  const withSettings = list.projects.map((entry) => {
    const found = known.find((item) => item.projectID === entry.projectID)

    return { projectID: entry.projectID, directory: entry.directory, name: entry.name ?? found?.name, settings: entry.settings }
  })

  const others = known
    .filter((item) => !list.projects.some((entry) => entry.projectID === item.projectID))
    .toSorted((a, b) => rowName(a).localeCompare(rowName(b), undefined, { sensitivity: "base" }))

  return [...withSettings, ...others]
}

/** The words of a summary line; the page fills them from i18n. */
export type SummaryLabels = {
  folders: (count: number) => string
  worktree: string
  direct: string
}

/** "cwd · +N folders · Worktree" (or "Local" as the last part when the session runs in the folder itself). */
export function summaryLine(input: { cwd: string; extra: number; worktree: boolean }, labels: SummaryLabels): string {
  const parts = [input.cwd]

  if (input.extra > 0) parts.push(labels.folders(input.extra))
  parts.push(input.worktree ? labels.worktree : labels.direct)

  return parts.join(" · ")
}

/** What a row says under the name: its folder, and what its settings add (or the defaults it starts with). */
export const rowSummary = (row: ProjectRow, defaults: Defaults, labels: SummaryLabels) =>
  summaryLine({ cwd: row.directory, extra: row.settings?.additionalFolders.length ?? 0, worktree: row.settings?.worktree ?? defaults.worktree }, labels)

export const presetSummary = (preset: Preset, labels: SummaryLabels) =>
  summaryLine({ cwd: preset.cwd, extra: preset.additionalFolders.length, worktree: preset.worktree }, labels)

/* ------------------------------------------------------------------ models */

/** A model the editor offers: `value` is `provider/id`, `variants` are its efforts (the model's variants). */
export type ModelChoice = { value: string; label: string; variants: readonly string[] }

export const modelValue = (ref: MollyProjects.ModelRef) => `${ref.providerID}/${ref.id}`

/** `provider/id`, cut at the first slash: a model id may hold more (`openrouter/z-ai/glm-5.3`). */
export function modelRef(value: string): MollyProjects.ModelRef | undefined {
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

/** What the editor holds: the project's name (kept by the project itself) and its settings. The main folder is not edited. */
export type EditorForm = {
  projectID: string
  /** The main folder, shown only. */
  directory: string
  name: string
  /** The name the project had when the editor opened: only a change is sent. */
  initialName: string
  /** Whether the project had settings of its own when the editor opened (Reset is offered only then). */
  saved: boolean
  main: Omit<FolderForm, "path">
  extra: FolderForm[]
  /** `provider/id`, or null for the agent's own. */
  model: string | null
  /** The model's effort, or null for the default. */
  variant: string | null
}

const folder = (path: string, settings?: { worktree?: boolean; branch?: string }): FolderForm => ({
  path,
  worktree: settings?.worktree === true,
  branch: settings?.branch ?? "",
})

/** The editor of a project: its settings, or the defaults for one that has none. */
export function formFromRow(row: ProjectRow, defaults: Defaults): EditorForm {
  const settings = row.settings

  return {
    projectID: row.projectID,
    directory: row.directory,
    name: row.name ?? "",
    initialName: row.name ?? "",
    saved: settings !== undefined,
    main: { worktree: settings?.worktree ?? defaults.worktree, branch: settings?.branch ?? "" },
    extra: (settings?.additionalFolders ?? []).map((path) => folder(path, settings?.folderSettings[path])),
    model: settings ? (settings.model ? modelValue(settings.model) : null) : defaults.model ? modelValue(defaults.model) : null,
    variant: settings ? (settings.variant ?? null) : (defaults.variant ?? null),
  }
}

/** What Save sends: the main folder's worktree and base are the project's own, each extra folder keeps its own. */
export function settingsFromForm(form: EditorForm): ProjectSettings {
  const paths: string[] = []
  const folderSettings: Record<string, MollyProjects.FolderSettings> = {}

  for (const item of form.extra) {
    const path = item.path.trim()
    const branch = item.branch.trim()

    paths.push(path)

    if (!item.worktree) continue

    folderSettings[path] = branch ? { worktree: true, branch } : { worktree: true }
  }

  const model = form.model ? modelRef(form.model) : undefined
  const branch = form.main.worktree ? form.main.branch.trim() : ""
  const settings: Mutable<ProjectSettings> = { additionalFolders: paths, folderSettings, worktree: form.main.worktree }

  if (branch) settings.branch = branch

  if (model) settings.model = model

  if (form.variant) settings.variant = form.variant

  return settings
}

/** The new name, when it changed; nothing otherwise (an empty name is not sent: the folder's name stands in). */
export function renamed(form: EditorForm): string | undefined {
  const name = form.name.trim()

  return name !== "" && name !== form.initialName.trim() ? name : undefined
}

/** Another model: the effort stays only if the new model has it. */
export function withModel(form: EditorForm, model: string | null, choices: readonly ModelChoice[]): EditorForm {
  const variants = model ? (choices.find((item) => item.value === model)?.variants ?? []) : []

  return { ...form, model, variant: form.variant && variants.includes(form.variant) ? form.variant : null }
}

export type Problem =
  | { kind: "folder" }
  | { kind: "branch"; /** `main`, or the index of the extra folder. */ folder: "main" | number; branch: string; reason: MollyProjects.BranchNameProblem }

/**
 * The first thing wrong with the form, for instant feedback only: the server decides (git repositories, folders inside one
 * another). An empty branch is fine (the current branch); one is checked only where a worktree will use it.
 */
export function checkForm(form: EditorForm): Problem | undefined {
  if (form.extra.some((item) => item.path.trim() === "")) return { kind: "folder" }

  const branches: { folder: "main" | number; item: Omit<FolderForm, "path"> }[] = [
    { folder: "main", item: form.main },
    ...form.extra.map((item, index) => ({ folder: index, item })),
  ]

  for (const { folder, item } of branches) {
    const branch = item.branch.trim()

    if (!item.worktree || branch === "") continue

    const checked = MollyProjects.checkBranchName(branch)

    if (!checked.ok) return { kind: "branch", folder, branch, reason: checked.reason }
  }

  return undefined
}

/* ------------------------------------------------------------------ import */

/** A preset that would not import as it is says why in `problem`; the others can be ticked. */
export const importable = (preset: Preset) => !preset.problem

/**
 * Nothing starts ticked: an imported preset's folders become writable for the agent, so each import is a choice the person
 * makes after looking at the folders in the row.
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