import type { ImportResult, Preset, Presets } from "../projects/client"
import { importOutcome, selectedKeys, toggled } from "../projects/view"

/**
 * The Presets tab: Claude Desktop's presets, which the server's `molly.projects` import turns into the settings of
 * the project of each preset's folder. It is a flow of its own (own ticks, own button, own outcome) and it reads nothing until the tab is
 * first opened. Same shape as `machine.ts`: a pure transition, effects for a driver, an attempt on every wait.
 */

export type PresetsPhase =
  | { readonly type: "idle"; readonly attempt: number }
  | { readonly type: "loading"; readonly attempt: number }
  | { readonly type: "failed"; readonly attempt: number; readonly reason: string }
  | {
      readonly type: "ready"
      readonly attempt: number
      readonly presets: Presets
      readonly selection: ReadonlySet<string>
      readonly error?: string
    }
  | {
      readonly type: "importing"
      readonly attempt: number
      readonly presets: Presets
      readonly selection: ReadonlySet<string>
    }
  | {
      readonly type: "done"
      readonly attempt: number
      readonly imported: number
      readonly skipped: readonly { name: string; reason: string }[]
    }

export const PRESETS_CLOSED: PresetsPhase = Object.freeze({ type: "idle", attempt: 0 })

export type PresetsEvent =
  /** The tab opened: reads the presets the first time only. */
  | { readonly type: "load" }
  | { readonly type: "close" }
  | { readonly type: "loaded"; readonly attempt: number; readonly presets: Presets }
  | { readonly type: "load.failed"; readonly attempt: number; readonly reason: string }
  | { readonly type: "toggle"; readonly preset: Preset }
  | { readonly type: "import" }
  | { readonly type: "imported"; readonly attempt: number; readonly result: ImportResult }
  | { readonly type: "import.failed"; readonly attempt: number; readonly reason: string }
  /** From the outcome, or a failed read, to a fresh read. */
  | { readonly type: "again" }

export type PresetsEffect =
  | { readonly type: "presets"; readonly attempt: number }
  | { readonly type: "import"; readonly attempt: number; readonly keys: readonly string[] }

export type PresetsStep = { readonly state: PresetsPhase; readonly effects: readonly PresetsEffect[] }

const NONE: readonly PresetsEffect[] = Object.freeze([])

const stay = (state: PresetsPhase): PresetsStep => ({ state, effects: NONE })

const loading = (attempt: number): PresetsStep => ({
  state: { type: "loading", attempt },
  effects: [{ type: "presets", attempt }],
})

export function presetsTransition(state: PresetsPhase, event: PresetsEvent): PresetsStep {
  switch (event.type) {
    case "load":
      return state.type === "idle" ? loading(state.attempt + 1) : stay(state)

    case "close":
      return state.type === "idle" ? stay(state) : stay({ type: "idle", attempt: state.attempt + 1 })

    case "loaded":
      // Nothing starts ticked: an imported preset's folders become writable for the agent.
      return state.type === "loading" && state.attempt === event.attempt
        ? stay({ type: "ready", attempt: state.attempt, presets: event.presets, selection: new Set() })
        : stay(state)

    case "load.failed":
      return state.type === "loading" && state.attempt === event.attempt
        ? stay({ type: "failed", attempt: state.attempt, reason: event.reason })
        : stay(state)

    case "toggle": {
      if (state.type !== "ready") return stay(state)

      const selection = toggled(state.selection, event.preset)

      return selection.size === state.selection.size && [...selection].every((key) => state.selection.has(key))
        ? stay(state)
        : stay({ ...state, selection })
    }

    case "import": {
      if (state.type !== "ready") return stay(state)

      const keys = selectedKeys(state.presets.presets, state.selection)

      if (keys.length === 0) return stay(state)

      const attempt = state.attempt + 1

      return {
        state: { type: "importing", attempt, presets: state.presets, selection: state.selection },
        effects: [{ type: "import", attempt, keys }],
      }
    }

    case "imported":
      return state.type === "importing" && state.attempt === event.attempt
        ? stay({ type: "done", attempt: state.attempt, ...importOutcome(event.result) })
        : stay(state)

    case "import.failed":
      return state.type === "importing" && state.attempt === event.attempt
        ? stay({
            type: "ready",
            attempt: state.attempt,
            presets: state.presets,
            selection: state.selection,
            error: event.reason,
          })
        : stay(state)

    case "again":
      return state.type === "done" || state.type === "failed" ? loading(state.attempt + 1) : stay(state)
  }
}
