import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, readFileSync, readdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { loadSummary } from "../src/compare"
import { runAll, runTask, validateTaskRun } from "../src/runner"
import { blobHash } from "../src/snapshot"
import type { LoadedTask, RunConfig } from "../src/types"
import { pool, runCmd } from "../src/util"
import { cleanup, fakeBin, git, makeRepo, makeTask, tmp, write } from "./helpers"

const ev = (o: unknown) => JSON.stringify(o)
const stepFinish = ev({ type: "step_finish", part: { cost: 0, tokens: { input: 10, output: 5, reasoning: 0, cache: { read: 0, write: 0 } } } })
const toolUse = ev({ type: "tool_use", part: { tool: "edit", state: {} } })

let providerConfig = ""
let repo = ""
let task: LoadedTask

beforeAll(async () => {
  providerConfig = join(tmp("bench-prov-"), "opencode.json")
  write(join(providerConfig, ".."), "opencode.json", JSON.stringify({ provider: { p: { options: { apiKey: "K" } } } }))
  const r = makeRepo()
  repo = r.repo
  const sha256 = await blobHash(repo, r.fix, "check.sh")
  task = makeTask({ repo, base: r.base, fix: r.fix, check: { type: "command", run: "sh check.sh", overlay: [{ path: "check.sh", sha256 }] } })
})
afterAll(cleanup)

const config = (bin: string, extra: Partial<RunConfig> = {}): RunConfig => ({
  label: "t",
  model: "p/m",
  bin,
  parallel: 2,
  timeoutSec: 30,
  ...extra,
})

describe("runTask", () => {
  test("a fixing agent passes; stats, transcript and check log are recorded", async () => {
    const bin = fakeBin("echo 'echo 2' > calc.sh", [toolUse, toolUse, stepFinish])
    const runDir = tmp("bench-run-")
    const r = await runTask(task, config(bin), { runDir, providerConfig })
    expect(r.pass).toBe(true)
    expect(r.toolCalls).toBe(2)
    expect(r.tokens.input).toBe(10)
    expect(r.agentExitCode).toBe(0)
    expect(readFileSync(r.transcript, "utf8")).toContain("step_finish")
    expect(readFileSync(r.checkLog, "utf8")).toContain("exit 0")
  })

  test("a snapshot that carries its own .molly/profiles.json is refused before the agent runs", async () => {
    const r = makeRepo()
    write(r.repo, ".molly/profiles.json", '{"profiles":{"glm-5":{"options":{"temperature":0}}}}')
    git(r.repo, "add", "-A")
    git(r.repo, "commit", "-q", "-m", "profiles")
    const base = git(r.repo, "rev-parse", "HEAD")
    const marker = join(tmp("bench-marker-"), "ran")
    const bin = fakeBin(`touch '${marker}'`)
    const result = await runTask(makeTask({ repo: r.repo, base, check: { type: "command", run: "true" } }), config(bin), { runDir: tmp("bench-run-"), providerConfig })
    expect(result.pass).toBe(false)
    expect(result.failure).toBe("setup")
    expect(result.error).toContain(".molly/profiles.json")
    expect(existsSync(marker)).toBe(false)
  })

  test("an agent that does nothing fails the check", async () => {
    const r = await runTask(task, config(fakeBin("true", [stepFinish])), { runDir: tmp("bench-run-"), providerConfig })
    expect(r.pass).toBe(false)
    expect(r.failure).toBe("check")
  })

  test("a provider error is reported as an agent error", async () => {
    const error = ev({ type: "error", error: { type: "provider.quota", message: "Insufficient account credit" } })
    const r = await runTask(task, config(fakeBin("true", [error])), { runDir: tmp("bench-run-"), providerConfig })
    expect(r.pass).toBe(false)
    expect(r.failure).toBe("agent-error")
    expect(r.error).toContain("Insufficient account credit")
  })

  test("a hung agent is killed at the timeout and its children die with it", async () => {
    const marker = join(tmp("bench-marker-"), "alive")
    const bin = fakeBin(`(sleep 3; touch '${marker}') &\nsleep 30`)
    const started = Date.now()
    const r = await runTask({ ...task, timeoutSec: 1 }, config(bin), { runDir: tmp("bench-run-"), providerConfig })
    expect(r.timedOut).toBe(true)
    expect(r.failure).toBe("timeout")
    expect(Date.now() - started).toBeLessThan(15_000)
    await Bun.sleep(3500)
    expect(existsSync(marker)).toBe(false)
  })

  test("a snapshot failure is a setup failure, not a crash", async () => {
    const r = await runTask({ ...task, repo: "/nonexistent/repo" }, config(fakeBin("true")), { runDir: tmp("bench-run-"), providerConfig })
    expect(r.failure).toBe("setup")
  })

  test("the temporary work directory is removed afterwards", async () => {
    const before = readdirSync(tmpdir()).filter((n) => n.startsWith("molly-bench-demo"))
    await runTask(task, config(fakeBin("true")), { runDir: tmp("bench-run-"), providerConfig })
    const after = readdirSync(tmpdir()).filter((n) => n.startsWith("molly-bench-demo"))
    expect(after).toEqual(before)
  })

  test("dry run spawns no agent and scores a do-nothing agent: the base commit fails its check", async () => {
    const marker = join(tmp("bench-marker-"), "spawned")
    const bin = fakeBin(`touch '${marker}'`)
    const r = await runTask(task, config(bin, { dryRun: true }), { runDir: tmp("bench-run-"), providerConfig: "/nonexistent" })
    expect(existsSync(marker)).toBe(false)
    expect(r.pass).toBe(false)
    expect(r.failure).toBe("check")
    expect(r.toolCalls).toBe(0)
  })

  test("without a prompt set the molly prompt is off and promptLoaded is not claimed", async () => {
    const r = await runTask(task, config(fakeBin("true")), { runDir: tmp("bench-run-"), providerConfig })
    expect(r.promptLoaded).toBeUndefined()
  })
})

describe("runAll", () => {
  test("writes a summary that matches the per-task results", async () => {
    const bin = fakeBin("echo 'echo 2' > calc.sh", [toolUse, stepFinish])
    const second = { ...task, id: "demo-two" }
    const { dir, summary } = await runAll([task, second], config(bin), { runDir: join(tmp("bench-out-"), "run"), providerConfig })
    const onDisk = loadSummary(dir)
    expect(onDisk.version).toBe(1)
    expect(onDisk.tasks.map((t) => t.id).sort()).toEqual(["demo", "demo-two"])
    expect(onDisk.totals).toEqual(summary.totals)
    expect(onDisk.totals.passed).toBe(2)
    expect(onDisk.totals.toolCalls).toBe(2)
    expect(onDisk.totals.tokens.input).toBe(20)
    expect(existsSync(join(dir, "config.json"))).toBe(true)
    // The result schema: every field a consumer relies on is present.
    for (const t of onDisk.tasks) {
      for (const key of ["id", "pass", "durationMs", "checkMs", "tokens", "cost", "toolCalls", "agentExitCode", "timedOut", "transcript", "checkLog"]) {
        expect(t).toHaveProperty(key)
      }
    }
  })
})

describe("validateTaskRun", () => {
  test("a fair task fails on base and passes on fix", async () => {
    const r = await validateTaskRun(task)
    expect(r).toMatchObject({ ok: true, baseFails: true, fixPasses: true })
  })
  test("a check that already passes on base is reported as unfair", async () => {
    const r = await validateTaskRun({ ...task, check: { type: "command", run: "true" } })
    expect(r.ok).toBe(false)
    expect(r.baseFails).toBe(false)
  })
})

describe("util", () => {
  test("pool never exceeds its limit and keeps order", async () => {
    let live = 0
    let peak = 0
    const out = await pool([1, 2, 3, 4, 5, 6], 2, async (n) => {
      live++
      peak = Math.max(peak, live)
      await Bun.sleep(10)
      live--
      return n * 2
    })
    expect(out).toEqual([2, 4, 6, 8, 10, 12])
    expect(peak).toBeLessThanOrEqual(2)
  })
  test("runCmd reports exit code and kills on timeout", async () => {
    expect((await runCmd("exit 3", { cwd: tmpdir() })).code).toBe(3)
    const r = await runCmd("sleep 20", { cwd: tmpdir(), timeoutMs: 200 })
    expect(r.timedOut).toBe(true)
  })
})
