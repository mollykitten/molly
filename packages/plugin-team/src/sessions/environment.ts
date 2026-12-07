export * as SubsessionEnvironment from "./environment.js"

import { Effect } from "effect"
import { SubsessionWorktree } from "./worktree.js"

/**
 * What a sub-session takes from the environment of the session that started it. The plugin decides; the server side
 * (`Host`) does the parts that need the sandbox's files and the project registry, so the rules here can be tested with a
 * fake host and no disk.
 *
 * - **Its own** (the default): every extra folder the parent may write gets a worktree of its own for the child, made from
 *   that folder's current commit on a new branch. The child's binding lists only those worktrees, so the sandbox lets it
 *   write there and nowhere in the parent's. A folder that is not in a git repository cannot be copied and is not given:
 *   the child never reaches a folder it could only share.
 * - **Shared** (`use_worktree: false`, asked for by the brain): the child works in the parent's folders. The parent's
 *   worktrees are not the child's to change, so it starts in Plan mode (nothing writable, edits refused). The user can lift
 *   that on the child, and the child is never wider than the parent (`narrower` in the sandbox).
 *
 * Nothing here is read back from session metadata: the binding and the mode are files the server writes before the session
 * exists, in a place the sandbox protects.
 */

export interface Host {
  /** The extra folders the parent may write, as its binding lists them. */
  readonly folders: (parentID: string) => Effect.Effect<readonly string[]>
  /** The project a folder belongs to, or nothing when it is in none. Fails when the registry cannot be asked: that is not "no repository". */
  readonly project: (directory: string) => Effect.Effect<string | undefined, string>
  /** Records the folders a session may write besides its own worktree. Fails with the reason the sandbox refused one. */
  readonly bind: (sessionID: string, folders: readonly string[]) => Effect.Effect<void, string>
  /**
   * Records who started the session, in the server's own file (never the session's metadata, which it can rewrite), and, when it
   * has worktrees of its own (`keepOut`), the parent's folders it must keep out of in every mode: the parent's directory, its
   * extra folders and its linked repositories.
   */
  readonly family: (input: { readonly sessionID: string; readonly parentID: string; readonly parentDirectory: string; readonly keepOut: boolean }) => Effect.Effect<void, string>
  /** Starts the session in a mode of its own. */
  readonly mode: (sessionID: string, mode: "plan") => Effect.Effect<void, string>
  /** The session works in a worktree of its own: the parent's linked repositories, as the user approved them, are its too. */
  readonly inherit: (input: { readonly child: string; readonly parent: string }) => Effect.Effect<void, string>
  /**
   * Takes back everything written for a session: its binding, its mode, its family and, when it has a worktree of its own (`directory`), its
   * links entry. A session in its parent's folder has no entry of its own, and the parent's must stay. Never fails.
   */
  readonly release: (input: { readonly sessionID: string; readonly directory?: string }) => Effect.Effect<void>
}

export interface Folder {
  /** The folder of the parent this one stands for. */
  readonly origin: string
  /** Where the child works in it. Its own worktree, or the origin itself when shared. */
  readonly directory: string
  readonly branch?: string
  readonly own: boolean
}

export interface Skipped {
  readonly directory: string
  readonly reason: string
}

export interface Made {
  readonly origin: string
  readonly directory: string
  readonly branch: string
  readonly projectID: string
}

export interface Prepared {
  readonly folders: readonly Folder[]
  readonly skipped: readonly Skipped[]
  /** The worktrees this call made, to record on the session and to take back. */
  readonly made: readonly Made[]
  /** The child starts in Plan mode. */
  readonly plan: boolean
}

export const NONE: Prepared = { folders: [], skipped: [], made: [], plan: false }

export const NOT_GIT = "is not in a git repository, so the session cannot have a copy of its own"

/** The worktree API of one project: what `SubsessionWorktree.create` and the undo need. */
export type Worktrees = (projectID: string) => SubsessionWorktree.Api

/** Takes the worktrees `made` back, last first, with the branches they got. Never fails: it runs when something else did. */
export const takeBack = (api: Worktrees, made: readonly Made[]) =>
  Effect.forEach(
    made.toReversed(),
    (item) =>
      // The worktree first, since a branch cannot go while a folder has it checked out.
      api(item.projectID)
        .remove(item.directory)
        .pipe(
          Effect.ignore,
          Effect.andThen(SubsessionWorktree.runGit(item.origin, ["branch", "-D", item.branch]).pipe(Effect.ignore)),
        ),
    { discard: true },
  )

/** Gives the sub-session what it takes from the parent's environment. On a failure nothing it made is left. */
export const prepare = (input: {
  readonly host: Host
  readonly worktrees: Worktrees
  readonly parent: { readonly id: string; readonly directory: string; readonly projectID: string }
  readonly sessionID: string
  readonly name: string
  /** The folder the child works in: its own worktree, or the parent's folder when shared. */
  readonly directory: string
  /** The branch of the child's main worktree: the extra worktrees get the same name where it is free. */
  readonly branch?: string
  readonly shared: boolean
}): Effect.Effect<Prepared, string> =>
  Effect.gen(function* () {
    const { host } = input
    const origins = yield* host.folders(input.parent.id)

    // Whatever ends the work early (a failure, a defect, the user stopping the call) leaves nothing behind.
    const release = host.release({ sessionID: input.sessionID, ...(input.shared ? {} : { directory: input.directory }) })

    if (input.shared) {
      const folders = origins.map((origin): Folder => ({ origin, directory: origin, own: false }))
      const bound = Effect.gen(function* () {
        if (origins.length > 0) yield* host.bind(input.sessionID, origins)
        yield* host.mode(input.sessionID, "plan")
        yield* host.family({ sessionID: input.sessionID, parentID: input.parent.id, parentDirectory: input.parent.directory, keepOut: false })
        return { ...NONE, folders, plan: true } satisfies Prepared
      })

      return yield* Effect.onError(bound, () => release)
    }

    const made: Made[] = []
    const folders: Folder[] = []
    const skipped: Skipped[] = []
    const used = new Set<string>([input.parent.projectID])

    const work = Effect.gen(function* () {
      for (const origin of origins) {
        const projectID = yield* host.project(origin).pipe(Effect.mapError((message) => `Could not tell which project ${origin} belongs to: ${message}`))
        if (projectID === undefined) {
          skipped.push({ directory: origin, reason: NOT_GIT })
          continue
        }
        // The main child branch's name is used in this repository only when it is free there: a branch that exists is no name for a new one.
        const taken =
          input.branch === undefined
            ? false
            : yield* SubsessionWorktree.runGit(origin, ["show-ref", "--verify", "--quiet", `refs/heads/${input.branch}`]).pipe(
                Effect.as(true),
                Effect.orElseSucceed(() => false),
              )
        const worktree = yield* SubsessionWorktree.create(input.worktrees(projectID), {
          projectID,
          from: origin,
          name: input.name,
          // The same branch name in every repository when it is free, as a start in an environment does. A second folder of
          // one repository gets a name of its own: a branch is checked out in one worktree only.
          ...(input.branch && !taken && !used.has(projectID) ? { branch: input.branch } : {}),
        }).pipe(Effect.mapError((error) => `Could not make a worktree for ${origin}: ${String(error)}`))
        used.add(projectID)
        made.push({ origin, directory: worktree.directory, branch: worktree.branch, projectID })
        folders.push({ origin, directory: worktree.directory, branch: worktree.branch, own: true })
      }
      if (folders.length > 0) yield* host.bind(input.sessionID, folders.map((folder) => folder.directory))
      yield* host.family({ sessionID: input.sessionID, parentID: input.parent.id, parentDirectory: input.parent.directory, keepOut: true })
      yield* host.inherit({ child: input.directory, parent: input.parent.directory })
      return { folders, skipped, made, plan: false } satisfies Prepared
    })

    return yield* Effect.onError(work, () => takeBack(input.worktrees, made).pipe(Effect.andThen(release)))
  })

/** What the brain is told about the folders the session got, in a line or two; nothing when the environment added none. */
export const describe = (environment: { readonly folders: readonly Folder[]; readonly skipped: readonly Skipped[] } | undefined, shared: boolean): string[] => {
  if (environment === undefined) return []
  const lines: string[] = []
  const own = environment.folders.filter((folder) => folder.own)
  if (own.length > 0)
    lines.push(`It has a worktree of its own for each extra folder of your environment: ${own.map((folder) => `${folder.origin} -> ${folder.directory}${folder.branch ? ` on ${folder.branch}` : ""}`).join("; ")}.`)
  if (shared && environment.folders.length > 0)
    lines.push(`It shares your extra folders (${environment.folders.map((folder) => folder.origin).join(", ")}) and starts in Plan mode: it can read them and change nothing there.`)
  if (shared && environment.folders.length === 0) lines.push("It shares your folder and starts in Plan mode: it can read and change nothing.")
  if (environment.skipped.length > 0) lines.push(`Not given: ${environment.skipped.map((item) => `${item.directory} (${item.reason})`).join("; ")}.`)
  return lines
}
