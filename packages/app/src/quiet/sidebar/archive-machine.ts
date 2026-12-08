// The sidebar's Archive section: folded, or open and showing what each server keeps archived. Pure, so the order of loads,
// stale answers and unarchives is tested without a server; the controller runs its effects.

/** An archived session as the section lists it. */
export type ArchiveRow = { key: string; title: string; project: string; archived: number }

/**
 * `idle` is folded: nothing is asked. `loading` asks the servers (the last list stays on screen while the next comes), `ready`
 * holds the answer, `failed` means no server answered. `attempt` names the latest ask, so an older answer is dropped.
 * `unarchiving` holds the keys whose unarchive is on its way, in every phase: an Archive row and a search hit can both ask, and
 * the section can fold meanwhile. A key in it is not asked for again.
 */
export type ArchiveState =
  | { status: "idle"; attempt: number; unarchiving: readonly string[] }
  | { status: "loading"; attempt: number; unarchiving: readonly string[]; rows?: readonly ArchiveRow[] }
  | { status: "ready"; attempt: number; unarchiving: readonly string[]; rows: readonly ArchiveRow[] }
  | { status: "failed"; attempt: number; unarchiving: readonly string[] }

/**
 * `opened` and `closed` are the fold (`closed` also when the sidebar goes away); `refresh` asks again while open (the servers
 * changed, a session was archived or unarchived elsewhere); `removed` drops a row that was unarchived elsewhere, before the next
 * answer comes. `unarchive` starts the person's own unarchive, `unarchived` and `unarchiveFailed` are the server's answer.
 */
export type ArchiveEvent =
  | { type: "opened" }
  | { type: "closed" }
  | { type: "refresh" }
  | { type: "loaded"; attempt: number; rows: readonly ArchiveRow[] }
  | { type: "failed"; attempt: number }
  | { type: "removed"; key: string }
  | { type: "unarchive"; key: string }
  | { type: "unarchived"; key: string }
  | { type: "unarchiveFailed"; key: string }

/** `load` asks the servers, `cancel` drops the ask on its way, `unarchive` asks one server to bring a session back. */
export type ArchiveEffect = { type: "load"; attempt: number } | { type: "cancel" } | { type: "unarchive"; key: string }

export type ArchiveStep = { state: ArchiveState; effects: readonly ArchiveEffect[] }

export const initialArchive = (open: boolean): ArchiveStep => {
  const idle: ArchiveState = { status: "idle", attempt: 0, unarchiving: [] }

  return open ? load(idle, undefined) : same(idle)
}

export function transitionArchive(state: ArchiveState, event: ArchiveEvent): ArchiveStep {
  switch (event.type) {
    case "opened":
      return state.status === "idle" ? load(state, undefined) : same(state)
    case "closed":
      if (state.status === "idle") return same(state)

      return {
        state: { status: "idle", attempt: state.attempt, unarchiving: state.unarchiving },
        effects: state.status === "loading" ? [{ type: "cancel" }] : [],
      }
    case "refresh":
      return state.status === "idle" ? same(state) : load(state, rowsOf(state))
    case "loaded":
      return state.status === "loading" && state.attempt === event.attempt
        ? { state: { status: "ready", attempt: state.attempt, unarchiving: state.unarchiving, rows: event.rows }, effects: [] }
        : same(state)
    case "failed":
      return state.status === "loading" && state.attempt === event.attempt
        ? { state: { status: "failed", attempt: state.attempt, unarchiving: state.unarchiving }, effects: [] }
        : same(state)
    case "removed":
      return same(without(state, event.key))
    case "unarchive":
      return state.unarchiving.includes(event.key)
        ? same(state)
        : { state: { ...state, unarchiving: [...state.unarchiving, event.key] }, effects: [{ type: "unarchive", key: event.key }] }
    // The row leaves at once; the server's own `session.unarchived` event asks the servers again.
    case "unarchived":
      return same(without(settle(state, event.key), event.key))
    case "unarchiveFailed":
      return same(settle(state, event.key))
  }
}

/** What the section shows: whether it is open, its rows (`busy` while one is being unarchived), and the note in their place. */
export type ArchiveView = { open: boolean; rows: readonly (ArchiveRow & { busy?: boolean })[]; note?: "loading" | "empty" | "failed" }

export function archiveView(state: ArchiveState): ArchiveView {
  if (state.status === "idle") return { open: false, rows: [] }

  if (state.status === "failed") return { open: true, rows: [], note: "failed" }

  if (!state.rows) return { open: true, rows: [], note: "loading" }

  const rows = state.unarchiving.length === 0 ? state.rows : state.rows.map((row) => (state.unarchiving.includes(row.key) ? { ...row, busy: true } : row))

  return { open: true, rows, note: state.rows.length === 0 ? "empty" : undefined }
}

/** Whether the person's unarchive of this session is on its way: its Archive row and its search hit say so and ask nothing more. */
export const unarchiving = (state: ArchiveState, key: string) => state.unarchiving.includes(key)

const same = (state: ArchiveState): ArchiveStep => ({ state, effects: [] })

const rowsOf = (state: ArchiveState) => (state.status === "ready" || state.status === "loading" ? state.rows : undefined)

function load(state: ArchiveState, rows: readonly ArchiveRow[] | undefined): ArchiveStep {
  const attempt = state.attempt + 1

  return { state: { status: "loading", attempt, unarchiving: state.unarchiving, rows }, effects: [{ type: "load", attempt }] }
}

/** The state without the key among the unarchives on their way. */
const settle = (state: ArchiveState, key: string): ArchiveState =>
  state.unarchiving.includes(key) ? { ...state, unarchiving: state.unarchiving.filter((item) => item !== key) } : state

/** The state without the session's row; the same object when it had none. */
function without(state: ArchiveState, key: string): ArchiveState {
  if (state.status !== "ready" && state.status !== "loading") return state

  const rows = state.rows?.filter((row) => row.key !== key)

  return rows && rows.length !== state.rows?.length ? { ...state, rows } : state
}