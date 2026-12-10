import { Option, Schema } from "effect"
import { sameDirectory } from "@opencode/util/path"

// The place the last draft was in: its server, project and folder, and the worktree or folder it ran in. `/` and New
// session open the next draft there, the way they used to open the last project. Kept in this window's storage: it is a
// convenience, and a place that is gone falls back to the last project. A place written before projects had settings may
// still name an `environment`; it is ignored.

export type LastPlace = {
  server: string
  /** The draft's folder: a project's checkout, or a folder inside one. */
  directory: string
  /** The worktree or folder the session runs in when it is not the checkout itself. */
  worktree?: string
  /** The project the folder is in, when the server had told it. */
  projectID?: string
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

const Text = Schema.String.check(Schema.isNonEmpty())

// The stored place as written; a field of another type (or an old `environment`) is dropped, not an error.
const decodeStored = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({ server: Text, directory: Text, worktree: Schema.optionalKey(Schema.Unknown), projectID: Schema.optionalKey(Schema.Unknown) }),
  ),
)

const decodeText = Schema.decodeUnknownOption(Text)

const text = (value: Parameters<typeof decodeText>[0]) => Option.getOrUndefined(decodeText(value))

export function readLastPlace(from: Storage | undefined = storage()): LastPlace | undefined {
  try {
    return Option.match(decodeStored(from?.getItem(KEY) ?? "null"), {
      onNone: () => undefined,
      onSome: (stored) => ({ server: stored.server, directory: stored.directory, worktree: text(stored.worktree), projectID: text(stored.projectID) }),
    })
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

/** Where a new session starts: the last place a draft was in, or the Default Project the first launch made. */
export type StartFrom = "last" | "default"

const START_KEY = "molly.place.start"

/** The choice of Settings → Projects; anything but "default" is the last place. */
export function readStartFrom(from: Storage | undefined = storage()): StartFrom {
  try {
    return from?.getItem(START_KEY) === "default" ? "default" : "last"
  } catch {
    return "last"
  }
}

export function writeStartFrom(value: StartFrom, to: Storage | undefined = storage()) {
  try {
    to?.setItem(START_KEY, value)
  } catch {
    // Not kept; new sessions start in the last place.
  }
}

/**
 * The place a new draft starts from: the Default Project when that is the choice and its folder is there as a project the
 * server knows, else the last place. A Default Project that is gone (or a window without the desktop app) is no error.
 */
export function startPlace(input: {
  from: StartFrom
  last?: LastPlace
  /** The Default Project on the local server; absent where there is none. */
  defaultProject?: LastPlace
  known: (server: string, directory: string) => boolean
}): LastPlace | undefined {
  const chosen = input.from === "default" ? input.defaultProject : undefined

  return chosen && input.known(chosen.server, chosen.directory) ? chosen : input.last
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
 * Where the next draft opens. A project asked for by name wins, and takes the last place's worktree only when it is the
 * same folder; without one the last place is used while its server and project are still there.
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

/** A server as the next draft sees it: whether its project list has loaded, and whether it knows a folder. */
export type DraftServer = { key: string; loaded: boolean; knows: (directory: string) => boolean }

/**
 * Where the next draft opens, or "wait" while the last place's server is listed but still loading its projects (with
 * several servers a faster one would otherwise win). `fallback` marks a draft opened somewhere else than a last place
 * that exists: it must not overwrite that place until the user picks one.
 */
export type DraftTarget = { place: LastPlace; fallback: boolean } | "wait" | undefined

export function draftTarget(input: {
  last?: LastPlace
  /** The project asked for by key, or, with no key, the project to fall back to (the last used one, or the first). */
  asked?: { server: string; directory: string }
  byKey: boolean
  servers: readonly DraftServer[]
  /** Wait for a loading server instead of falling back: true for the redirect from `/` until its time is up. */
  patient: boolean
}): DraftTarget {
  const { last } = input

  const known = (server: string, directory: string) =>
    input.servers.some((item) => item.key === server && item.loaded && item.knows(directory))

  if (!input.byKey) {
    const remembered = nextDraftPlace({ last, known })

    if (remembered) return { place: remembered, fallback: false }

    const loading = last && input.servers.some((item) => item.key === last.server && !item.loaded)

    if (loading && input.patient) return "wait"
  }

  if (!input.asked) return undefined

  const place = nextDraftPlace({ asked: input.asked, last, known }) ?? input.asked

  return { place, fallback: !input.byKey && last !== undefined }
}

// Drafts opened by the fallback, with the place they opened in, for this window only.
const fallbacks = new Map<string, LastPlace>()

const samePlace = (a: LastPlace, b: LastPlace) =>
  a.server === b.server &&
  sameDirectory(a.directory, b.directory) &&
  (a.worktree ?? "") === (b.worktree ?? "")

export function markFallbackDraft(draftID: string, place: LastPlace) {
  fallbacks.set(draftID, place)
}

/**
 * Whether a fallback draft is still where it opened, so its place must not be written. Once the user moves it, the mark
 * is dropped and the draft writes its place like any other.
 */
export function keepsFallback(draftID: string, place: LastPlace) {
  const opened = fallbacks.get(draftID)

  if (!opened) return false

  if (samePlace(opened, place)) return true
  fallbacks.delete(draftID)

  return false
}
