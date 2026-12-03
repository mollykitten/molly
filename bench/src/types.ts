export const CATEGORIES = ["bugfix", "feature", "refactor", "test", "question", "multifile"] as const
export type Category = (typeof CATEGORIES)[number]

/** A file the check copies in from the fix commit of the original repo, so it never lives in molly. */
export type OverlayFile = { path: string; sha256: string }

export type CommandCheck = {
  type: "command"
  /** Directory inside the snapshot the command runs in. Default: the repository root. */
  cwd?: string
  /** Shell command. Exit code 0 means the task passed. */
  run: string
  timeoutSec?: number
  /** Hidden test files taken from `task.fix` and written into the snapshot right before the check. */
  overlay?: OverlayFile[]
}

export type AnswerCheck = {
  type: "answer"
  /** Regular expressions (case-insensitive) that must all match the agent's final message. */
  all: string[]
  /** Regular expressions that must not match. */
  none?: string[]
}

export type Check = CommandCheck | AnswerCheck

export type Submodule = {
  /** Original repository of the submodule (a local path). The commit pinned by the snapshot's revision is exported. */
  repo: string
}

export type Task = {
  id: string
  title: string
  category: Category
  lang: "go" | "dart" | "ts"
  /** Local path of the original repository. Only read, never modified. */
  repo: string
  base: string
  /** The real commit the task was mined from. Used for overlay files and `validate`; never shown to the agent. */
  fix?: string
  submodules?: Record<string, Submodule>
  /** Shell commands run in the snapshot before the agent starts (not counted in the task time). */
  setup?: string[]
  check: Check
  timeoutSec?: number
  notes?: string
}

export type LoadedTask = Task & { prompt: string; dir: string }

export type Tokens = { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number }

export type TaskResult = {
  id: string
  pass: boolean
  /** Why the task did not pass: check failure, agent timeout, agent error, setup failure. */
  failure?: "check" | "timeout" | "agent-error" | "setup" | "modified-files" | "internal" | "budget"
  durationMs: number
  checkMs: number
  tokens: Tokens
  cost: number
  toolCalls: number
  agentExitCode: number | null
  timedOut: boolean
  transcript: string
  checkLog: string
  /** True when the isolated config actually loaded the molly-prompt plugin (log file written). */
  promptLoaded?: boolean
  /**
   * The model profile the agent's requests resolved to, read from the profile log: the id, `null` when profiles were
   * off (the log says none applied), `undefined` when there is no log at all (a build without profiles).
   */
  profile?: string | null
  error?: string
}

export type RunConfig = {
  label: string
  model: string
  agent?: string
  /** Directory with base.md (and optionally tools.md, compaction.md). Enables the molly prompt. */
  promptSet?: string
  /** Directory with skills copied into the isolated config. Absent means skills off. */
  skills?: string
  /**
   * Whether molly's per-model profiles apply: `on`, `off`, or absent for the build's own default (on). The only
   * difference between two arms of a profiles A/B must be this flag.
   */
  profiles?: "on" | "off"
  /** Keep molly's built-in prompt on without `--prompt-set` (which loads the user's external plugin instead). */
  builtinPrompt?: boolean
  bin: string
  /** Skip the agent: snapshot, setup and check only. Measures the floor of an agent that does nothing. */
  dryRun?: boolean
  parallel: number
  timeoutSec: number
  /** Stop the run when the provider-reported cost, summed over all tasks, reaches this many dollars. */
  maxCost?: number
  /** Stop the run when input + output + reasoning + cache-write tokens, summed over all tasks, reach this number. */
  maxTokens?: number
}

export type RunSummary = {
  version: 1
  config: RunConfig
  startedAt: string
  finishedAt: string
  /** False while the run is going and after an interrupted run; `compare` says so. */
  complete?: boolean
  plannedTasks?: number
  budget?: { maxCost?: number; maxTokens?: number; spentCost: number; spentTokens: number; stopped: boolean }
  tasks: TaskResult[]
  totals: {
    tasks: number
    passed: number
    durationMs: number
    tokens: Tokens
    cost: number
    toolCalls: number
  }
}
