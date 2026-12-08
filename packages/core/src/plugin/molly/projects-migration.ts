export * as ProjectsMigration from "./projects-migration.js"

import { existsSync, readFileSync, renameSync, statSync } from "node:fs"
import { Effect, Option, Schema } from "effect"
import { ModelsConfig } from "./models-config.js"
import { ProjectsConfig } from "./projects-config.js"

/**
 * The one-time move from `environments.json` (named presets, each with its own folder) to `projects.json` (settings per
 * project). It runs when the first file is there and the second is not, under the projects file's lock, so two locations
 * that start at once move it once. Each environment goes to the project of its folder; when several land on one project the
 * most recently used wins and the others are reported, as are environments whose folder is gone or whose settings break a
 * rule. The built-in Local becomes the defaults. The report is written first and `projects.json` last of the new files: it
 * marks the move as done, so a move that stops before it runs again at the next start. Only then are projects named and the
 * old file kept as `environments.json.bak`.
 */

export interface Report {
  readonly migrated: ReadonlyArray<{ readonly environment: string; readonly projectID: string }>
  readonly skipped: ReadonlyArray<{ readonly environment: string; readonly reason: string }>
  /** When the window showed it, in milliseconds since the epoch; `null` until then. */
  readonly shownAt?: number | null
}

/** An environment as the old file kept it: only what the move reads. */
export interface Legacy {
  readonly name: string
  readonly lastUsedAt: number
  readonly cwd?: string
  readonly settings: ProjectsConfig.Settings
  /** Why it cannot move as it is (a path that is not absolute), said in the report. */
  readonly problem?: string
}

export interface LegacyFile {
  readonly branchPrefix?: string
  readonly local?: ProjectsConfig.Defaults
  readonly environments: ReadonlyArray<Legacy>
}

const decodeJson = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Unknown))

/** What the move asks of the project registry. */
export interface Registry {
  /** The project of a folder (registered as opening it in the window does). */
  readonly resolve: (directory: string) => Effect.Effect<{ readonly id: string; readonly canonical: string }>
  /** The project's name, when it has one. */
  readonly name: (projectID: string) => Effect.Effect<string | undefined>
  readonly rename: (projectID: string, name: string) => Effect.Effect<void>
}

export interface Paths {
  readonly environments: string
  readonly projects: string
  readonly report: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined)

const modelOf = (value: unknown) => {
  const providerID = isRecord(value) ? text(value.providerID) : undefined
  const id = isRecord(value) ? text(value.id) : undefined
  return providerID && id ? { providerID, id } : undefined
}

/**
 * The old file read tolerantly: a field that is wrong is dropped, and an environment without a usable folder keeps none (the
 * move reports it). Only a text that is not a JSON object is a message.
 */
export function parseLegacy(content: string, home: string): { readonly ok: true; readonly value: LegacyFile } | { readonly ok: false; readonly message: string } {
  const decoded = decodeJson(content)
  if (Option.isNone(decoded)) return { ok: false, message: "It is not valid JSON." }
  const raw = decoded.value
  if (!isRecord(raw)) return { ok: false, message: "It does not hold a JSON object." }

  const prefix = text(raw.branchPrefix)
  const local = isRecord(raw.builtIns) && isRecord(raw.builtIns.local) && isRecord(raw.builtIns.local.settings) ? raw.builtIns.local.settings : undefined
  const localModel = local ? modelOf(local.model) : undefined
  const localVariant = local ? text(local.variant) : undefined

  const environments = (Array.isArray(raw.environments) ? raw.environments : []).map((item, index): Legacy => {
    const entry = isRecord(item) ? item : {}
    const target = isRecord(entry.target) ? entry.target : {}
    const settings = isRecord(entry.settings) ? entry.settings : {}
    const written = text(target.cwd)
    const cwd = written ? ProjectsConfig.absolutePath(written, home) : undefined
    const listed = (Array.isArray(target.additionalFolders) ? target.additionalFolders : []).flatMap((folder) => {
      const entry = text(folder)
      return entry ? [{ entry, absolute: ProjectsConfig.absolutePath(entry, home) }] : []
    })
    const additionalFolders = listed.flatMap((item) => (item.absolute ? [item.absolute] : []))
    const relative = listed.find((item) => item.absolute === undefined)
    const problem =
      written && !cwd
        ? `Its folder "${written}" is not an absolute path.`
        : relative
          ? `Its additional folder "${relative.entry}" is not an absolute path.`
          : undefined
    const folderSettings = Object.fromEntries(
      Object.entries(isRecord(target.folderSettings) ? target.folderSettings : {}).flatMap(([key, value]) => {
        const folder = ProjectsConfig.absolutePath(key, home)
        if (!folder || !isRecord(value)) return []
        const branch = text(value.branch)
        return [[folder, { ...(typeof value.worktree === "boolean" ? { worktree: value.worktree } : {}), ...(branch ? { branch } : {}) }]]
      }),
    )
    const model = modelOf(settings.model)
    const variant = text(settings.variant)
    const branch = text(settings.branch)
    return {
      name: text(entry.name) ?? `environment #${index + 1}`,
      lastUsedAt: typeof entry.lastUsedAt === "number" && Number.isFinite(entry.lastUsedAt) ? entry.lastUsedAt : 0,
      ...(cwd ? { cwd } : {}),
      ...(problem ? { problem } : {}),
      settings: {
        additionalFolders,
        folderSettings,
        worktree: settings.worktree === true,
        ...(branch ? { branch } : {}),
        ...(model ? { model } : {}),
        ...(variant ? { variant } : {}),
      },
    }
  })

  return {
    ok: true,
    value: {
      ...(prefix ? { branchPrefix: prefix } : {}),
      ...(local ? { local: { worktree: local.worktree === true, ...(localModel ? { model: localModel } : {}), ...(localVariant ? { variant: localVariant } : {}) } } : {}),
      environments,
    },
  }
}

/** A file's text, or why it cannot be read: only a regular file of a sane size is opened, as `ProjectsConfig.load` does. */
function readSmall(file: string): { readonly ok: true; readonly text: string } | { readonly ok: false; readonly message: string } {
  try {
    const info = statSync(file)
    if (!info.isFile() || info.size > ProjectsConfig.MAX_FILE) return { ok: false, message: "It is not a regular file under 1 MB." }
    return { ok: true, text: readFileSync(file, "utf8") }
  } catch (error) {
    return { ok: false, message: `It could not be read (${error instanceof Error ? error.message : String(error)}).` }
  }
}

/** Runs the move when it is due (disk). Answers the report it wrote, or nothing when there was nothing to move. */
export const run = (paths: Paths, registry: Registry, context: ProjectsConfig.Context) =>
  Effect.gen(function* () {
    if (existsSync(paths.projects) || !existsSync(paths.environments)) return undefined

    const migrated: Array<{ environment: string; projectID: string }> = []
    const skipped: Array<{ environment: string; reason: string }> = []
    const projects: Record<string, ProjectsConfig.Settings> = {}

    const content = readSmall(paths.environments)
    const read = content.ok ? parseLegacy(content.text, context.home) : content
    if (!read.ok) skipped.push({ environment: "environments.json", reason: `${read.message} It is kept as environments.json.bak.` })
    const legacy: LegacyFile = read.ok ? read.value : { environments: [] }

    // Each environment with a folder on this machine, with its project; the most recently used first.
    const placed: Array<{ legacy: Legacy; project: { id: string; canonical: string } }> = []
    for (const environment of legacy.environments.toSorted((a, b) => b.lastUsedAt - a.lastUsedAt)) {
      if (environment.problem !== undefined) {
        skipped.push({ environment: environment.name, reason: environment.problem })
        continue
      }
      if (environment.cwd === undefined || !context.probe.isDirectory(environment.cwd)) {
        skipped.push({ environment: environment.name, reason: `Its folder ${environment.cwd ?? "(none)"} is not on this machine.` })
        continue
      }
      placed.push({ legacy: environment, project: yield* registry.resolve(environment.cwd) })
    }

    for (const { legacy: environment, project } of placed) {
      const winner = migrated.find((item) => item.projectID === project.id)
      if (winner) {
        skipped.push({ environment: environment.name, reason: `Another environment of the same project ("${winner.environment}") was used more recently.` })
        continue
      }
      const checked = ProjectsConfig.validate(environment.settings, project.canonical, context)
      if (!checked.ok) {
        skipped.push({ environment: environment.name, reason: checked.message })
        continue
      }
      projects[project.id] = checked.value
      migrated.push({ environment: environment.name, projectID: project.id })
    }

    const file: ProjectsConfig.File = {
      version: 1,
      ...(legacy.branchPrefix ? { branchPrefix: legacy.branchPrefix } : {}),
      ...(legacy.local ? { defaults: legacy.local } : {}),
      projects,
    }
    const report: Report = { migrated, skipped, shownAt: null }
    ModelsConfig.writeText(paths.report, `${JSON.stringify(report, null, 2)}\n`)
    // The marker: once it is there the move is done and never runs again.
    ModelsConfig.writeText(paths.projects, ProjectsConfig.render(file))
    for (const item of migrated) if ((yield* registry.name(item.projectID)) === undefined) yield* registry.rename(item.projectID, item.environment)
    renameSync(paths.environments, `${paths.environments}.bak`)
    return report
  }).pipe(ModelsConfig.withLocks([paths.projects]))

/** The report on disk, or nothing when there is none or it cannot be read. */
export function readReport(file: string): Report | undefined {
  const content = readSmall(file)
  if (!content.ok) return undefined
  const raw = Option.getOrUndefined(decodeJson(content.text))
  if (!isRecord(raw) || !Array.isArray(raw.migrated) || !Array.isArray(raw.skipped)) return undefined
  return { migrated: raw.migrated, skipped: raw.skipped, shownAt: typeof raw.shownAt === "number" ? raw.shownAt : null }
}

/** The counts `list` shows, while the window has not said the report was shown. */
export function pending(file: string): { readonly migrated: number; readonly skipped: number } | undefined {
  const report = readReport(file)
  if (report === undefined || typeof report.shownAt === "number") return undefined
  return { migrated: report.migrated.length, skipped: report.skipped.length }
}

/** Marks the report as shown (disk). Nothing happens when there is no report or it was shown already. */
export const acknowledge = (file: string, now: number) =>
  Effect.sync(() => {
    const report = readReport(file)
    if (report === undefined || typeof report.shownAt === "number") return
    ModelsConfig.writeText(file, `${JSON.stringify({ ...report, shownAt: now }, null, 2)}\n`)
  }).pipe(ModelsConfig.withLocks([file]))
