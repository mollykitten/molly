import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { buildIsolation, extractSecrets, redact } from "../src/agent"
import { Budget, budgetFeed } from "../src/budget"
import { loadSummary, renderCompare } from "../src/compare"
import { runAll, runTask, summarize } from "../src/runner"
import { blobHash, changedPaths, createSnapshot } from "../src/snapshot"
import { validateTask } from "../src/tasks"
import type { RunConfig, TaskResult } from "../src/types"
import { benchHome, runCmd } from "../src/util"
import { cleanup, fakeBin, git, makeRepo, makeTask, tmp, write } from "./helpers"

afterAll(cleanup)

const ev = (o: unknown) => JSON.stringify(o)
const finish = (cost: number, input = 100) =>
  ev({ type: "step_finish", part: { cost, tokens: { input, output: 0, reasoning: 0, cache: { read: 5000, write: 0 } } } })
const config = (bin: string, extra: Partial<RunConfig> = {}): RunConfig => ({ label: "t", model: "p/m", bin, parallel: 1, timeoutSec: 30, ...extra })

function provider(key = "sk-very-secret-value") {
  const dir = tmp("bench-prov-")
  write(dir, "opencode.json", JSON.stringify({ provider: { p: { options: { apiKey: key, baseURL: "https://x/v1" }, models: { m: {} } } } }))
  return join(dir, "opencode.json")
}

describe("provider key never reaches the disk", () => {
  test("extractSecrets replaces literal secrets and leaves references and plain values alone", () => {
    const { provider: out, secrets } = extractSecrets({
      a: { options: { apiKey: "literal-key-123", baseURL: "https://x", other: "{env:ALREADY}", token: "{file:/k}" } },
    })
    expect(JSON.stringify(out)).not.toContain("literal-key-123")
    expect(JSON.stringify(out)).toContain("{env:ALREADY}")
    expect(JSON.stringify(out)).toContain("https://x")
    expect(Object.values(secrets)).toEqual(["literal-key-123"])
  })

  test("the isolated config holds a placeholder; the value travels in the returned secrets", () => {
    const iso = buildIsolation(tmp("bench-iso-"), config("oc"), provider("sk-very-secret-value"))
    const onDisk = readFileSync(join(iso.configDir, "opencode.json"), "utf8")
    expect(onDisk).not.toContain("sk-very-secret-value")
    expect(onDisk).toMatch(/\{env:MOLLY_BENCH_SECRET_[A-Z0-9_]+\}/)
    expect(Object.values(iso.secrets)).toEqual(["sk-very-secret-value"])
    // and nothing under the isolation root contains it
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]))
    for (const f of walk(iso.root)) expect(readFileSync(f, "utf8")).not.toContain("sk-very-secret-value")
  })

  test("a run passes the key to the agent through its environment, and a printed key is redacted from the transcript", async () => {
    const { repo, base } = makeRepo()
    const task = makeTask({ repo, base, check: { type: "command", run: "true" } })
    // The fake agent echoes the first MOLLY_BENCH_SECRET_* variable into its event stream.
    const bin = fakeBin('echo "{\\"type\\":\\"text\\",\\"part\\":{\\"messageID\\":\\"m\\",\\"text\\":\\"key=$(env | grep ^MOLLY_BENCH_SECRET_ | cut -d= -f2)\\"}}"')
    const runDir = tmp("bench-run-")
    const r = await runTask(task, config(bin), { runDir, providerConfig: provider("sk-very-secret-value") })
    const transcript = readFileSync(r.transcript, "utf8")
    expect(transcript).toContain("key=[redacted]")
    expect(transcript).not.toContain("sk-very-secret-value")
  })

  test("redact ignores short values so it cannot mangle ordinary text", () => {
    expect(redact("a b c", { X: "b" })).toBe("a b c")
    expect(redact("token abcdefgh!", { X: "abcdefgh" })).toBe("token [redacted]!")
  })
})

describe("cleanup on interrupt", () => {
  test("SIGINT removes tracked temp directories, kills children and exits 130", async () => {
    const dir = tmp("bench-sig-")
    const victim = join(dir, "victim")
    mkdirSync(victim)
    writeFileSync(join(victim, "snapshot.txt"), "private")
    const marker = join(dir, "child-alive")
    const script = join(dir, "script.ts")
    writeFileSync(
      script,
      `import { installSignalHandlers, trackTemp, runCmd } from ${JSON.stringify(join(import.meta.dir, "../src/util"))}
installSignalHandlers()
trackTemp(${JSON.stringify(victim)})
runCmd("sleep 5; touch ${marker}", { cwd: ${JSON.stringify(dir)} })
console.log("ready")
setInterval(() => {}, 1000)
`,
    )
    const proc = Bun.spawn(["bun", script], { stdout: "pipe", stderr: "pipe" })
    const reader = proc.stdout.getReader()
    await reader.read() // "ready"
    proc.kill("SIGINT")
    const code = await proc.exited
    expect(code).toBe(130)
    expect(existsSync(victim)).toBe(false)
    await Bun.sleep(5500)
    expect(existsSync(marker)).toBe(false)
  }, 20_000)
})

describe("spend limit", () => {
  test("Budget stops at the cost limit and at the token limit, counting live", () => {
    const b = new Budget(0.05)
    b.add(0.03, { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
    expect(b.exceeded).toBe(false)
    b.add(0.03, { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
    expect(b.exceeded).toBe(true)
    expect(b.controller.signal.aborted).toBe(true)
    const t = new Budget(undefined, 1000)
    // cache reads are not counted
    t.add(0, { input: 500, output: 0, reasoning: 0, cacheRead: 999_999, cacheWrite: 0 })
    expect(t.exceeded).toBe(false)
    t.add(0, { input: 400, output: 100, reasoning: 0, cacheRead: 0, cacheWrite: 0 })
    expect(t.exceeded).toBe(true)
  })

  test("budgetFeed copes with lines split across chunks", () => {
    const b = new Budget(10)
    const feed = budgetFeed(b)
    const line = finish(0.25) + "\n"
    feed(line.slice(0, 20))
    feed(line.slice(20))
    expect(b.cost).toBeCloseTo(0.25)
  })

  test("a run over its cost limit aborts the running agent and records the rest as budget, not as model failures", async () => {
    const r = makeRepo()
    const sha256 = await blobHash(r.repo, r.fix, "check.sh")
    const task = makeTask({ repo: r.repo, base: r.base, fix: r.fix, check: { type: "command", run: "sh check.sh", overlay: [{ path: "check.sh", sha256 }] } })
    // Each fake agent reports a cost of 0.3 and then hangs; the limit of 0.5 is crossed by the second report.
    const bin = fakeBin(`echo '${finish(0.3)}'\nsleep 20`)
    const tasks = ["one", "two", "three"].map((id) => ({ ...task, id }))
    const started = Date.now()
    const { summary, dir } = await runAll(tasks, config(bin, { maxCost: 0.5, parallel: 2 }), { runDir: join(tmp("bench-out-"), "run"), providerConfig: provider() })
    expect(Date.now() - started).toBeLessThan(20_000)
    expect(summary.tasks.map((t) => t.failure).sort()).toEqual(["budget", "budget", "budget"])
    expect(summary.budget?.stopped).toBe(true)
    expect(summary.budget?.spentCost).toBeGreaterThanOrEqual(0.5)
    expect(loadSummary(dir).complete).toBe(true)
  }, 30_000)
})

describe("summary is written after every task and rebuilt when missing", () => {
  const result = (id: string): TaskResult => ({
    id, pass: true, durationMs: 1, checkMs: 0,
    tokens: { input: 1, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    cost: 0, toolCalls: 1, agentExitCode: 0, timedOut: false, transcript: "", checkLog: "",
  })

  test("a run directory with only per-task results and a config is still readable, and marked incomplete", () => {
    const dir = tmp("bench-crash-")
    mkdirSync(join(dir, "transcripts"))
    writeFileSync(join(dir, "config.json"), JSON.stringify(config("oc")))
    writeFileSync(join(dir, "transcripts", "a.result.json"), JSON.stringify(result("a")))
    const s = loadSummary(dir)
    expect(s.tasks.map((t) => t.id)).toEqual(["a"])
    expect(s.complete).toBe(false)
  })

  test("compare says when a run is incomplete or was stopped by its limit", () => {
    const A = summarize(config("oc"), "t", [result("a")], { complete: false, plannedTasks: 5 })
    const B = summarize(config("oc"), "t", [result("a")], { complete: true, budget: { maxCost: 1, spentCost: 1, spentTokens: 0, stopped: true } })
    const text = renderCompare(A, B)
    expect(text).toContain("run A is incomplete (1 of 5 tasks finished)")
    expect(text).toContain("run B was stopped by its spend limit")
    expect(text).toContain("cache reads:")
  })
})

describe("results location", () => {
  test("MOLLY_HOME relocates the bench data and MOLLY_BENCH_HOME overrides it", () => {
    const saved = { h: process.env.MOLLY_HOME, b: process.env.MOLLY_BENCH_HOME }
    try {
      delete process.env.MOLLY_BENCH_HOME
      process.env.MOLLY_HOME = "/x/molly"
      expect(benchHome()).toBe("/x/molly/bench")
      process.env.MOLLY_BENCH_HOME = "/y/bench"
      expect(benchHome()).toBe("/y/bench")
    } finally {
      if (saved.h === undefined) delete process.env.MOLLY_HOME
      else process.env.MOLLY_HOME = saved.h
      if (saved.b === undefined) delete process.env.MOLLY_BENCH_HOME
      else process.env.MOLLY_BENCH_HOME = saved.b
    }
  })
})

describe("read-only guard", () => {
  test("a commit made by the agent is caught even though the status is clean", async () => {
    const { repo, base } = makeRepo()
    const dir = tmp()
    const head = await createSnapshot(makeTask({ repo, base }), dir)
    expect(await changedPaths(dir, head)).toEqual([])
    write(dir, "README.md", "changed\n")
    git(dir, "add", "-A")
    git(dir, "commit", "-q", "-m", "sneaky")
    const changed = await changedPaths(dir, head)
    expect(changed[0]).toContain("the agent committed")
  })

  test("setup output is part of the starting state, not a change", async () => {
    const { repo, base } = makeRepo()
    const dir = tmp()
    const head = await createSnapshot(makeTask({ repo, base, setup: ["echo generated > gen.txt"] }), dir)
    expect(await changedPaths(dir, head)).toEqual([])
  })
})

describe("task validation gaps", () => {
  const good = { id: "d", title: "t", category: "bugfix", lang: "go", repo: "~/x", base: "abcdef1", check: { type: "command", run: "x" } }
  test("setup must be an array of strings", () => {
    expect(validateTask({ ...good, setup: "echo hi" }).join()).toContain("setup must be an array")
  })
  test("check.cwd may not escape and timeouts must be numbers", () => {
    expect(validateTask({ ...good, check: { type: "command", run: "x", cwd: "../out" } }).join()).toContain("check.cwd")
    expect(validateTask({ ...good, check: { type: "command", run: "x", timeoutSec: "5" } }).join()).toContain("check.timeoutSec")
  })
  test("a null overlay entry is an error, not a crash", () => {
    const bad = { ...good, fix: "abcdef1", check: { type: "command", run: "x", overlay: [null] } }
    expect(() => validateTask(bad)).not.toThrow()
    expect(validateTask(bad).join()).toContain("check.overlay")
  })
  test("none must hold strings", () => {
    expect(validateTask({ ...good, check: { type: "answer", all: ["a"], none: [1] } }).join()).toContain("check.none")
  })
})

describe("a run directory is private", () => {
  test("transcripts and results are not world readable", async () => {
    const { repo, base } = makeRepo()
    const task = makeTask({ repo, base, check: { type: "command", run: "true" } })
    const runDir = join(tmp("bench-out-"), "run")
    await runAll([task], config(fakeBin("true")), { runDir, providerConfig: provider() })
    const { statSync } = await import("node:fs")
    expect(statSync(runDir).mode & 0o077).toBe(0)
    expect(statSync(join(runDir, "summary.json")).mode & 0o077).toBe(0)
    expect(statSync(join(runDir, "transcripts", "demo.jsonl")).mode & 0o077).toBe(0)
  })

  test("runCmd streams stdout to a file with mode 0600 by default", async () => {
    const dir = tmp()
    const file = join(dir, "out")
    await runCmd("echo hi", { cwd: dir, stdoutFile: file })
    const { statSync } = await import("node:fs")
    expect(statSync(file).mode & 0o777).toBe(0o600)
  })
})
