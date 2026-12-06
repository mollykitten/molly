import type { Action, Choice, Item, Report, Scan } from "./client"
import { NOTHING, choicesOf, count, reconcile, setAction, setGroup, toggle, toggleAll, toggleNew, type Bulk, type Selection } from "./view"

/**
 * The life of the import screen, with no window and no server in it: nothing is read until `open`, a scan answers once, an
 * answer that is not the last one asked for is dropped (`attempt`), and the screen always ends in a phase the user can see.
 * `driver.ts` turns the effects into calls and their answers back into events.
 */

export type Phase =
  /** Closed. `attempt` is the last one asked for, so an answer that comes late after a reopen cannot pass for the new one. */
  | { readonly type: "idle"; readonly attempt: number }
  /** Reading. A scan again keeps the list that was on screen and what was ticked on it. */
  | { readonly type: "scanning"; readonly attempt: number; readonly scan?: Scan; readonly selection: Selection }
  /** `error` is the last thing that went wrong while the list stayed usable (a failed apply or a failed scan again). */
  | {
      readonly type: "ready"
      readonly attempt: number
      readonly scan: Scan
      readonly selection: Selection
      readonly error?: string
    }
  | { readonly type: "applying"; readonly attempt: number; readonly scan: Scan; readonly selection: Selection }
  /** What was copied. The list is read again behind it; until that answers `scan` is absent, and a failed read is not shown here. */
  | { readonly type: "report"; readonly attempt: number; readonly report: Report; readonly scan?: Scan }
  | { readonly type: "failed"; readonly attempt: number; readonly reason: string }

export const CLOSED: Phase = Object.freeze({ type: "idle", attempt: 0 })

export type Event =
  | { readonly type: "open" }
  | { readonly type: "close" }
  | { readonly type: "rescan" }
  | { readonly type: "scanned"; readonly attempt: number; readonly scan: Scan }
  | { readonly type: "scan.failed"; readonly attempt: number; readonly reason: string }
  | { readonly type: "toggle"; readonly item: Item }
  | { readonly type: "action"; readonly item: Item; readonly action: Action }
  | { readonly type: "toggle.all"; readonly items: readonly Item[] }
  | { readonly type: "toggle.new"; readonly items: readonly Item[] }
  | { readonly type: "group"; readonly items: readonly Item[]; readonly action: Bulk }
  | { readonly type: "apply" }
  | { readonly type: "applied"; readonly attempt: number; readonly report: Report }
  | { readonly type: "apply.failed"; readonly attempt: number; readonly reason: string }
  /** From the report back to the list. */
  | { readonly type: "more" }
  | { readonly type: "dismiss" }

export type Effect =
  | { readonly type: "scan"; readonly attempt: number }
  | { readonly type: "apply"; readonly attempt: number; readonly choices: readonly Choice[] }

export type Step = { readonly state: Phase; readonly effects: readonly Effect[] }

const NONE: readonly Effect[] = Object.freeze([])

const stay = (state: Phase): Step => ({ state, effects: NONE })

const scanning = (attempt: number, scan: Scan | undefined, selection: Selection): Step => ({
  state: { type: "scanning", attempt, scan, selection },
  effects: [{ type: "scan", attempt }],
})

export function transition(state: Phase, event: Event): Step {
  switch (event.type) {
    case "open":
      return state.type === "idle" ? scanning(state.attempt + 1, undefined, NOTHING) : stay(state)

    case "close":
      // The attempt moves on, so nothing that is still on its way is taken for an answer to the next opening.
      return state.type === "idle" ? stay(state) : stay({ type: "idle", attempt: state.attempt + 1 })

    case "rescan":
      if (state.type === "ready") return scanning(state.attempt + 1, state.scan, state.selection)

      if (state.type === "failed") return scanning(state.attempt + 1, undefined, NOTHING)

      return stay(state)

    case "scanned":
      if (state.type === "scanning" && state.attempt === event.attempt) {
        return stay({
          type: "ready",
          attempt: state.attempt,
          scan: event.scan,
          selection: reconcile(state.selection, event.scan),
        })
      }

      if (state.type === "report" && state.attempt === event.attempt) return stay({ ...state, scan: event.scan })

      return stay(state)

    case "scan.failed":
      if (state.type === "scanning" && state.attempt === event.attempt) {
        return stay(
          state.scan
            ? {
                type: "ready",
                attempt: state.attempt,
                scan: state.scan,
                selection: state.selection,
                error: event.reason,
              }
            : { type: "failed", attempt: state.attempt, reason: event.reason },
        )
      }

      // The report is what the user came for; a list that could not be read again waits for "Import more".
      return stay(state)

    case "toggle":
      return ready(state, toggle(state.type === "ready" ? state.selection : NOTHING, event.item))

    case "action":
      return ready(state, setAction(state.type === "ready" ? state.selection : NOTHING, event.item, event.action))

    case "toggle.all":
      return ready(state, toggleAll(state.type === "ready" ? state.selection : NOTHING, event.items))

    case "toggle.new":
      return ready(state, toggleNew(state.type === "ready" ? state.selection : NOTHING, event.items))

    case "group":
      return ready(state, setGroup(state.type === "ready" ? state.selection : NOTHING, event.items, event.action))

    case "apply": {
      if (state.type !== "ready" || count(state.selection) === 0) return stay(state)

      const choices = choicesOf(state.selection, state.scan)

      if (choices.length === 0) return stay(state)

      const attempt = state.attempt + 1

      return {
        state: { type: "applying", attempt, scan: state.scan, selection: state.selection },
        effects: [{ type: "apply", attempt, choices }],
      }
    }

    case "applied": {
      if (state.type !== "applying" || state.attempt !== event.attempt) return stay(state)

      const attempt = state.attempt + 1

      return { state: { type: "report", attempt, report: event.report }, effects: [{ type: "scan", attempt }] }
    }

    case "apply.failed":
      if (state.type !== "applying" || state.attempt !== event.attempt) return stay(state)

      return stay({
        type: "ready",
        attempt: state.attempt,
        scan: state.scan,
        selection: state.selection,
        error: event.reason,
      })

    case "more":
      if (state.type !== "report") return stay(state)

      return state.scan
        ? stay({ type: "ready", attempt: state.attempt, scan: state.scan, selection: NOTHING })
        : scanning(state.attempt + 1, undefined, NOTHING)

    case "dismiss":
      return state.type === "ready" && state.error !== undefined
        ? stay({ type: "ready", attempt: state.attempt, scan: state.scan, selection: state.selection })
        : stay(state)
  }
}

/** A change of the ticks is a change of the ready list only; anything else (a click that lands as the list goes away) is nothing. */
function ready(state: Phase, selection: Selection): Step {
  if (state.type !== "ready" || state.selection === selection) return stay(state)

  return stay({ type: "ready", attempt: state.attempt, scan: state.scan, selection, error: state.error })
}

// What the screen reads from a phase, so it never branches on the variants itself.

/** The list on screen: the one a scan again or an apply keeps showing, or the fresh one behind a report. */
export function scanOf(state: Phase): Scan | undefined {
  return state.type === "ready" || state.type === "applying" || state.type === "report" || state.type === "scanning"
    ? state.scan
    : undefined
}

export function selectionOf(state: Phase): Selection {
  return state.type === "ready" || state.type === "applying" || state.type === "scanning" ? state.selection : NOTHING
}

/** A call is on its way (a first read, a read again, an apply): the ticks wait. */
export const isBusy = (state: Phase) => state.type === "scanning" || state.type === "applying"

/** Nothing to show yet but a wait: before the first answer, or while the panel has only just been asked to open. */
export const isLoading = (state: Phase) =>
  state.type === "idle" || (state.type === "scanning" && state.scan === undefined)

export const errorOf = (state: Phase) => (state.type === "ready" ? state.error : undefined)

export const failureOf = (state: Phase) => (state.type === "failed" ? state.reason : undefined)
