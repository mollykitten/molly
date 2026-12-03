import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { spawnSync } from "node:child_process"
import { tmpdir } from "node:os"
import { dirname, join, resolve } from "node:path"
import { agentCommand, buildIsolation, DEFAULT_PLUGIN, DEFAULT_PROVIDER_CONFIG, emptyTokens, parseEvents, addTokens, profileLogPath, readProfileLog, redact } from "./agent"
import { Budget, budgetFeed } from "./budget"
import { runCheck, checkCommand } from "./check"
import { createSnapshot } from "./snapshot"
import type { LoadedTask, RunConfig, RunSummary, TaskResult } from "./types"
import { benchHome, cleanEnv, expandHome, pool, runCmd, trackTemp, untrackTemp } from "./util"

export type RunOptions = {
  runDir: string
  budget?: Budget
  providerConfig?: string
  pluginDir?: string
  /** Extra secrets for the agent's environment, by variable name (for example an API key read from a file). Never stored. */
  secrets?: Record<string, string>
  log?: (line: string) => void
}

const failedResult = (task: LoadedTask, runDir: string, failure: TaskResult["failure"], error: string, durationMs = 0): TaskResult => ({
  id: task.id,
  pass: false,
  failure,
  durationMs,
  checkMs: 0,
  tokens: emptyTokens(),
  cost: 0,
  toolCalls: 0,
  agentExitCode: null,
  timedOut: false,
  transcript: join(runDir, "transcripts", `${task.id}.jsonl`),
  checkLog: join(runDir, "checks", `${task.id}.log`),
  error,
})

/** One task, start to finish, in a throwaway directory that is removed afterwards. */
export async function runTask(task: LoadedTask, config: RunConfig, opts: RunOptions): Promise<TaskResult> {
  const log = opts.log ?? (() => {})
  const transcript = join(opts.runDir, "transcripts", `${task.id}.jsonl`)
  const checkLog = join(opts.runDir, "checks", `${task.id}.log`)
  mkdirSync(dirname(transcript), { recursive: true, mode: 0o700 })
  mkdirSync(dirname(checkLog), { recursive: true, mode: 0o700 })
  if (opts.budget?.exceeded) {
    return { ...failedResult(task, opts.runDir, "budget", `run budget reached before the task started: ${opts.budget.reason}`) }
  }
  const tmp = trackTemp(mkdtempSync(join(tmpdir(), `molly-bench-${task.id.slice(0, 24)}-`)))
  const work = join(tmp, "work")
  try {
    log(`[${task.id}] snapshot`)
    let head: string
    try {
      head = await createSnapshot(task, work)
    } catch (error) {
      return failedResult(task, opts.runDir, "setup", String(error))
    }
    // A task repository's own profiles file would apply to both arms of a profiles A/B and to nothing else; refuse it.
    if (!config.dryRun && existsSync(join(work, ".molly", "profiles.json")))
      return failedResult(task, opts.runDir, "setup", "the snapshot has .molly/profiles.json, which would change the agent's model profile; remove it from the task's base commit or exclude the task")
    const iso = config.dryRun ? undefined : buildIsolation(join(tmp, "iso"), config, opts.providerConfig ?? DEFAULT_PROVIDER_CONFIG, opts.pluginDir ?? DEFAULT_PLUGIN, denyPaths(task))
    if (iso && opts.secrets) Object.assign(iso.secrets, opts.secrets)

    log(`[${task.id}] ${config.dryRun ? "dry run, no agent" : `agent (${config.model})`}`)
    const started = Date.now()
    const agent = config.dryRun
      ? { code: 0, timedOut: false, stderr: "", stdout: "", signal: null, durationMs: 0 }
      : await runCmd(agentCommand(config, task.prompt), {
          cwd: work,
          env: cleanEnv({ ...iso!.env, ...iso!.secrets }),
          timeoutMs: (task.timeoutSec ?? config.timeoutSec) * 1000,
          stdoutFile: transcript,
          onStdout: opts.budget ? budgetFeed(opts.budget) : undefined,
          signal: opts.budget?.controller.signal,
        })
    if (config.dryRun) writeFileSync(transcript, "", { mode: 0o600 })
    const durationMs = Date.now() - started
    // Secrets live only in the agent's environment; if the agent printed one, the transcript must not keep it.
    const secrets = iso?.secrets ?? {}
    writeFileSync(join(opts.runDir, "transcripts", `${task.id}.stderr.txt`), redact(agent.stderr, secrets), { mode: 0o600 })
    if (existsSync(transcript)) {
      const raw = readFileSync(transcript, "utf8")
      const clean = redact(raw, secrets)
      if (clean !== raw) writeFileSync(transcript, clean, { mode: 0o600 })
    }

    const events = existsSync(transcript) ? readFileSync(transcript, "utf8") : ""
    const stats = parseEvents(events)
    const promptLog = join(iso?.configDir ?? tmp, "logs", "molly-prompt.log")
    const promptLoaded = config.promptSet
      ? existsSync(promptLog) && readFileSync(promptLog, "utf8").includes("molly-prompt loaded")
      : undefined

    const profileLog = iso ? profileLogPath(iso.root) : undefined
    const profile = profileLog && existsSync(profileLog) ? readProfileLog(readFileSync(profileLog, "utf8")) : undefined

    const base: TaskResult = {
      id: task.id,
      pass: false,
      durationMs,
      checkMs: 0,
      tokens: stats.tokens,
      cost: stats.cost,
      toolCalls: stats.toolCalls,
      agentExitCode: agent.code,
      timedOut: agent.timedOut,
      transcript,
      checkLog,
      promptLoaded,
      ...(config.profiles !== undefined || profile !== undefined ? { profile } : {}),
    }
    if ("aborted" in agent && agent.aborted && opts.budget?.exceeded) {
      writeFileSync(checkLog, `agent stopped: run budget reached (${opts.budget.reason}); check skipped\n`, { mode: 0o600 })
      return { ...base, failure: "budget", error: opts.budget.reason }
    }
    if (agent.timedOut) {
      writeFileSync(checkLog, "agent timed out; check skipped\n", { mode: 0o600 })
      return { ...base, failure: "timeout" }
    }

    log(`[${task.id}] check`)
    const outcome = await runCheck(task, work, stats.finalText, head)
    writeFileSync(checkLog, outcome.log + "\n", { mode: 0o600 })
    const agentFailed = agent.code !== 0 || stats.errors.length > 0
    return {
      ...base,
      pass: outcome.pass,
      checkMs: outcome.durationMs,
      failure: outcome.pass ? undefined : outcome.failure === "modified-files" ? "modified-files" : agentFailed ? "agent-error" : "check",
      error: agentFailed ? [...stats.errors, agent.stderr.trim().split("\n").at(-1) ?? ""].filter(Boolean).join(" | ").slice(0, 500) : undefined,
    }
  } catch (error) {
    return failedResult(task, opts.runDir, "internal", String(error))
  } finally {
    removeQuietly(tmp, log)
    untrackTemp(tmp)
  }
}

/** Both spellings of the original repository, so a rule matches `~/dev/x` and `/Users/me/dev/x`. */
export function denyPaths(task: LoadedTask): string[] {
  const repos = [task.repo, ...Object.values(task.submodules ?? {}).map((s) => s.repo)]
  return [...new Set(repos.flatMap((r) => [expandHome(r).replace(/\/+$/, ""), r.replace(/\/+$/, "")]).map((p) => `${p}/`))]
}

/** A directory the agent made read-only must not turn a finished task into a crashed run. */
export function removeQuietly(dir: string, log: (line: string) => void = () => {}) {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
  } catch (error) {
    try {
      runCmdSyncChmod(dir)
      rmSync(dir, { recursive: true, force: true })
    } catch {
      log(`warning: could not remove ${dir}: ${String(error)}`)
    }
  }
}

function runCmdSyncChmod(dir: string) {
  spawnSync("chmod", ["-R", "u+rwX", dir])
}

export function summarize(config: RunConfig, startedAt: string, tasks: TaskResult[], extra: Pick<RunSummary, "complete" | "plannedTasks" | "budget"> = {}): RunSummary {
  return {
    version: 1,
    config,
    startedAt,
    finishedAt: new Date().toISOString(),
    ...extra,
    tasks,
    totals: {
      tasks: tasks.length,
      passed: tasks.filter((t) => t.pass).length,
      durationMs: tasks.reduce((n, t) => n + t.durationMs, 0),
      tokens: tasks.reduce((acc, t) => addTokens(acc, t.tokens), emptyTokens()),
      cost: tasks.reduce((n, t) => n + t.cost, 0),
      toolCalls: tasks.reduce((n, t) => n + t.toolCalls, 0),
    },
  }
}

export function newRunDir(now = new Date()): string {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15)
  const root = join(benchHome(), "runs")
  let dir = join(root, stamp)
  for (let i = 2; existsSync(dir); i++) dir = join(root, `${stamp}-${i}`)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

export async function runAll(tasks: LoadedTask[], config: RunConfig, opts: Omit<RunOptions, "runDir" | "budget"> & { runDir?: string }): Promise<{ dir: string; summary: RunSummary }> {
  const dir = opts.runDir ?? newRunDir()
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const startedAt = new Date().toISOString()
  writeFileSync(join(dir, "config.json"), JSON.stringify(config, null, 2), { mode: 0o600 })
  const log = opts.log ?? (() => {})
  if (!config.dryRun) {
    // A typo in --prompt-set, --plugin or --provider-config would otherwise fail every task after its setup.
    const probe = trackTemp(mkdtempSync(join(tmpdir(), "molly-bench-probe-")))
    try {
      buildIsolation(probe, config, opts.providerConfig ?? DEFAULT_PROVIDER_CONFIG, opts.pluginDir ?? DEFAULT_PLUGIN)
    } finally {
      removeQuietly(probe, log)
      untrackTemp(probe)
    }
  }
  const budget = new Budget(config.maxCost, config.maxTokens)
  const done: TaskResult[] = []
  const snapshot = (complete: boolean) =>
    summarize(config, startedAt, [...done], {
      complete,
      plannedTasks: tasks.length,
      budget: budget.enabled ? { maxCost: config.maxCost, maxTokens: config.maxTokens, spentCost: budget.cost, spentTokens: budget.tokens, stopped: budget.exceeded } : undefined,
    })
  // Written after every task: a crash or Ctrl+C halfway through a paid run keeps what it already measured.
  const save = (complete: boolean) => writeFileSync(join(dir, "summary.json"), JSON.stringify(snapshot(complete), null, 2), { mode: 0o600 })
  await pool(tasks, config.parallel, async (task) => {
    const result = await runTask(task, config, { ...opts, runDir: dir, budget: config.dryRun ? undefined : budget })
    done.push(result)
    writeFileSync(join(dir, "transcripts", `${task.id}.result.json`), JSON.stringify(result, null, 2), { mode: 0o600 })
    save(false)
    log(`[${task.id}] ${result.pass ? "PASS" : `FAIL (${result.failure})`} ${(result.durationMs / 1000).toFixed(0)}s, ${result.toolCalls} tool calls`)
    return result
  })
  if (budget.exceeded) log(`budget reached: ${budget.reason}; unfinished tasks are recorded as "budget"`)
  save(true)
  return { dir, summary: snapshot(true) }
}

export type ValidationReport = { id: string; ok: boolean; baseFails?: boolean; fixPasses?: boolean; detail: string }

/**
 * Proves a task is fair: with the hidden files in place the check must fail on the base commit and, when the
 * task records the real fix, pass on the fix commit. Answer tasks have no code to run and are only parsed.
 */
export async function validateTaskRun(task: LoadedTask, log: (s: string) => void = () => {}): Promise<ValidationReport> {
  if (task.check.type !== "command") return { id: task.id, ok: true, detail: "answer check, nothing to run" }
  const check = task.check
  const tmp = trackTemp(mkdtempSync(join(tmpdir(), `molly-bench-validate-${task.id.slice(0, 20)}-`)))
  try {
    const base = join(tmp, "base")
    log(`[${task.id}] base snapshot`)
    await createSnapshot(task, base)
    const b = await checkCommand(task, check, base)
    const baseFails = !b.pass
    if (!task.fix) return { id: task.id, ok: baseFails, baseFails, detail: baseFails ? "fails on base" : `passes on base!\n${b.log}` }
    const fix = join(tmp, "fix")
    log(`[${task.id}] fix snapshot`)
    await createSnapshot(task, fix, task.fix)
    const f = await checkCommand(task, check, fix)
    const fixPasses = f.pass
    return {
      id: task.id,
      ok: baseFails && fixPasses,
      baseFails,
      fixPasses,
      detail: baseFails && fixPasses ? "fails on base, passes on fix" : `base ${b.pass ? "PASSES" : "fails"}, fix ${f.pass ? "passes" : "FAILS"}\n--- base\n${b.log}\n--- fix\n${f.log}`,
    }
  } catch (error) {
    return { id: task.id, ok: false, detail: String(error) }
  } finally {
    removeQuietly(tmp, log)
    untrackTemp(tmp)
  }
}

/** Prebuilt opencode binary: $MOLLY_BIN, then this checkout, then the main checkout of the same repository. */
export async function resolveBin(repoRoot: string): Promise<string | undefined> {
  const rel = "packages/cli/dist/cli-darwin-arm64/bin/opencode"
  if (process.env.MOLLY_BIN && !existsSync(process.env.MOLLY_BIN)) throw new Error(`MOLLY_BIN=${process.env.MOLLY_BIN} does not exist`)
  const candidates = [process.env.MOLLY_BIN, join(repoRoot, rel)]
  const common = await runCmd("git rev-parse --git-common-dir", { cwd: repoRoot })
  if (common.code === 0) candidates.push(join(resolve(repoRoot, common.stdout.trim(), ".."), rel))
  return candidates.find((c): c is string => !!c && existsSync(c))
}
