import { Option, Schema } from "effect"
import type { OpenCodeClient } from "@opencode/client/promise"
import type { Data } from "@opencode/client/solid"
import { MollyProjects } from "@opencode/schema/molly-projects"
import type { ProjectStart } from "@/new-session/machine"
import { createWorktree } from "@/workspaces/create"
import { failureMessage } from "./client"
import { BRANCH_LIMIT, planStart, startProject, undoStart, type Started, type StartDeps } from "./start"

type Api = Pick<OpenCodeClient, "location" | "vcs" | "worktree" | "rpc">

const decodeRefusal = Schema.decodeUnknownOption(Schema.Struct({ data: Schema.Struct({ message: Schema.String }) }))

/** What the server said, for a refusal (`invalid { message }`) or any other failure. */
export function failure(error: Parameters<typeof decodeRefusal>[0]): string {
  return Option.match(decodeRefusal(error), { onSome: (refusal) => refusal.data.message, onNone: () => failureMessage(error) })
}

/**
 * `StartDeps` on the real client: the same calls a plain "new worktree" makes, then `molly.projects.bind` in the main
 * folder, whose project the server checks the folders against.
 */
export function startDeps(input: { api: Api; data: Pick<Data, "location">; sessionID: string; cwd: string }): StartDeps {
  const { api, data } = input

  return {
    branches: (path, search) =>
      api.vcs.branch.list({ location: { directory: path }, search, limit: BRANCH_LIMIT }).then((response) => response.data),

    create: async ({ path, base, branch }) => {
      const project = (await api.location.get({ location: { directory: path } })).project
      const directory = await createWorktree({ api, data, directory: path, project, branch: base, newBranch: { name: branch, auto: false } })

      return { directory, projectID: project.id }
    },

    remove: async ({ projectID, directory }) => {
      await api.worktree.remove({ projectID, directory, force: false })
    },

    bind: async (folders) => {
      await api
        .rpc(MollyProjects.Definition)
        .bind({ sessionID: input.sessionID, folders: [...folders] }, { location: { directory: input.cwd } })
        .catch((error: Parameters<typeof failure>[0]) => {
          // Taking a binding away for a session that came to exist after all: it goes with the session when that is archived
          // or deleted, and the server says so; that is not a failure of the undo.
          if (folders.length === 0 && /already exists/.test(failure(error))) return

          return Promise.reject(new Error(failure(error)))
        })
    },
  }
}

const planOf = (start: ProjectStart) => planStart(start, start.task, start.typed)

/** Starts a session's folders as its project's settings say: worktrees where asked, the extra folders recorded for the sandbox. */
export function startInProject(input: { api: Api; data: Pick<Data, "location">; sessionID: string; start: ProjectStart }): Promise<Started> {
  return startProject({
    plan: planOf(input.start),
    prefix: input.start.prefix,
    deps: startDeps({ api: input.api, data: input.data, sessionID: input.sessionID, cwd: input.start.main.path }),
  })
}

/** Takes back what `startInProject` made for a session that never came to be. Returns what could not be removed. */
export function undoInProject(input: {
  api: Api
  data: Pick<Data, "location">
  sessionID: string
  start: ProjectStart
  started: Started
}): Promise<string[]> {
  return undoStart({
    started: input.started,
    deps: startDeps({ api: input.api, data: input.data, sessionID: input.sessionID, cwd: input.start.main.path }),
  })
}