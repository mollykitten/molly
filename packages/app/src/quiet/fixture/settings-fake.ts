import { createSignal } from "solid-js"
import { createStore, produce } from "solid-js/store"
import type { MollySettings } from "@opencode/schema/molly-settings"
import type { SafetyActions, SafetyProps } from "../settings/model"
import { decisions, projects, safety } from "./settings"

type Writable<T> = T extends readonly (infer U)[] ? Writable<U>[] : T extends object ? { -readonly [K in keyof T]: Writable<T[K]> } : T

/**
 * A Safety page with a memory instead of a server, for the Lab: the actions change a copy of the sample state the way
 * the server's patches do. The fidelity suite clicks through it (`behavior.mjs`).
 */
export function createFakeSafety(verify: MollySettings.VerifyState = "trusted"): SafetyProps & { writes: string[] } {
  const initial = structuredClone(safety) as MollySettings.Safety
  const [state, setState] = createStore<Writable<MollySettings.Safety>>({ ...initial, verify: { ...initial.verify, state: verify } } as Writable<MollySettings.Safety>)
  const [filter, setFilter] = createSignal<MollySettings.DecisionFilter>("all")
  const writes: string[] = []

  const log = (entry: string) => writes.push(entry)

  const actions: SafetyActions = {
    setMode: (mode) => {
      log(`mode:${mode}`)
      setState(
        produce((draft) => {
          draft.sandbox.mode = mode
          draft.sandbox.classes.forEach((item) => (item.mode = mode))
        }),
      )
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

  const rows = () =>
    decisions.filter((row) =>
      filter() === "all"
        ? true
        : filter() === "asked"
          ? row.verdict === "asked"
          : filter() === "denied"
            ? row.verdict === "denied"
            : row.verdict.startsWith("escape"),
    )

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
