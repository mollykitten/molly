import { existsSync, readdirSync, readFileSync } from "node:fs"
import { isAbsolute, join, resolve } from "node:path"
import type { RunSummary, TaskResult, Tokens } from "./types"
import { benchHome } from "./util"

const totalTokens = (t: Tokens) => t.input + t.output + t.reasoning + t.cacheRead + t.cacheWrite

export function loadSummary(dir: string): RunSummary {
  const file = join(dir, "summary.json")
  if (!existsSync(file)) throw new Error(`no summary.json in ${dir}`)
  const data = JSON.parse(readFileSync(file, "utf8")) as RunSummary
  if (data.version !== 1 || !Array.isArray(data.tasks)) throw new Error(`${file} is not a bench summary (version 1)`)
  return data
}

/** A run is named by its path, its timestamp directory, `latest`, or the label it was started with. */
export function resolveRun(ref: string, home = benchHome()): string {
  const runs = join(home, "runs")
  if (isAbsolute(ref) || ref.startsWith(".")) return resolve(ref)
  const names = existsSync(runs) ? readdirSync(runs).filter((n) => existsSync(join(runs, n, "summary.json"))).sort() : []
  if (ref === "latest") {
    const last = names.at(-1)
    if (!last) throw new Error("no finished runs yet")
    return join(runs, last)
  }
  if (names.includes(ref)) return join(runs, ref)
  const byLabel = names.filter((n) => {
    try {
      return loadSummary(join(runs, n)).config.label === ref
    } catch {
      return false
    }
  })
  if (byLabel.length) return join(runs, byLabel.at(-1)!)
  throw new Error(`no run called "${ref}" in ${runs}`)
}

type Row = string[]

function table(rows: Row[], md: boolean): string {
  if (md) {
    const [head, ...body] = rows
    const line = (r: Row) => `| ${r.join(" | ")} |`
    return [line(head!), `|${head!.map(() => " --- ").join("|")}|`, ...body.map(line)].join("\n")
  }
  const widths = rows[0]!.map((_, i) => Math.max(...rows.map((r) => (r[i] ?? "").length)))
  return rows.map((r) => r.map((c, i) => c.padEnd(widths[i]!)).join("  ").trimEnd()).join("\n")
}

const INFRA = new Set(["setup", "internal", "agent-error"])
const isInfra = (r?: TaskResult) => !!r && !r.pass && !!r.failure && INFRA.has(r.failure)
const mark = (r?: TaskResult) => (r ? (r.pass ? "pass" : r.failure ? `FAIL(${r.failure})` : "FAIL") : "-")
const secs = (r?: TaskResult) => (r ? `${Math.round(r.durationMs / 1000)}s` : "-")
const num = (n: number | undefined) => (n === undefined ? "-" : String(n))
const kilo = (n: number) => `${(n / 1000).toFixed(1)}k`

function verdict(a?: TaskResult, b?: TaskResult): string {
  if (!a || !b) return "only in one run"
  // A provider error or a broken setup says nothing about the model: do not award the task to either side.
  if (isInfra(a) || isInfra(b)) return "infra error, no verdict"
  if (a.pass === b.pass) return a.pass ? "same" : "both fail"
  return b.pass ? "B better" : "A better"
}

/** Side-by-side table of two runs, per task and in total. Totals only cover tasks present in both runs. */
export function renderCompare(a: RunSummary, b: RunSummary, md = false): string {
  const byId = (s: RunSummary) => new Map(s.tasks.map((t) => [t.id, t]))
  const A = byId(a)
  const B = byId(b)
  const ids = [...new Set([...A.keys(), ...B.keys()])].sort()
  const rows: Row[] = [["task", "A", "B", "time A", "time B", "tools A", "tools B", "tokens A", "tokens B", "verdict"]]
  for (const id of ids) {
    const x = A.get(id)
    const y = B.get(id)
    rows.push([
      id,
      mark(x),
      mark(y),
      secs(x),
      secs(y),
      num(x?.toolCalls),
      num(y?.toolCalls),
      x ? kilo(totalTokens(x.tokens)) : "-",
      y ? kilo(totalTokens(y.tokens)) : "-",
      verdict(x, y),
    ])
  }
  const common = ids.filter((id) => A.has(id) && B.has(id))
  const infra = (m: Map<string, TaskResult>) => common.filter((id) => isInfra(m.get(id))).length
  const sum = (m: Map<string, TaskResult>, f: (t: TaskResult) => number) => common.reduce((n, id) => n + f(m.get(id)!), 0)
  const passed = (m: Map<string, TaskResult>) => common.filter((id) => m.get(id)!.pass).length
  rows.push([
    `TOTAL (${common.length} common)`,
    `${passed(A)}/${common.length}`,
    `${passed(B)}/${common.length}`,
    `${Math.round(sum(A, (t) => t.durationMs) / 1000)}s`,
    `${Math.round(sum(B, (t) => t.durationMs) / 1000)}s`,
    String(sum(A, (t) => t.toolCalls)),
    String(sum(B, (t) => t.toolCalls)),
    kilo(sum(A, (t) => totalTokens(t.tokens))),
    kilo(sum(B, (t) => totalTokens(t.tokens))),
    "",
  ])
  const head = [
    `A: ${a.config.label} (${a.config.model}${a.config.promptSet ? ", molly prompt" : ", stock prompt"}${a.config.skills ? ", skills" : ""})`,
    `B: ${b.config.label} (${b.config.model}${b.config.promptSet ? ", molly prompt" : ", stock prompt"}${b.config.skills ? ", skills" : ""})`,
  ]
  const costA = sum(A, (t) => t.cost)
  const costB = sum(B, (t) => t.cost)
  const tail = costA || costB ? [`cost: A $${costA.toFixed(4)}, B $${costB.toFixed(4)}`] : ["cost: not reported by the provider"]
  const warn =
    infra(A) || infra(B)
      ? [`warning: ${infra(A)} task(s) in A and ${infra(B)} in B ended in infrastructure errors (provider, setup); the totals count them as failures.`]
      : []
  return [...head, "", table(rows, md), "", ...tail, ...warn].join("\n")
}
