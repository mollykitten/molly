import { createSignal } from "solid-js"
import { createStore, produce } from "solid-js/store"
import type { MollySettings } from "@opencode/schema/molly-settings"
import type { SafetyActions, SafetyProps } from "../settings/model"
import { decisions, projects, safety } from "./settings"

const FILTERS: Record<MollySettings.DecisionFilter, (verdict: MollySettings.DecisionVerdict) => boolean> = {
  all: () => true,
  asked: (verdict) => verdict === "asked",
  denied: (verdict) => verdict === "denied",
  escapes: (verdict) => verdict.startsWith("escape"),
}

type Writable<T> = T extends readonly (infer U)[] ? Writable<U>[] : T extends object ? { -readonly [K in keyof T]: Writable<T[K]> } : T

/**
 * A Safety page with a memory instead of a server, for the Lab: the actions change a copy of the sample state the way
 * the server's patches do. The fidelity suite clicks through it (`behavior.mjs`).
 */
export function createFakeSafety(verify: MollySettings.VerifyState = "trusted"): SafetyProps & { writes: string[] } {
  // SAFETY: a structured clone of the sample state has the sample's own type; `Writable` only drops its readonly marks.
  const initial = structuredClone(safety) as Writable<MollySettings.Safety>

  const [state, setState] = createStore<Writable<MollySettings.Safety>>({
    ...initial,
    verify: { ...initial.verify, state: verify },
  })

  const [filter, setFilter] = createSignal<MollySettings.DecisionFilter>("all")

  const writes: string[] = []

  const log = (entry: string) => writes.push(entry)

  const actions: SafetyActions = {
    setDefaultMode: (mode) => {
      log(`defaultMode:${mode}`)
      setState("sandbox", "defaultMode", mode)
    },
    setSandboxOff: (off) => {
      log(`sandboxOff:${off}`)
      setState("sandbox", "sandboxOff", off)
    },
    setNetwork: (network) => {
      log(`network:${network}`)
      setState("sandbox", "network", network)
    },
    setKeychain: (keychain) => {
      log(`keychain:${keychain}`)
      setState("sandbox", "keychain", keychain)
    },
    setGrayCases: (grayCases) => setState("sandbox", "grayCases", grayCases),
    setClass: (name, mode) => {
      log(`class:${name}:${mode}`)
      setState(
        produce((draft) => {
          const item = draft.sandbox.classes.find((entry) => entry.class === name)

          if (item) item.mode = mode
        }),
      )
    },
    setChecks: (mode) => {
      log(`checks:${mode}`)
      setState("judge", { mode, userMode: mode })
    },
    setRounds: (maxRounds) => setState("judge", "maxRounds", maxRounds),
    trust: (hash) => {
      log(`trust:${hash}`)
      setState("verify", "state", "trusted")
    },
    setFilter,
    openFile() {},
    setProject() {},
  }

  const rows = () => decisions.filter((row) => FILTERS[filter()](row.verdict))

  return {
    get safety() {
      return state
    },
    get decisions() {
      return rows()
    },
    get filter() {
      return filter()
    },
    projects,
    project: "sota-client",
    canOpen: true,
    actions,
    writes,
  }
}
