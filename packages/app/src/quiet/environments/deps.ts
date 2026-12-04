import type { OpenCodeClient } from "@opencode/client/promise"
import type { Data } from "@opencode/client/solid"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import type { EnvironmentStart } from "@/new-session/machine"
import { createWorktree } from "@/workspaces/create"
import { BRANCH_LIMIT, planStart, startEnvironment, undoStart, type Started, type StartDeps } from "./start"

type Api = Pick<OpenCodeClient, "location" | "vcs" | "worktree" | "rpc">

/** What the server said, for a refusal (`invalid { message }`) or any other failure. */
export function failure(error: unknown): string {
  const data = typeof error === "object" && error !== null && "data" in error ? (error as { data?: unknown }).data : undefined

  if (typeof data === "object" && data !== null && "message" in data && typeof (data as { message: unknown }).message === "string")
    return (data as { message: string }).message

  return error instanceof Error ? error.message : String(error)
}

/** `StartDeps` on the real client: the same calls a plain "new worktree" makes, then `molly.environments.bind`. */
export function startDeps(input: { api: Api; data: Pick<Data, "location">; environmentID: string; sessionID: string; cwd: string }): StartDeps {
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
        .rpc(MollyEnvironments.Definition)
        .bind({ environmentID: input.environmentID, sessionID: input.sessionID, folders: [...folders] }, { location: { directory: input.cwd } })
        .catch((error: unknown) => {
          // Taking a binding away for a session that came to exist after all: it goes with the session when that is archived
          // or deleted, and the server says so; that is not a failure of the undo.
          if (folders.length === 0 && /already exists/.test(failure(error))) return

          return Promise.reject(new Error(failure(error)))
        })
    },
  }
}

/** Starts a session's folders in a saved environment: worktrees where asked, the extra folders recorded for the sandbox. */
export function startInEnvironment(input: {
  api: Api
  data: Pick<Data, "location">
  sessionID: string
  start: EnvironmentStart
}): Promise<Started> {
  const { start } = input
  const plan = planStart({ target: { kind: "local", ...start.target }, settings: start.settings } as Parameters<typeof planStart>[0], start.task, start.typed)

  return startEnvironment({
    plan,
    prefix: start.prefix,
    deps: startDeps({ api: input.api, data: input.data, environmentID: start.environmentID, sessionID: input.sessionID, cwd: start.target.cwd }),
  })
}

/** Takes back what `startInEnvironment` made for a session that never came to be. Returns what could not be removed. */
export function undoInEnvironment(input: {
  api: Api
  data: Pick<Data, "location">
  sessionID: string
  start: EnvironmentStart
  started: Started
}): Promise<string[]> {
  return undoStart({
    started: input.started,
    deps: startDeps({ api: input.api, data: input.data, environmentID: input.start.environmentID, sessionID: input.sessionID, cwd: input.start.target.cwd }),
  })
}
