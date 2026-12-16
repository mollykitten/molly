import type { MollySettings } from "@opencode/schema/molly-settings"

// View models of the Quiet settings pages. The components take these and nothing else, so the same markup runs on the
// server's answers (adapters in this folder) and on the artboards' sample content (`fixture/`).

export type SafetyView = MollySettings.Safety

/** A row of the decision log, the time already formatted for the reader. */
export type DecisionRow = {
  key: string
  time: string
  verdict: MollySettings.DecisionVerdict
  rule: string
  command: string
  agent: string
}

export type SafetyActions = {
  /** The permission mode new sessions start in. */
  setDefaultMode: (mode: MollySettings.PermissionMode) => void
  /** Advanced (Developer): run commands without the sandbox, for every agent. Not a permission mode. */
  setSandboxOff: (off: boolean) => void
  setNetwork: (on: boolean) => void
  setKeychain: (on: boolean) => void
  setGrayCases: (on: boolean) => void
  setClass: (name: MollySettings.AgentClass, mode: MollySettings.SandboxMode) => void
  setChecks: (mode: MollySettings.JudgeMode) => void
  setRounds: (rounds: number) => void
  trust: (hash: string) => void
  setFilter: (filter: MollySettings.DecisionFilter) => void
  /** Opens a file the page names, for its "Edit" and "Open the file" links. */
  openFile: (file: "sandbox" | "decisions" | "judge" | "verify") => void
  setProject: (key: string) => void
}

export const noSafetyActions: SafetyActions = {
  setDefaultMode() {},
  setSandboxOff() {},
  setNetwork() {},
  setKeychain() {},
  setGrayCases() {},
  setClass() {},
  setChecks() {},
  setRounds() {},
  trust() {},
  setFilter() {},
  openFile() {},
  setProject() {},
}

export type SafetyProps = {
  safety: SafetyView
  /** How the learner's changes land; absent while the plugin has not said, or when it is not there. */
  learning?: { apply: "auto" | "ask"; error?: string; onApply: (apply: "auto" | "ask") => void }
  decisions: readonly DecisionRow[]
  filter: MollySettings.DecisionFilter
  projects: readonly { key: string; name: string }[]
  project: string
  /** Disables the controls while a write is in flight. */
  busy?: boolean
  /** Whether this window can open the files the page names (a local desktop window); the links are dimmed without it. */
  canOpen?: boolean
  /** The last write's failure, shown under the controls. */
  error?: string
  actions: SafetyActions
}

/** The advanced sandbox switch of the Developer page. */
export type DeveloperSandboxProps = {
  off: boolean
  busy?: boolean
  error?: string
  onChange: (off: boolean) => void
}

export type BenchRunRow = {
  id: string
  label: string
  model: string
  prompt: MollySettings.BenchRun["prompt"]
  skills: boolean
  passed: number
  total: number
  costUsd: number | null
  durationSec: number
  /** "today 10:14", "yesterday", or a date, already formatted. */
  started: string
}

export type BenchProps = {
  runs: readonly BenchRunRow[]
  /** `~/.molly/bench/runs`, shown beside the task count. */
  dir: string
  tasks: number
  a: string | undefined
  b: string | undefined
  compare: MollySettings.BenchCompare | undefined
  /** The compare table's heading names, "stock-glm, stock prompt". */
  compareError?: string
  onPick: (slot: "a" | "b", id: string) => void
}
