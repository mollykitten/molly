// The sidebar's Archive section: folded, or open and showing what each server keeps archived. Pure, so the order of loads,
// stale answers and unarchives is tested without a server; the controller runs its effects.

/** An archived session as the section lists it. */
export type ArchiveRow = { key: string; title: string; project: string; archived: number }

/**
 * `idle` is folded: nothing is asked. `loading` asks the servers (the last list stays on screen while the next comes), `ready`
 * holds the answer, `failed` means no server answered. `attempt` names the latest ask, so an older answer is dropped.
 */
export type ArchiveState =
  | { status: "idle"; attempt: number }
  | { status: "loading"; attempt: number; rows?: readonly ArchiveRow[] }
  | { status: "ready"; attempt: number; rows: readonly ArchiveRow[] }
  | { status: "failed"; attempt: number }

/**
 * `opened` and `closed` are the fold; `refresh` asks again while open (the servers changed, a session was archived or
 * unarchived); `removed` drops a row the person just unarchived, before the next answer comes.
 */
export type ArchiveEvent =
  | { type: "opened" }
  | { type: "closed" }
  | { type: "refresh" }
  | { type: "loaded"; attempt: number; rows: readonly ArchiveRow[] }
  | { type: "failed"; attempt: number }
  | { type: "removed"; key: string }

export type ArchiveEffect = { type: "load"; attempt: number }

export type ArchiveStep = { state: ArchiveState; effects: readonly ArchiveEffect[] }

export const initialArchive = (open: boolean): ArchiveStep =>
  open ? load({ status: "idle", attempt: 0 }, undefined) : { state: { status: "idle", attempt: 0 }, effects: [] }

export function transitionArchive(state: ArchiveState, event: ArchiveEvent): ArchiveStep {
  switch (event.type) {
    case "opened":
      return state.status === "idle" ? load(state, undefined) : same(state)
    case "closed":
      return state.status === "idle" ? same(state) : { state: { status: "idle", attempt: state.attempt }, effects: [] }
    case "refresh":
      return state.status === "idle" ? same(state) : load(state, rowsOf(state))
    case "loaded":
      return state.status === "loading" && state.attempt === event.attempt
        ? { state: { status: "ready", attempt: state.attempt, rows: event.rows }, effects: [] }
        : same(state)
    case "failed":
      return state.status === "loading" && state.attempt === event.attempt
        ? { state: { status: "failed", attempt: state.attempt }, effects: [] }
        : same(state)
    case "removed": {
      if (state.status !== "ready" && state.status !== "loading") return same(state)

      const rows = state.rows?.filter((row) => row.key !== event.key)

      return rows && rows.length !== state.rows?.length ? { state: { ...state, rows }, effects: [] } : same(state)
    }
  }
}

/** What the section shows: whether it is open, its rows, and the note in their place (loading, empty, failed). */
export type ArchiveView = { open: boolean; rows: readonly ArchiveRow[]; note?: "loading" | "empty" | "failed" }

export function archiveView(state: ArchiveState): ArchiveView {
  if (state.status === "idle") return { open: false, rows: [] }

  if (state.status === "failed") return { open: true, rows: [], note: "failed" }

  if (!state.rows) return { open: true, rows: [], note: "loading" }

  return { open: true, rows: state.rows, note: state.rows.length === 0 ? "empty" : undefined }
}

const same = (state: ArchiveState): ArchiveStep => ({ state, effects: [] })

const rowsOf = (state: ArchiveState) => (state.status === "ready" || state.status === "loading" ? state.rows : undefined)

function load(state: ArchiveState, rows: readonly ArchiveRow[] | undefined): ArchiveStep {
  const attempt = state.attempt + 1

  return { state: { status: "loading", attempt, rows }, effects: [{ type: "load", attempt }] }
}