import { sameDirectory } from "@opencode/util/path"

// The place the last draft was in: its server and folder, the worktree or folder it ran in, and the saved environment it
// started in. `/` and New session open the next draft there, the way they used to open the last project. Kept in this
// window's storage: it is a convenience, and a place that is gone falls back to the last project.

export type LastPlace = {
  server: string
  /** The draft's folder: a project's checkout, or a folder inside one. */
  directory: string
  /** The worktree or folder the session runs in when it is not the checkout itself. */
  worktree?: string
  /** The saved environment, by id. */
  environment?: string
}

const KEY = "molly.place.last"

type Storage = Pick<globalThis.Storage, "getItem" | "setItem">

const storage = (): Storage | undefined => {
  try {
    return globalThis.localStorage
  } catch {
    return undefined
  }
}

const text = (value: unknown) => (typeof value === "string" && value.length > 0 ? value : undefined)

export function readLastPlace(from: Storage | undefined = storage()): LastPlace | undefined {
  try {
    const raw: unknown = JSON.parse(from?.getItem(KEY) ?? "null")

    if (!raw || typeof raw !== "object") return undefined
    const record = raw as Record<string, unknown>
    const server = text(record.server)
    const directory = text(record.directory)

    if (!server || !directory) return undefined

    return { server, directory, worktree: text(record.worktree), environment: text(record.environment) }
  } catch {
    return undefined
  }
}

export function writeLastPlace(place: LastPlace, to: Storage | undefined = storage()) {
  try {
    to?.setItem(KEY, JSON.stringify(place))
  } catch {
    // Not kept; the next draft opens in the last project as before.
  }
}

/** The worktree a draft keeps: a folder of its own, never "main" or a worktree still to be made. */
export const keptWorktree = (selection: string | undefined) =>
  selection && selection !== "main" && selection !== "create" ? selection : undefined

/**
 * Whether a started session counts as local for the project's "last used" default: the checkout or any plain folder
 * (a subfolder from "Choose folder…"). Only a new worktree or one of the project's worktrees counts as a worktree, so a
 * session in a subfolder does not turn the next draft's default into "New worktree".
 */
export const startedLocally = (selection: string, root: string, worktrees: readonly string[]) =>
  selection === "main" ||
  sameDirectory(selection, root) ||
  (selection !== "create" && !worktrees.some((item) => sameDirectory(item, selection)))

/**
 * Where the next draft opens. A project asked for by name wins, and takes the last place's worktree and environment only
 * when it is the same folder; without one the last place is used while its server and project are still there.
 */
export function nextDraftPlace(input: {
  /** The project the caller asked for (`server` and checkout), if any. */
  asked?: { server: string; directory: string }
  last?: LastPlace
  /** Whether the server is listed and knows a project for the folder. */
  known: (server: string, directory: string) => boolean
}): LastPlace | undefined {
  const last = input.last

  if (input.asked) {
    const same = last && last.server === input.asked.server && sameDirectory(last.directory, input.asked.directory)

    return same ? { ...last, directory: input.asked.directory } : input.asked
  }

  return last && input.known(last.server, last.directory) ? last : undefined
}
