import type { ImportResult, Presets } from "../environments/client"
import { failureMessage } from "../environments/client"
import type { Choice, Report, Scan } from "./client"
import { CLOSED, transition, type Effect, type Event, type Phase } from "./machine"
import { PRESETS_CLOSED, presetsTransition, type PresetsEffect, type PresetsEvent, type PresetsPhase } from "./presets"

/**
 * The edge of the two machines: what a screen needs from the server, as plain async functions, and the thin loops that
 * turn a machine's effects into those calls and their answers back into events. No window, no signals: the screen gives
 * `onChange` the setter of its own signal.
 */

export type ClaudeImportDeps = {
  /** All four sources in one call: ticks on one tab must survive a scan, and a scan of one source would drop the others. */
  scan(): Promise<Scan>
  apply(choices: readonly Choice[]): Promise<Report>
  presets(): Promise<Presets>
  importPresets(keys: readonly string[]): Promise<ImportResult>
}

export type Driver<State, Ev> = {
  readonly state: () => State
  readonly dispatch: (event: Ev) => void
}

/** A machine and the effects it asks for: the state is replaced before the effects run, and each one reports back as an event. */
export function createDriver<State, Ev, Fx>(
  initial: State,
  step: (state: State, event: Ev) => { state: State; effects: readonly Fx[] },
  run: (effect: Fx, dispatch: (event: Ev) => void) => void,
  onChange: (state: State) => void,
): Driver<State, Ev> {
  let state = initial

  const dispatch = (event: Ev) => {
    const next = step(state, event)

    if (next.state !== state) {
      state = next.state
      onChange(state)
    }

    for (const effect of next.effects) run(effect, dispatch)
  }

  return { state: () => state, dispatch }
}

/** A call that may throw before it returns a promise (a server that is not there yet) fails the same way as one that rejects. */
const attempt = async <T>(call: () => Promise<T>) => call()

export function importDriver(
  deps: ClaudeImportDeps,
  onChange: (state: Phase) => void,
  initial: Phase = CLOSED,
): Driver<Phase, Event> {
  return createDriver<Phase, Event, Effect>(
    initial,
    transition,
    (effect, dispatch) => {
      if (effect.type === "scan") {
        attempt(() => deps.scan()).then(
          (scan) => dispatch({ type: "scanned", attempt: effect.attempt, scan }),
          (failure) => dispatch({ type: "scan.failed", attempt: effect.attempt, reason: failureMessage(failure) }),
        )

        return
      }

      attempt(() => deps.apply(effect.choices)).then(
        (report) => dispatch({ type: "applied", attempt: effect.attempt, report }),
        (failure) => dispatch({ type: "apply.failed", attempt: effect.attempt, reason: failureMessage(failure) }),
      )
    },
    onChange,
  )
}

export function presetsDriver(
  deps: Pick<ClaudeImportDeps, "presets" | "importPresets">,
  onChange: (state: PresetsPhase) => void,
  initial: PresetsPhase = PRESETS_CLOSED,
): Driver<PresetsPhase, PresetsEvent> {
  return createDriver<PresetsPhase, PresetsEvent, PresetsEffect>(
    initial,
    presetsTransition,
    (effect, dispatch) => {
      if (effect.type === "presets") {
        attempt(() => deps.presets()).then(
          (presets) => dispatch({ type: "loaded", attempt: effect.attempt, presets }),
          (failure) => dispatch({ type: "load.failed", attempt: effect.attempt, reason: failureMessage(failure) }),
        )

        return
      }

      attempt(() => deps.importPresets(effect.keys)).then(
        (result) => dispatch({ type: "imported", attempt: effect.attempt, result }),
        (failure) => dispatch({ type: "import.failed", attempt: effect.attempt, reason: failureMessage(failure) }),
      )
    },
    onChange,
  )
}
