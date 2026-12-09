import { branchFromTask, checkBranchName, directoryName, prefixedBranch, uniqueName } from "@opencode/schema/molly-projects"
import { failureMessage } from "./client"

// Starting a session in a project with extra folders: which folders get a worktree, what the branch is called (the same
// name in every repository), the worktrees made one after another (and taken back when one fails), and the extra folders
// recorded for the sandbox. The pieces that talk to the server come in as `StartDeps`, so the order and the rollback are
// tested without one; `deps.ts` wires them to the real client.

export type PlannedFolder = {
  readonly path: string
  readonly main: boolean
  readonly worktree: boolean
  /** The ref the worktree starts from; the repository's current branch when absent. */
  readonly base?: string
}

export type StartPlan = {
  readonly folders: readonly PlannedFolder[]
  /** The slug of the task, before the prefix and any number is added. */
  readonly slug: string
}

/** What a session's folders are: the main one (where the session runs, or the checkout its worktree is made from) and the extra ones. */
export type StartFolders = {
  readonly main: { readonly path: string; readonly worktree: boolean; readonly base?: string }
  readonly additionalFolders: readonly string[]
  readonly folderSettings: Readonly<Record<string, { readonly worktree?: boolean; readonly branch?: string }>>
}

/** What the project's settings say about each folder of the session, main first. */
export function planStart(folders: StartFolders, task: string, typed?: string): StartPlan {
  const slug = typed?.trim() || branchFromTask(task)

  return {
    slug,
    folders: [
      { path: folders.main.path, main: true, worktree: folders.main.worktree, base: folders.main.base || undefined },
      ...folders.additionalFolders.map((path) => ({
        path,
        main: false,
        worktree: folders.folderSettings[path]?.worktree === true,
        base: folders.folderSettings[path]?.branch || undefined,
      })),
    ],
  }
}

/** The branch every worktree of the plan gets: free in each repository that gets one. */
export function branchFor(prefix: string, slug: string, taken: Iterable<string>): string {
  return uniqueName(prefixedBranch(prefix, slug), taken)
}

/** How many branches the lookup for a free name asks for. A repository that answers with that many may have more than were seen. */
export const BRANCH_LIMIT = 50

export type StartDeps = {
  /** The branches a repository has that start with `search` (any when empty), for choosing a free name. */
  branches: (path: string, search: string) => Promise<readonly string[]>
  /** Makes the worktree and says where it is and which project it belongs to (to take it back). */
  create: (input: { path: string; base?: string; branch: string; name: string }) => Promise<{ directory: string; projectID: string }>
  /** Takes a worktree this start made back, without force: it is empty. */
  remove: (input: { projectID: string; directory: string }) => Promise<void>
  /** Records the extra folders of the session for the sandbox. */
  bind: (folders: readonly string[]) => Promise<void>
}

export type StartedFolder = {
  readonly path: string
  readonly main: boolean
  /** Where the session works in this folder: the worktree made for it, or the folder itself. */
  readonly directory: string
  readonly worktree: boolean
  readonly branch?: string
}

export type Started = {
  /** Where each worktree this start made belongs, to take it back: its directory and the project it is a worktree of. */
  readonly made?: readonly { readonly directory: string; readonly projectID: string }[]
  /** The session's own directory: the main folder, or the worktree made for it. */
  readonly directory: string
  readonly branch?: string
  readonly folders: readonly StartedFolder[]
}

export class StartError extends Error {
  constructor(
    message: string,
    /** Worktrees that could not be taken back after the failure and are still on disk. */
    readonly left: readonly string[] = [],
  ) {
    super(message)
  }
}

const reason = (error: Parameters<typeof failureMessage>[0]) => failureMessage(error)

/**
 * Takes back what a finished start made when the session it was for never came to be (the create failed, the attempt timed
 * out or was abandoned): the worktrees (unforced: they are new and empty) and the binding, which is emptied so the id
 * keeps no reach. What cannot be removed is returned, never hidden.
 */
export async function undoStart(input: { started: Started; deps: StartDeps }): Promise<string[]> {
  const left: string[] = []

  for (const item of (input.started.made ?? []).toReversed())
    await input.deps.remove(item).catch(() => void left.push(item.directory))

  await input.deps.bind([]).catch(() => void left.push("the folder binding"))

  return left
}

/**
 * Runs the plan. A name free in every repository is chosen before anything is made. If a worktree fails, the ones
 * already made are taken back (unforced: they are new and empty) and the error says which folder failed; if one cannot be
 * taken back it is named in `left`, never hidden.
 */
export async function startProject(input: {
  plan: StartPlan
  prefix: string
  deps: StartDeps
}): Promise<Started> {
  const { plan, prefix, deps } = input
  const trees = plan.folders.filter((folder) => folder.worktree)

  let branch: string | undefined

  if (trees.length > 0) {
    const taken = new Set<string>()
    const wanted = prefixedBranch(prefix, plan.slug)

    // A name typed in the popover or made from the task: refused here, before anything is made, not by git half way through.
    const checked = checkBranchName(wanted)

    if (!checked.ok) throw new StartError(`"${wanted}" is not a branch name git accepts (${checked.reason}). Choose another in the place popover.`)

    for (const folder of trees) {
      const found = await deps.branches(folder.path, wanted).catch((): readonly string[] => [])

      // The lookup is capped: with that many answers there may be more, and a free-looking number could be taken.
      if (found.length >= BRANCH_LIMIT)
        throw new StartError(`${folder.path} has ${BRANCH_LIMIT} or more branches starting with "${wanted}". Choose another branch name in the place popover, or delete the old ones.`)

      for (const name of found) taken.add(name)
    }

    branch = branchFor(prefix, plan.slug, taken)
  }

  const made: { projectID: string; directory: string }[] = []
  const folders: StartedFolder[] = []

  const takeBack = async () => {
    const left: string[] = []

    for (const item of made.toReversed()) await deps.remove(item).catch(() => void left.push(item.directory))

    return left
  }

  for (const folder of plan.folders) {
    if (!folder.worktree || !branch) {
      folders.push({ path: folder.path, main: folder.main, directory: folder.path, worktree: false })
      continue
    }

    try {
      const created = await deps.create({ path: folder.path, base: folder.base, branch, name: directoryName(branch) })
      made.push(created)
      folders.push({ path: folder.path, main: folder.main, directory: created.directory, worktree: true, branch })
    } catch (error) {
      const left = await takeBack()
      const tail = left.length > 0 ? ` These worktrees could not be removed: ${left.join(", ")}.` : ""

      throw new StartError(`Could not make the worktree for ${folder.path}: ${reason(error)}.${tail}`, left)
    }
  }

  const extras = folders.flatMap((folder) => (folder.main ? [] : [folder.directory]))

  if (extras.length > 0) {
    try {
      await deps.bind(extras)
    } catch (error) {
      const left = await takeBack()
      const tail = left.length > 0 ? ` These worktrees could not be removed: ${left.join(", ")}.` : ""

      throw new StartError(`Could not give the session its folders: ${reason(error)}.${tail}`, left)
    }
  }

  const main = folders.find((folder) => folder.main)

  if (!main) throw new StartError("The session has no main folder.")

  return { directory: main.directory, branch: main.branch, folders, made: [...made] }
}
