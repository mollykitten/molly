export * as MollyWorktreesPlugin from "./worktrees.js"

import { canonical } from "@opencode/plugin-molly-sandbox/paths"
import { define } from "@opencode/plugin/effect/plugin"
import path from "node:path"
import { MollyWorktrees } from "@opencode/schema/molly-worktrees"
import { Global } from "@opencode/util/global"
import { AppProcess } from "@opencode/util/process"
import { Effect } from "effect"
import { WorktreesInspect } from "./worktrees-inspect.js"

export const PLUGIN_ID = "molly.worktrees"

/**
 * What a linked worktree holds that removing it would lose (`MollyWorktrees` in `@opencode/schema`): the window asks
 * before it offers to remove a worktree a session was made in. Read-only, and only for the worktrees the server made: those
 * inside its worktree folder (`<data>/worktree`), the place `Worktree.create` puts them. A worktree anywhere else (made by
 * hand, or in a folder the user configured) is refused, and the window then keeps it as unchecked.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const proc = yield* AppProcess.Service
    const global = yield* Global.Service
    const managed = [canonical(path.join(global.data, "worktree"))]

    yield* ctx.rpc
      .register(MollyWorktrees.Definition, {
        inspect: ({ directory }, call) =>
          WorktreesInspect.inspect(proc, directory, managed).pipe(
            Effect.flatMap((result) =>
              result.ok ? Effect.succeed(result.value) : Effect.fail(call.error("invalid", result.message, { message: result.message })),
            ),
          ),
      })
      .pipe(Effect.catchCause((cause) => Effect.logWarning("the molly worktrees RPC is unavailable", { cause })))
  }),
})
