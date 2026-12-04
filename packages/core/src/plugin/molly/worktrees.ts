export * as MollyWorktreesPlugin from "./worktrees.js"

import { define } from "@opencode/plugin/effect/plugin"
import { MollyWorktrees } from "@opencode/schema/molly-worktrees"
import { Effect } from "effect"
import { WorktreesInspect } from "./worktrees-inspect.js"

export const PLUGIN_ID = "molly.worktrees"

/**
 * What a linked worktree holds that removing it would lose (`MollyWorktrees` in `@opencode/schema`): the window asks
 * before it offers to remove a worktree a session was made in. Read-only.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    yield* ctx.rpc
      .register(MollyWorktrees.Definition, {
        inspect: ({ directory }, call) =>
          Effect.sync(() => WorktreesInspect.inspect(directory)).pipe(
            Effect.flatMap((result) =>
              result.ok ? Effect.succeed(result.value) : Effect.fail(call.error("invalid", result.message, { message: result.message })),
            ),
          ),
      })
      .pipe(Effect.catchCause((cause) => Effect.logWarning("the molly worktrees RPC is unavailable", { cause })))
  }),
})
