export * as SubsessionWorktree from "./worktree.js"

import { execFile } from "node:child_process"
import { Effect } from "effect"

/**
 * The one place a sub-session asks for a worktree. It calls the worktree API every plugin has (`ctx.worktree.create`),
 * which makes a detached checkout of the parent's HEAD, then puts a branch on it: a pull request needs one. When the
 * Environments work brings its own service with presets and per-folder branches, this is the only function to replace.
 */

export interface Api {
  readonly create: (input: {
    readonly projectID: string
    readonly from?: string
    readonly name?: string
  }) => Effect.Effect<{ readonly directory: string }, unknown>
  /** Runs `git` in a folder; fails with its message. */
  readonly git: (directory: string, args: readonly string[]) => Effect.Effect<void, unknown>
  /** Takes a worktree this module made back out; used when it cannot finish putting a branch on it. */
  readonly remove: (directory: string) => Effect.Effect<void, unknown>
}

export interface Made {
  readonly directory: string
  readonly branch: string
}

/** A short random suffix, so two sub-sessions with the same handle never meet in one branch. */
const suffix = () => Math.random().toString(36).slice(2, 6)

/** The branch a sub-session's worktree gets: `molly/<handle>-<suffix>`. */
export const branchFor = (name: string, random: () => string = suffix) => `molly/${name}-${random()}`

/** `git` through the system binary, with the message of a failure as the error. */
export const runGit = (directory: string, args: readonly string[]) =>
  Effect.tryPromise({
    try: () =>
      new Promise<void>((resolve, reject) =>
        execFile("git", ["-C", directory, ...args], { timeout: 30_000 }, (error, _stdout, stderr) =>
          error ? reject(new Error(stderr.trim() || error.message)) : resolve(),
        ),
      ),
    catch: (error) => error,
  })

export const create = (
  api: Api,
  input: { readonly projectID: string; readonly from: string; readonly name: string; readonly branch?: string },
) =>
  Effect.gen(function* () {
    const made = yield* api.create({ projectID: input.projectID, from: input.from, name: input.name })
    const branch = input.branch ?? branchFor(input.name)
    // A worktree without its branch is of no use to anyone: take it back rather than leave a folder behind.
    yield* api
      .git(made.directory, ["switch", "-c", branch])
      .pipe(Effect.tapError(() => api.remove(made.directory).pipe(Effect.ignore)))
    return { directory: made.directory, branch } satisfies Made
  })
