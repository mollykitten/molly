export * as MollyWorktrees from "./molly-worktrees.js"

import { Schema } from "effect"
import { Rpc } from "./rpc.js"

/**
 * What a linked worktree holds that removing it would lose, as git sees it. `git worktree remove` without `--force`
 * deletes the files git ignores (`.env`, `node_modules`, local databases) without a word and leaves commits that only a
 * detached HEAD points at to the garbage collector, so a worktree may be offered for removal only when both are empty.
 */
export const Inspection = Schema.Struct({
  /** The branch checked out; absent when HEAD is detached. */
  branch: Schema.optionalKey(Schema.String),
  /** Files and directories git ignores, the first few. */
  ignored: Schema.Array(Schema.String),
  ignoredCount: Schema.Number,
  /** Modified and untracked files, the first few (git refuses to remove those without force). */
  changed: Schema.Array(Schema.String),
  changedCount: Schema.Number,
  /**
   * Commits reachable from HEAD and from no branch and no remote branch. `null` when git could not count them: that is
   * not "none", and a worktree it was not counted for is not offered for removal.
   */
  unmerged: Schema.NullOr(Schema.Number),
}).annotate({ identifier: "MollyWorktrees.Inspection" })
export type Inspection = typeof Inspection.Type

const Invalid = Schema.toStandardSchemaV1(Schema.Struct({ message: Schema.String }))

export const Definition = Rpc.define({
  id: "molly.worktrees",
  methods: {
    /** Reads a linked worktree. Refused as `invalid` for anything else: a path that is not a directory, not in a repository, or the repository's own checkout. */
    inspect: {
      input: Schema.toStandardSchemaV1(Schema.Struct({ directory: Schema.String })),
      output: Schema.toStandardSchemaV1(Inspection),
      errors: { invalid: Invalid },
    },
  },
  events: {},
})
