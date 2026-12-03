export * as SubsessionWorktree from "./worktree.js"

import { Effect } from "effect"

/**
 * The one place a sub-session asks for a worktree. It calls the worktree API every plugin has (`ctx.worktree.create`);
 * when the Environments work brings its own service with presets and per-folder branches, this is the only function to
 * replace.
 */

export interface Api {
  readonly create: (input: {
    readonly projectID: string
    readonly from?: string
    readonly branch?: string
    readonly name?: string
  }) => Effect.Effect<{ readonly directory: string }, unknown>
}

export interface Made {
  readonly directory: string
  readonly branch: string
}

/** A short random suffix, so two sub-sessions with the same handle never meet in one branch. */
const suffix = () => Math.random().toString(36).slice(2, 6)

/** The branch a sub-session's worktree gets: `molly/<handle>-<suffix>`. */
export const branchFor = (name: string, random: () => string = suffix) => `molly/${name}-${random()}`

export const create = (api: Api, input: { readonly projectID: string; readonly from: string; readonly name: string }) =>
  Effect.gen(function* () {
    const branch = branchFor(input.name)
    const made = yield* api.create({ projectID: input.projectID, from: input.from, branch, name: input.name })
    return { directory: made.directory, branch } satisfies Made
  })
