export * as MollySubsessionEnvironment from "./subsession-environment.js"

import { readSessionFolders, removeSessionFolders, writeSessionFolders } from "@molly/plugin-sandbox/session-folders"
import { removeSessionFamily, writeSessionFamily } from "@molly/plugin-sandbox/session-family"
import { removeSessionMode, writeSessionMode } from "@molly/plugin-sandbox/session-mode"
import type { SubsessionEnvironment } from "@molly/plugin-team/sessions/environment"
import { Effect, Semaphore } from "effect"
import { Project } from "../../project.js"
import { AbsolutePath } from "../../schema.js"
import { LinksConfig } from "./links-config.js"
import { LinksInherit } from "./links-inherit.js"

/**
 * The server's half of a sub-session's environment (`SubsessionEnvironment` in `@molly/plugin-team`): the files the sandbox
 * and the links plugin read, and the project registry. The rules (own worktrees or shared, what is skipped, what is taken back)
 * are in the plugin; this only reads and writes where they say.
 *
 * The binding and the mode of the child are written here, before its session exists, in `$MOLLY_HOME`, which the sandbox
 * protects from the session itself. A binding is written once and only with folders the sandbox accepts (a worktree this
 * server made is one), so the child's reach is its own worktrees and nothing of the parent's.
 */
export const host: Effect.Effect<SubsessionEnvironment.Host, never, Project.Service> = Effect.gen(function* () {
  const project = yield* Project.Service
  // Two starts at once write the links file one after the other.
  const links = Semaphore.makeUnsafe(1)

  const value: SubsessionEnvironment.Host = {
    folders: (parentID) => Effect.sync(() => readSessionFolders({ sessionID: parentID }).folders),

    project: (directory) =>
      // Registered as a project, as opening the folder in the window does: a worktree is made against a known project.
      project.resolve(AbsolutePath.make(directory)).pipe(
        Effect.map((resolved) => (resolved.vcs === undefined ? undefined : String(resolved.id))),
        // A registry that cannot answer is not "no repository": the start fails instead of leaving the folder out.
        Effect.mapError((error) => String(error)),
      ),

    bind: (sessionID, folders) =>
      Effect.try({
        try: () => writeSessionFolders({ sessionID, folders }),
        catch: (error) => String(error),
      }).pipe(
        Effect.flatMap(({ rejected }) =>
          rejected.length === 0
            ? Effect.void
            : Effect.fail(`The sandbox refused the folders of the session: ${rejected.map((item) => `${item.path} ${item.reason}`).join("; ")}.`),
        ),
      ),

    family: (input) =>
      Effect.try({
        try: () => {
          // The parent's own folders, which an own-worktree child keeps out of in every mode: its directory, its environment's
          // extra folders and the linked repositories it approved. Read here, from the server's own records.
          const keepOut = input.keepOut
            ? [input.parentDirectory, ...readSessionFolders({ sessionID: input.parentID }).folders, ...LinksConfig.load({ directory: input.parentDirectory }).active.map((item) => item.path)]
            : []
          writeSessionFamily({ sessionID: input.sessionID, parent: input.parentID, keepOut })
        },
        catch: (error) => String(error),
      }),

    // A file that cannot be written is a failure the start takes back, not a defect that leaves the rest behind.
    mode: (sessionID, mode) => Effect.try({ try: () => writeSessionMode({ sessionID, mode }), catch: (error) => String(error) }),

    inherit: (input) => links.withPermits(1)(Effect.try({ try: () => LinksInherit.set(input), catch: (error) => String(error) })),

    // Releasing never fails, even on a file system that errors: a file that is already gone is the goal.
    release: (input) =>
      links.withPermits(1)(
        Effect.try(() => {
          removeSessionFolders({ sessionID: input.sessionID })
          removeSessionMode({ sessionID: input.sessionID })
          removeSessionFamily({ sessionID: input.sessionID })
          if (input.directory !== undefined) LinksInherit.remove(input.directory)
        }).pipe(Effect.ignore),
      ),
  }
  return value
})
