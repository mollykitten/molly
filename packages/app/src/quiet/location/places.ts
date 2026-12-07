import { containsDirectory, sameDirectory } from "@opencode/util/path"

// Where a session can run, as view data for the one place picker of the start screen: the recent folders and repositories
// (the projects this client knows and their worktrees), which repository a folder belongs to, and the last place a draft
// was in. No component and no server here; `adapter.ts` feeds these from the project list.

export type PlaceProject = {
  name?: string
  worktree: string
  sandboxes?: readonly string[]
  worktrees?: readonly { directory: string }[]
  server?: { key: string; name: string }
}

/** The last part of a path: the folder's own name. */
export const folderName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).at(-1) || path

/** The project's name, or its folder's when it has none. */
export const projectName = (project: Pick<PlaceProject, "name" | "worktree">) => project.name || folderName(project.worktree)

/** Where a folder is: its parent, with the home folder written as `~` ("~/dev"). */
export function parentOf(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "")
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"))
  const parent = cut > 0 ? trimmed.slice(0, cut) : trimmed

  return parent.replace(/^\/(?:Users|home)\/[^/]+(?=\/|$)/, "~")
}

const rootsOf = (project: PlaceProject) => [project.worktree, ...(project.sandboxes ?? []), ...(project.worktrees ?? []).map((item) => item.directory)]

/** The project a folder belongs to: the one whose checkout or worktree holds it, the deepest when several do. */
export function repoOf<T extends PlaceProject>(path: string, projects: readonly T[]): T | undefined {
  let best: { project: T; depth: number } | undefined

  for (const project of projects)
    for (const root of rootsOf(project))
      if (containsDirectory(root, path) && (!best || root.length > best.depth)) best = { project, depth: root.length }

  return best?.project
}

/** One row of the recent list: a project's own checkout, or one of its worktrees. */
export type RecentPlace<T extends PlaceProject = PlaceProject> = {
  /** `server NL directory`: unique across servers. */
  id: string
  name: string
  hint: string
  selected: boolean
  project: T
  /** The worktree's folder; absent for the project's own checkout. */
  worktree?: string
}

const keyOf = (server: string | undefined, directory: string) => `${server ?? ""}\n${directory}`

/**
 * The projects in the order given (used first, then by recent activity), each followed by its worktrees. A row is chosen when
 * the session would run in its folder on its server. Across several servers the hint names the server instead of the path.
 */
export function recentPlaces<T extends PlaceProject>(input: {
  projects: readonly T[]
  /** The folder the session runs in now and its server; nothing is chosen while it is a new worktree or an environment. */
  current?: { server?: string; directory: string }
  /** "Worktree of molly" */
  worktreeOf: (repo: string) => string
}): RecentPlace<T>[] {
  const seen = new Set<string>()

  const chosen = (project: T, directory: string) =>
    !!input.current && input.current.server === project.server?.key && sameDirectory(input.current.directory, directory)

  return input.projects.flatMap((project) => {
    const own = keyOf(project.server?.key, project.worktree)

    if (seen.has(own)) return []
    seen.add(own)

    const name = projectName(project)

    const worktrees = rootsOf(project)
      .slice(1)
      .filter((directory) => !sameDirectory(directory, project.worktree))
      .flatMap((directory) => {
        const key = keyOf(project.server?.key, directory)

        if (seen.has(key)) return []
        seen.add(key)

        return [
          {
            id: key,
            name: folderName(directory),
            hint: input.worktreeOf(name),
            selected: chosen(project, directory),
            project,
            worktree: directory,
          },
        ]
      })

    return [
      { id: own, name, hint: project.server?.name ?? parentOf(project.worktree), selected: chosen(project, project.worktree), project },
      ...worktrees,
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

/**
 * The repositories of an environment's folders: the main folder's, and those of the extra folders that are in another one.
 * A folder outside every known project counts by its own name.
 */
export function environmentRepos(
  target: { cwd: string; additionalFolders: readonly string[] },
  repo: (path: string) => string | undefined,
): { main: string; extras: string[] } {
  const main = repo(target.cwd) ?? folderName(target.cwd)
  const extras = [...new Set(target.additionalFolders.map((path) => repo(path) ?? folderName(path)))].filter((name) => name !== main)

  return { main, extras }
}

/** An environment's folders in a line: each by its name, with its repository when that is named otherwise. */
export function foldersLine(target: { cwd: string; additionalFolders: readonly string[] }, repo: (path: string) => string | undefined): string {
  return [target.cwd, ...target.additionalFolders]
    .map((path) => {
      const name = folderName(path)
      const owner = repo(path)

      return owner && owner !== name ? `${name} (${owner})` : name
    })
    .join(", ")
}
