#!/usr/bin/env bun
import { parseArgs } from "node:util"
import { resolve } from "node:path"
import { loadSummary, renderCompare, resolveRun } from "./src/compare"
import { resolveBin, runAll, validateTaskRun } from "./src/runner"
import { loadAllTasks, selectTasks } from "./src/tasks"
import type { RunConfig } from "./src/types"
import { blobHash, q } from "./src/snapshot"
import { TASKS_DIR } from "./src/tasks"
import { expandHome, installSignalHandlers, parsePositive, pool, runCmd } from "./src/util"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"

const USAGE = `molly bench

  bun bench/run.ts list [--json]
  bun bench/run.ts validate [--tasks <ids|prefix*|all>]
  bun bench/run.ts run --model <provider/model> [--tasks <ids|prefix*|all>] [--limit N]
                       [--label name] [--agent name] [--prompt-set dir] [--skills dir]
                       [--parallel N] [--timeout seconds] [--bin path]
                       [--max-cost usd] [--max-tokens N]
                       [--provider-config path] [--plugin dir]
  bun bench/run.ts run --dry-run [--tasks ...]   # no model: snapshot + check only (floor of a do-nothing agent)
  bun bench/run.ts compare <runA> <runB> [--md]
  bun bench/run.ts scaffold --id <id> --repo <path> --fix <commit> --category <c> --lang <go|dart|ts>
                            --run "<check command>" [--cwd dir] [--overlay "path1,path2"] [--base <commit>]
                            [--title "..."] [--submodule "kittencore=~/dev/kittencore,..."] [--setup "cmd;;cmd"]

A run is a path, a timestamp directory under ~/.molly/bench/runs, "latest", or a label.
Without --prompt-set the stock prompt is used; with it, the molly-prompt plugin and that prompt set load.
`

const repoRoot = resolve(import.meta.dir, "..")

async function main() {
  installSignalHandlers()
  const [command, ...rest] = process.argv.slice(2)
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      tasks: { type: "string" },
      limit: { type: "string" },
      model: { type: "string" },
      "dry-run": { type: "boolean", default: false },
      agent: { type: "string" },
      label: { type: "string" },
      "prompt-set": { type: "string" },
      skills: { type: "string" },
      parallel: { type: "string", default: "2" },
      timeout: { type: "string", default: "900" },
      "max-cost": { type: "string" },
      "max-tokens": { type: "string" },
      bin: { type: "string" },
      "provider-config": { type: "string" },
      plugin: { type: "string" },
      json: { type: "boolean", default: false },
      id: { type: "string" },
      repo: { type: "string" },
      fix: { type: "string" },
      base: { type: "string" },
      category: { type: "string" },
      lang: { type: "string" },
      title: { type: "string" },
      run: { type: "string" },
      cwd: { type: "string" },
      overlay: { type: "string" },
      submodule: { type: "string" },
      setup: { type: "string" },
      md: { type: "boolean", default: false },
    },
  })

  switch (command) {
    case "list": {
      const tasks = loadAllTasks()
      if (values.json) return console.log(JSON.stringify(tasks.map(({ prompt: _p, dir: _d, ...t }) => t), null, 2))
      for (const t of tasks) console.log(`${t.id.padEnd(34)} ${t.category.padEnd(9)} ${t.lang.padEnd(5)} ${t.check.type.padEnd(8)} ${t.title}`)
      console.log(`\n${tasks.length} tasks`)
      return
    }
    case "validate": {
      const tasks = selectTasks(loadAllTasks(), values.tasks)
      const reports = await pool(tasks, 2, (t) => validateTaskRun(t, (s) => console.error(s)))
      for (const r of reports) console.log(`${r.ok ? "ok  " : "BAD "} ${r.id}: ${r.detail}`)
      process.exitCode = reports.every((r) => r.ok) ? 0 : 1
      return
    }
    case "run": {
      if (!values.model && !values["dry-run"]) throw new Error("--model is required, for example lutheos/deepseek-v4.1-flash")
      const bin = values.bin ? resolve(values.bin) : await resolveBin(repoRoot) ?? (values["dry-run"] ? "opencode" : undefined)
      if (!bin) throw new Error("no opencode binary found: build it (packages/cli, `bun run build --single --skip-install`) or pass --bin")
      let tasks = selectTasks(loadAllTasks(), values.tasks)
      if (values.limit) tasks = tasks.slice(0, parsePositive("limit", values.limit, { integer: true }))
      if (!tasks.length) throw new Error("no tasks selected")
      const config: RunConfig = {
        label: values.label ?? (values["dry-run"] ? "dry-run" : values["prompt-set"] ? "molly" : "stock"),
        model: values.model ?? "none",
        dryRun: values["dry-run"] || undefined,
        agent: values.agent,
        promptSet: values["prompt-set"],
        skills: values.skills,
        bin,
        parallel: parsePositive("parallel", values.parallel!, { integer: true }),
        timeoutSec: parsePositive("timeout", values.timeout!),
        maxCost: values["max-cost"] ? parsePositive("max-cost", values["max-cost"]) : undefined,
        maxTokens: values["max-tokens"] ? parsePositive("max-tokens", values["max-tokens"], { integer: true }) : undefined,
      }
      const { dir, summary } = await runAll(tasks, config, {
        providerConfig: values["provider-config"],
        pluginDir: values.plugin,
        log: (line) => console.error(line),
      })
      console.log(`\n${summary.totals.passed}/${summary.totals.tasks} passed, results in ${dir}`)
      return
    }
    case "compare": {
      const [a, b] = positionals
      if (!a || !b) throw new Error("compare needs two runs")
      console.log(renderCompare(loadSummary(resolveRun(a)), loadSummary(resolveRun(b)), values.md))
      return
    }
    case "scaffold": {
      for (const k of ["id", "repo", "fix", "category", "lang", "run"] as const) if (!values[k]) throw new Error(`--${k} is required`)
      if (!/^[a-z0-9][a-z0-9-]*$/.test(values.id!)) throw new Error("--id must be lowercase letters, digits and hyphens")
      const repo = values.repo!
      const rev = async (r: string) => {
        const out = await runCmd(`git -C ${q(expandHome(repo))} rev-parse --verify ${q(`${r}^{commit}`)}`, { cwd: process.cwd() })
        if (out.code !== 0) throw new Error(`cannot resolve ${r} in ${repo}`)
        return out.stdout.trim()
      }
      const fix = await rev(values.fix!)
      const base = await rev(values.base ?? `${fix}^`)
      const overlay = values.overlay
        ? await Promise.all(values.overlay.split(",").map(async (path) => ({ path: path.trim(), sha256: await blobHash(repo, fix, path.trim()) })))
        : undefined
      const submodules = values.submodule
        ? Object.fromEntries(values.submodule.split(",").map((s) => [s.slice(0, s.indexOf("=")), s.slice(s.indexOf("=") + 1)] as [string, string]).map(([k, v]) => [k, { repo: v }]))
        : undefined
      const task = {
        id: values.id,
        title: values.title ?? "TODO",
        category: values.category,
        lang: values.lang,
        repo,
        base,
        fix,
        ...(submodules ? { submodules } : {}),
        ...(values.setup ? { setup: values.setup.split(";;") } : {}),
        check: { type: "command", ...(values.cwd ? { cwd: values.cwd } : {}), run: values.run, ...(overlay ? { overlay } : {}) },
      }
      const dir = join(TASKS_DIR, values.id!)
      if (existsSync(dir)) throw new Error(`${dir} already exists`)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, "task.json"), JSON.stringify(task, null, 2) + "\n")
      writeFileSync(join(dir, "prompt.md"), "TODO: write the request as a person would, without hinting at the solution.\n")
      console.log(`created ${dir}; edit prompt.md and title, then run validate`)
      return
    }
    default:
      console.log(USAGE)
      process.exitCode = command ? 1 : 0
  }
}

main().catch((error) => {
  console.error(String(error instanceof Error ? error.message : error))
  process.exit(1)
})
