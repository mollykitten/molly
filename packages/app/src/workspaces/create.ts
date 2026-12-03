import type { LocationGetOutput, OpenCodeClient } from "@opencode/client/promise"
import type { Data } from "@opencode/client/solid"
import { directoryName, uniqueName } from "@/new-session/workspace/plan"

export async function createWorktree(input: {
  api: Pick<OpenCodeClient, "location" | "vcs" | "worktree">
  data: Pick<Data, "location">
  directory: string
  project?: LocationGetOutput["project"]
  /** The ref the worktree starts from. */
  branch?: string
  /** The branch the worktree gets. An `auto` name (taken from the task) is numbered when a branch already has it. */
  newBranch?: { name: string; auto: boolean }
}) {
  const project = input.project ?? (await input.api.location.get({ location: { directory: input.directory } })).project

  const newBranch = input.newBranch && (await branchName(input.api, project.canonical, input.newBranch))

  const created = await input.api.worktree.create({
    projectID: project.id,
    from: project.canonical,
    branch: input.branch,
    ...(newBranch ? { newBranch, name: directoryName(newBranch) } : {}),
  })

  // Populate the client cache before the destination session mounts.
  await input.data.location.syncInfo({ directory: created.directory })

  return created.directory
}

// A name the user typed is used as it is, and git refuses it when a branch has it. One taken from the task is numbered.
async function branchName(api: Pick<OpenCodeClient, "vcs">, directory: string, wanted: { name: string; auto: boolean }) {
  if (!wanted.auto) return wanted.name
  const taken = await api.vcs.branch
    .list({ location: { directory }, search: wanted.name, limit: 50 })
    .then((response) => response.data)
    .catch(() => [])

  return uniqueName(wanted.name, taken)
}
