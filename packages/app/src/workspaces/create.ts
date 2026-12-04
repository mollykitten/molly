import type { LocationGetOutput, OpenCodeClient } from "@opencode/client/promise"
import type { Data } from "@opencode/client/solid"
import { directoryName, uniqueName } from "@/new-session/workspace/plan"

type Input = {
  api: Pick<OpenCodeClient, "location" | "vcs" | "worktree">
  data: Pick<Data, "location">
  directory: string
  project?: LocationGetOutput["project"]
  /** The ref the worktree starts from. */
  branch?: string
  /** The branch the worktree gets. An `auto` name (taken from the task) is numbered when a branch already has it. */
  newBranch?: { name: string; auto: boolean }
}

/** A branch that was made between asking for the list of names and making the worktree. */
const exists = (error: unknown) => /already exists|already used by/i.test(error instanceof Error ? error.message : JSON.stringify(error))

const MAX_TRIES = 10

/** The worktree and the branch it was made on (absent for a detached one). */
export async function createWorktreeOn(input: Input): Promise<{ directory: string; branch?: string }> {
  const project = input.project ?? (await input.api.location.get({ location: { directory: input.directory } })).project
  const tried = new Set<string>()

  for (let attempt = 0; ; attempt++) {
    const newBranch = input.newBranch && (await branchName(input.api, project.canonical, input.newBranch, tried))

    try {
      const created = await input.api.worktree.create({
        projectID: project.id,
        from: project.canonical,
        branch: input.branch,
        // The directory is named after the branch, so the two never part.
        ...(newBranch ? { newBranch, name: directoryName(newBranch) } : {}),
      })

      // Populate the client cache before the destination session mounts.
      await input.data.location.syncInfo({ directory: created.directory })

      return { directory: created.directory, ...(newBranch ? { branch: newBranch } : {}) }
    } catch (error) {
      // A name taken from the task is numbered again when someone made the branch first; a typed one is the user's to fix.
      if (!newBranch || !input.newBranch?.auto || attempt + 1 >= MAX_TRIES || !exists(error)) throw error
      tried.add(newBranch)
    }
  }
}

export async function createWorktree(input: Input) {
  return (await createWorktreeOn(input)).directory
}

// A name the user typed is used as it is, and git refuses it when a branch has it. One taken from the task is numbered.
async function branchName(api: Pick<OpenCodeClient, "vcs">, directory: string, wanted: { name: string; auto: boolean }, tried: ReadonlySet<string>) {
  if (!wanted.auto) return wanted.name
  const taken = await api.vcs.branch
    .list({ location: { directory }, search: wanted.name, limit: 50 })
    .then((response) => response.data)
    .catch(() => [])

  return uniqueName(wanted.name, [...taken, ...tried])
}
