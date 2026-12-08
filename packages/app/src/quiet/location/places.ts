import { containsDirectory, sameDirectory } from "@opencode/util/path"

// Where a session can run, as view data for the one place picker of the start screen: the recent projects, and which
// project a folder belongs to. No component and no server here; `adapter.ts` feeds these from the project list.

export type PlaceProject = {
  name?: string
  worktree: string
  sandboxes?: readonly string[]
  worktrees?: readonly { directory: string }[]
  server?: { key: string; name: string }
  /** Used from this client. */
  used?: boolean
  /** When the project last had a session. */
  time?: { active: number }
}

/** The last part of a path: the folder's own name. */
export const folderName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path

/** The project's name, or its folder's when it has none. */
export const projectName = (project: Pick<PlaceProject, "name" | "worktree">) => project.name || folderName(project.worktree)

/** A folder's whole path, with the home folder written as `~` ("~/dev/molly"). */
export const homePath = (path: string) => path.replace(/[\\/]+$/, "").replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~")

const rootsOf = (project: PlaceProject) => [project.worktree, ...(project.sandboxes ?? []), ...(project.worktrees ?? []).map((item) => item.directory)]

/** The project a folder belongs to: the one whose checkout or worktree holds it, the deepest when several do. */
export function repoOf<T extends PlaceProject>(path: string, projects: readonly T[]): T | undefined {
  let best: { project: T; depth: number } | undefined

  for (const project of projects)
    for (const root of rootsOf(project))
      if (containsDirectory(root, path) && (!best || root.length > best.depth)) best = { project, depth: root.length }

  return best?.project
}

/** One row of the recent list: a project. */
export type RecentPlace<T extends PlaceProject = PlaceProject> = {
  /** `server NL directory`: unique across servers. */
  id: string
  name: string
  /** Where it is (or its server), then what its settings add ("+2 folders", "worktree"). */
  hint: string
  /** "start" when the hint is a path: cut at its start, so the folders that tell rows apart and the marks stay. */
  clip: "start" | "end"
  selected: boolean
  project: T
}

const keyOf = (server: string | undefined, directory: string) => `${server ?? ""}\n${directory}`

// The last session in a project first; projects never used (no activity) by name, then server and path.
const byActivity = (a: PlaceProject, b: PlaceProject) =>
  (b.time?.active ?? 0) - (a.time?.active ?? 0) ||
  Number(!!b.used) - Number(!!a.used) ||
  projectName(a).localeCompare(projectName(b), undefined, { sensitivity: "base" }) ||
  (a.server?.key ?? "").localeCompare(b.server?.key ?? "") ||
  a.worktree.localeCompare(b.worktree)

/**
 * The projects, the one with the latest session first. A project's worktrees and subfolders are not rows of their own: a
 * session there is filed under the project. A row is chosen when it is the draft's project on its server. The hint is the
 * folder's whole path, cut at its start (across several servers it names the server instead), followed by the marks of
 * the project's settings.
 */
export function recentPlaces<T extends PlaceProject>(input: {
  projects: readonly T[]
  /** The checkout of the draft's project and its server. */
  current?: { server?: string; directory: string }
  /** What the project's settings add, as short marks; none for a project without settings. */
  marks?: (project: T) => readonly string[]
}): RecentPlace<T>[] {
  const seen = new Set<string>()

  return input.projects.toSorted(byActivity).flatMap((project) => {
    const id = keyOf(project.server?.key, project.worktree)

    if (seen.has(id)) return []
    seen.add(id)

    const where = project.server?.name ?? homePath(project.worktree)

    return [
      {
        id,
        name: projectName(project),
        hint: [where, ...(input.marks?.(project) ?? [])].join(" · "),
        clip: project.server ? ("end" as const) : ("start" as const),
        selected: !!input.current && input.current.server === project.server?.key && sameDirectory(input.current.directory, project.worktree),
        project,
      },
    ]
  })
}

/** How many recent rows show before the list asks for a search. */
export const RECENT_LIMIT = 8

/** The rows the list shows: the first few without a search text, else every row whose name or hint has it, case aside. */
export function searchPlaces<T extends { name: string; hint: string }>(rows: readonly T[], text: string): T[] {
  const needle = text.trim().toLowerCase()

  if (!needle) return rows.slice(0, RECENT_LIMIT)

  return rows.filter((row) => row.name.toLowerCase().includes(needle) || row.hint.toLowerCase().includes(needle))
}
