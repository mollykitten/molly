import type { FileDiffInfo } from "@opencode/client/promise"
import { normalize } from "@opencode/session-ui/session-diff"
import { changeBlocks, newContents, oldContents, revertBlock } from "./blocks"

/** The parts of the server client a revert uses, so a revert can be tested against a stand-in. */
export type RevertClient = {
  session: {
    restore(input: {
      sessionID: string
      scope?: "turn" | "session"
      from?: string
      files: readonly string[]
    }): Promise<void>
  }
  file: {
    read(input: { path: string; location: { directory: string } }): Promise<Uint8Array>
  }
  experimental: {
    file: {
      write(input: { path: string; location: { directory: string }; payload: Uint8Array }): Promise<object>
    }
  }
}

/** The views a review can take; session and turn read the agent's own snapshots, git and branch read the repository. */
export type RevertMode = "git" | "branch" | "turn" | "session"

/** Why a revert did not happen. The view words each; none of them is a failure of the app itself. */
export type RevertFailure =
  /** The agent is working: the server refuses to move files under it. */
  | "busy"
  /** The file changed after the diff was drawn, so the diff no longer says what is in it. */
  | "stale"
  /** The diff holds only a window onto the file (or the file is new to a repository), so it cannot be put back from it. */
  | "unsupported"
  | "failed"

export class RevertError extends Error {
  override readonly name = "RevertError"

  constructor(
    readonly failure: RevertFailure,
    options?: ErrorOptions,
  ) {
    super(failure, options)
  }
}

// A caught value is whatever was thrown: the busy session arrives as an Error named by the server's tag.
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the argument of a catch clause
const isBusy = (error: unknown) => error instanceof Error && (error.name === "SessionBusyError" || /busy/i.test(error.message))

// oxlint-disable-next-line anti-slop/no-unknown-parameters -- the argument of a catch clause
const asFailure = (error: unknown) =>
  error instanceof RevertError ? error : new RevertError(isBusy(error) ? "busy" : "failed", { cause: error })

// A file that is not UTF-8 would come back altered from a round trip through text, so it is refused rather than written.
const decoder = new TextDecoder("utf-8", { fatal: true })

const encoder = new TextEncoder()

/**
 * Takes files and single changes of the review back. In the session and turn views the server restores the files from
 * the snapshot the agent took before the work, which also removes a file the agent created. In the git and branch views
 * the old side of the diff is written back, which cannot remove a file, so new files are left alone there. A single
 * change is put back by writing the file with that block taken out, and only while the file still is what the diff shows.
 */
export function createRevert(input: {
  client: () => RevertClient
  sessionID: () => string
  /** The user message whose turn the last-turn diff on screen was read for. */
  turn: () => string | undefined
  /** Whether the agent is working. Files it may be writing are not put back from here. */
  busy: () => boolean
  directory: () => string
  mode: () => RevertMode
  /** Called after a revert, so the diffs load again at once instead of waiting for a file event. */
  refresh: () => void
}) {
  const server = () => {
    const mode = input.mode()

    return mode === "session" || mode === "turn" ? mode : undefined
  }

  const canFile = (diff: Pick<FileDiffInfo, "file" | "patch" | "additions" | "deletions" | "status">) => {
    if (server()) return true

    return diff.status !== "added" && oldContents(normalize(diff).fileDiff) !== undefined
  }

  const canBlocks = (diff: Pick<FileDiffInfo, "file" | "patch" | "additions" | "deletions" | "status">) =>
    changeBlocks(normalize(diff).fileDiff).length > 0

  const read = (path: string) =>
    input
      .client()
      .file.read({ path, location: { directory: input.directory() } })
      .then(
        (bytes) => {
          try {
            return decoder.decode(bytes)
          } catch (cause) {
            throw new RevertError("unsupported", { cause })
          }
        },
        // A file that cannot be read is no longer what the diff shows.
        () => undefined,
      )

  const write = (path: string, contents: string) =>
    input
      .client()
      .experimental.file.write({ path, location: { directory: input.directory() }, payload: encoder.encode(contents) })

  const done = () => input.refresh()

  return {
    canFile,
    canBlocks,
    /** Puts one file back as it was before the work the view shows. */
    async file(diff: Pick<FileDiffInfo, "file" | "patch" | "additions" | "deletions" | "status">) {
      try {
        const scope = server()

        if (scope) {
          const from = scope === "turn" ? input.turn() : undefined

          // The last turn is named by its prompt: without one the server would take whatever turn is last now, which may
          // not be the one the view shows.
          if (scope === "turn" && from === undefined) throw new RevertError("stale")

          await input.client().session.restore({
            sessionID: input.sessionID(),
            scope,
            from,
            files: [diff.file],
          })
          done()

          return
        }

        const old = oldContents(normalize(diff).fileDiff)

        if (diff.status === "added" || old === undefined) throw new RevertError("unsupported")

        // The agent may be writing this very file: what is put back would be overwritten, or overwrite its work.
        if (input.busy()) throw new RevertError("busy")
        await write(diff.file, old)
        done()
      } catch (error) {
        throw asFailure(error)
      }
    },
    /** Puts one run of changed lines of a file back, the others staying as they are. */
    async block(diff: Pick<FileDiffInfo, "file" | "patch" | "additions" | "deletions" | "status">, index: number) {
      try {
        const view = normalize(diff).fileDiff
        const block = changeBlocks(view)[index]
        const expected = newContents(view)

        if (!block || expected === undefined) throw new RevertError("unsupported")

        // The agent may be writing this file: what is read now would be old by the time the write lands.
        if (input.busy()) throw new RevertError("busy")

        // A file the diff does not describe any more would lose edits that are not part of the change.
        const current = await read(diff.file)

        if (current !== expected) throw new RevertError("stale")

        // The agent may have started while the file was read.
        if (input.busy()) throw new RevertError("busy")

        await write(diff.file, revertBlock(view, block))
        done()
      } catch (error) {
        throw asFailure(error)
      }
    },
  }
}

export type Revert = ReturnType<typeof createRevert>
