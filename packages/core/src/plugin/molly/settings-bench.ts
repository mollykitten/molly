export * as SettingsBench from "./settings-bench.js"

import { Option, Schema } from "effect"
import { lstatSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import { MollyHome } from "./home.js"

/**
 * The bench's results as the settings page reads them. The bench itself lives in `bench/` and is not imported here: this
 * repeats the part of its summary format the page needs (see `bench/src/types.ts`), and the verdict rules of
 * `bench/src/compare.ts`. Read only: nothing here writes under the bench directory.
 */

const Tokens = Schema.Struct({
  input: Schema.Number,
  output: Schema.Number,
  reasoning: Schema.Number,
  cacheWrite: Schema.Number,
})
const Task = Schema.Struct({
  id: Schema.String,
  pass: Schema.Boolean,
  durationMs: Schema.Number,
  tokens: Tokens,
  cost: Schema.Number,
  toolCalls: Schema.Number,
})
const Summary = Schema.Struct({
  version: Schema.Literal(1),
  config: Schema.Struct({
    label: Schema.String,
    model: Schema.optionalKey(Schema.String),
    promptSet: Schema.optionalKey(Schema.String),
    skills: Schema.optionalKey(Schema.String),
    dryRun: Schema.optionalKey(Schema.Boolean),
  }),
  startedAt: Schema.String,
  tasks: Schema.Array(Task),
})
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Summary))

type Summary = typeof Summary.Type
type TaskResult = typeof Task.Type

export interface Run {
  readonly id: string
  readonly label: string
  readonly model: string
  readonly prompt: "stock" | "molly" | "none"
  readonly skills: boolean
  readonly passed: number
  readonly total: number
  readonly costUsd: number | null
  readonly durationSec: number
  readonly startedAt: number
  readonly dryRun: boolean
}

type Verdict = "a-better" | "b-better" | "same" | "both-fail" | "one-run"

export interface TaskNumbers {
  readonly pass: boolean
  readonly durationSec: number
  readonly toolCalls: number
  readonly tokens: number
}

export interface Row {
  readonly task: string
  readonly a?: TaskNumbers
  readonly b?: TaskNumbers
  readonly verdict: Verdict
}

export interface Totals {
  readonly common: number
  readonly aPassed: number
  readonly bPassed: number
  readonly aDurationSec: number
  readonly bDurationSec: number
  readonly aToolCalls: number
  readonly bToolCalls: number
  readonly aTokens: number
  readonly bTokens: number
}

export interface Comparison {
  readonly a: Run
  readonly b: Run
  readonly rows: ReadonlyArray<Row>
  readonly totals: Totals
}

/** `MOLLY_BENCH_HOME` overrides the bench directory outright, as in the bench itself; otherwise `$MOLLY_HOME/bench`. */
export function benchDir(env: Record<string, string | undefined> = process.env): string {
  const own = env.MOLLY_BENCH_HOME?.trim()
  return own ? path.resolve(own) : path.join(MollyHome.dir(env), "bench")
}

export const runsDir = (env: Record<string, string | undefined> = process.env) => path.join(benchDir(env), "runs")

/** A run is a directory name inside `runs/`: no separators, no `..`, no leading dot, nothing absolute. */
export const validId = (id: string) => /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(id) && !id.includes("..")

/** Tokens billed at full price: cache reads are left out, as in `bench compare`. */
const workTokens = (tokens: TaskResult["tokens"]) => tokens.input + tokens.output + tokens.reasoning + tokens.cacheWrite
const seconds = (ms: number) => Math.round(ms / 1000)

function describe(id: string, summary: Summary, file: string): Run {
  const dryRun = summary.config.dryRun === true
  const cost = summary.tasks.reduce((total, task) => total + task.cost, 0)
  const started = Date.parse(summary.startedAt)
  return {
    id,
    label: summary.config.label,
    model: dryRun || !summary.config.model ? "no model" : summary.config.model,
    prompt: dryRun ? "none" : summary.config.promptSet ? "molly" : "stock",
    skills: Boolean(summary.config.skills),
    passed: summary.tasks.filter((task) => task.pass).length,
    total: summary.tasks.length,
    costUsd: cost > 0 ? cost : null,
    durationSec: seconds(summary.tasks.reduce((total, task) => total + task.durationMs, 0)),
    startedAt: Number.isFinite(started) ? started : statSync(file).mtimeMs,
    dryRun,
  }
}

/** One finished run by its directory name, or nothing: unknown name, not a directory, a link, or no readable summary. */
export function load(id: string, env: Record<string, string | undefined> = process.env): { run: Run; summary: Summary } | undefined {
  if (!validId(id)) return undefined
  const directory = path.join(runsDir(env), id)
  const file = path.join(directory, "summary.json")
  try {
    // A symlink could point anywhere; only real directories under runs/ count.
    if (!lstatSync(directory).isDirectory()) return undefined
    const summary = Option.getOrUndefined(decode(readFileSync(file, "utf8")))
    return summary === undefined ? undefined : { run: describe(id, summary, file), summary }
  } catch {
    return undefined
  }
}

/** Finished runs (a directory with a readable `summary.json`), newest first. */
export function runs(env: Record<string, string | undefined> = process.env): Run[] {
  let names: string[]
  try {
    names = readdirSync(runsDir(env), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return []
  }
  return names
    .flatMap((name) => {
      const loaded = load(name, env)
      return loaded ? [loaded.run] : []
    })
    .sort((a, b) => b.startedAt - a.startedAt || (a.id < b.id ? 1 : -1))
}

// A provider error or a broken setup says nothing about the model, but the totals count it as a failure, so the row
// stays a plain pass/fail comparison.
function verdict(a?: TaskResult, b?: TaskResult): Verdict {
  if (!a || !b) return "one-run"
  if (a.pass === b.pass) return a.pass ? "same" : "both-fail"
  return b.pass ? "b-better" : "a-better"
}

const numbers = (task: TaskResult): TaskNumbers => ({
  pass: task.pass,
  durationSec: seconds(task.durationMs),
  toolCalls: task.toolCalls,
  tokens: workTokens(task.tokens),
})

/** Two runs task by task, and the totals over the tasks both have. Undefined when either id is not a finished run. */
export function compare(a: string, b: string, env: Record<string, string | undefined> = process.env): Comparison | undefined {
  const left = load(a, env)
  const right = load(b, env)
  if (!left || !right) return undefined
  const byId = (summary: Summary) => new Map(summary.tasks.map((task) => [task.id, task]))
  const A = byId(left.summary)
  const B = byId(right.summary)
  const ids = [...new Set([...A.keys(), ...B.keys()])].sort()
  const rows: Row[] = ids.map((task) => {
    const x = A.get(task)
    const y = B.get(task)
    return { task, ...(x ? { a: numbers(x) } : {}), ...(y ? { b: numbers(y) } : {}), verdict: verdict(x, y) }
  })
  const common = ids.filter((id) => A.has(id) && B.has(id))
  const sum = (map: Map<string, TaskResult>, pick: (task: TaskResult) => number) =>
    common.reduce((total, id) => total + pick(map.get(id)!), 0)
  const passed = (map: Map<string, TaskResult>) => common.filter((id) => map.get(id)!.pass).length
  return {
    a: left.run,
    b: right.run,
    rows,
    totals: {
      common: common.length,
      aPassed: passed(A),
      bPassed: passed(B),
      aDurationSec: seconds(sum(A, (task) => task.durationMs)),
      bDurationSec: seconds(sum(B, (task) => task.durationMs)),
      aToolCalls: sum(A, (task) => task.toolCalls),
      bToolCalls: sum(B, (task) => task.toolCalls),
      aTokens: sum(A, (task) => workTokens(task.tokens)),
      bTokens: sum(B, (task) => workTokens(task.tokens)),
    },
  }
}
