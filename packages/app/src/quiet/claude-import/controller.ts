import { createSignal, onCleanup } from "solid-js"
import type { Preset } from "../environments/client"
import type { Action, Item } from "./client"
import { importDriver, presetsDriver, type ClaudeImportDeps } from "./driver"
import { CLOSED, type Phase } from "./machine"
import { PRESETS_CLOSED, type PresetsPhase } from "./presets"
import type { Bulk } from "./view"

/** What the panel asks for. Every one is a plain event for a machine; nothing waits for an answer here, the phase says where it is. */
export type ClaudeImportActions = {
  /** The panel is on screen: reads the sources the first time (a no-op while it is open). */
  open: () => void
  /** The panel is gone: whatever is still on its way is dropped. */
  close: () => void
  rescan: () => void
  toggle: (item: Item) => void
  setAction: (item: Item, action: Action) => void
  /** The tickable items of the tab that is open. */
  toggleAll: (items: readonly Item[]) => void
  toggleNew: (items: readonly Item[]) => void
  setGroup: (items: readonly Item[], action: Bulk) => void
  apply: () => void
  /** From the report back to the list. */
  more: () => void
  dismissError: () => void
  presets: {
    load: () => void
    toggle: (preset: Preset) => void
    import: () => void
    again: () => void
  }
}

export type ClaudeImportController = {
  readonly phase: () => Phase
  readonly presets: () => PresetsPhase
  readonly actions: ClaudeImportActions
}

/**
 * The two machines of the screen on signals. Each holds a whole immutable phase and replaces it, so a signal (not a store,
 * which would merge one variant into the other) is the right box. `initial` lets the Lab open a state without a click.
 */
export function createClaudeImportController(
  deps: ClaudeImportDeps,
  initial: { phase?: Phase; presets?: PresetsPhase } = {},
): ClaudeImportController {
  const [phase, setPhase] = createSignal<Phase>(initial.phase ?? CLOSED)
  const [presets, setPresets] = createSignal<PresetsPhase>(initial.presets ?? PRESETS_CLOSED)

  const scan = importDriver(deps, setPhase, phase())
  const list = presetsDriver(deps, setPresets, presets())

  const actions: ClaudeImportActions = {
    open: () => scan.dispatch({ type: "open" }),
    close: () => {
      scan.dispatch({ type: "close" })
      list.dispatch({ type: "close" })
    },
    rescan: () => scan.dispatch({ type: "rescan" }),
    toggle: (item) => scan.dispatch({ type: "toggle", item }),
    setAction: (item, action) => scan.dispatch({ type: "action", item, action }),
    toggleAll: (items) => scan.dispatch({ type: "toggle.all", items }),
    toggleNew: (items) => scan.dispatch({ type: "toggle.new", items }),
    setGroup: (items, action) => scan.dispatch({ type: "group", items, action }),
    apply: () => scan.dispatch({ type: "apply" }),
    more: () => scan.dispatch({ type: "more" }),
    dismissError: () => scan.dispatch({ type: "dismiss" }),
    presets: {
      load: () => list.dispatch({ type: "load" }),
      toggle: (preset) => list.dispatch({ type: "toggle", preset }),
      import: () => list.dispatch({ type: "import" }),
      again: () => list.dispatch({ type: "again" }),
    },
  }

  onCleanup(actions.close)

  return { phase, presets, actions }
}
