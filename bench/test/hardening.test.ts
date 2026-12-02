import { afterAll, describe, expect, test } from "bun:test"
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { buildIsolation } from "../src/agent"
import { renderCompare } from "../src/compare"
import { denyPaths, removeQuietly, summarize } from "../src/runner"
import { blobHash, createSnapshot, applyOverlay } from "../src/snapshot"
import { loadTask } from "../src/tasks"
import type { RunConfig, TaskResult } from "../src/types"
import { cleanEnv, parsePositive, runCmd } from "../src/util"
import { cleanup, git, makeRepo, makeTask, tmp, write } from "./helpers"

afterAll(cleanup)

const base: RunConfig = { label: "x", model: "p/m", bin: "oc", parallel: 1, timeoutSec: 1 }

function providerHome() {
  const home = tmp("bench-home-")
  write(home, "opencode.json", JSON.stringify({ provider: { p: { options: { apiKey: "SECRET" } } } }))
  return join(home, "opencode.json")
}

describe("isolation", () => {
  test("the agent's home for ~/.claude and ~/.agents is a private empty directory", () => {
    const iso = buildIsolation(tmp("bench-iso-"), base, providerHome())
    expect(iso.env.OPENCODE_TEST_HOME).toBe(join(iso.root, "home"))
    expect(existsSync(iso.env.OPENCODE_TEST_HOME!)).toBe(true)
  })

  test("outside directories and the original repository are denied", () => {
    const iso = buildIsolation(tmp("bench-iso-"), base, providerHome(), undefined, ["/Users/me/dev/x/"])
    const cfg = JSON.parse(readFileSync(join(iso.configDir, "opencode.json"), "utf8"))
    const rules = cfg.permissions as { action: string; resource: string; effect: string }[]
    expect(rules).toContainEqual({ action: "external_directory", resource: "*", effect: "deny" })
    expect(rules).toContainEqual({ action: "shell", resource: "*/Users/me/dev/x/*", effect: "deny" })
    expect(rules).toContainEqual({ action: "read", resource: "/Users/me/dev/x/*", effect: "deny" })
    expect(rules.every((r) => r.effect === "deny")).toBe(true)
  })

  test("denyPaths covers the home-relative and the absolute spelling", () => {
    const paths = denyPaths(makeTask({ repo: "~/dev/kittencore" }))
    expect(paths).toContain("~/dev/kittencore/")
    expect(paths.some((p) => p.startsWith("/") && p.endsWith("/dev/kittencore/"))).toBe(true)
  })
})

describe("cleanEnv", () => {
  const source = { PATH: "/bin", HOME: "/h", GITLAB_TOKEN: "t", OPENROUTER_API_KEY: "k", GOPATH: "/g" } as NodeJS.ProcessEnv
  test("tokens in the shell environment do not reach the agent", () => {
    const env = cleanEnv({ A: "1" }, source)
    expect(env).toEqual({ PATH: "/bin", HOME: "/h", GOPATH: "/g", A: "1" })
  })
  test("names can be let through explicitly", () => {
    const env = cleanEnv({}, { ...source, MOLLY_BENCH_PASS_ENV: "OPENROUTER_API_KEY" })
    expect(env.OPENROUTER_API_KEY).toBe("k")
    expect(env.GITLAB_TOKEN).toBeUndefined()
  })
})

describe("parsePositive", () => {
  test("rejects NaN, zero, negatives and fractions where integers are needed", () => {
    expect(() => parsePositive("timeout", "abc")).toThrow("--timeout must be a positive number")
    expect(() => parsePositive("timeout", "0")).toThrow()
    expect(() => parsePositive("parallel", "-2", { integer: true })).toThrow()
    expect(() => parsePositive("parallel", "1.5", { integer: true })).toThrow("integer")
    expect(parsePositive("timeout", "12.5")).toBe(12.5)
  })
  test("a non-positive timeout never means no timeout in runCmd", async () => {
    const r = await runCmd("exit 0", { cwd: tmp(), timeoutMs: Number.NaN })
    expect(r.timedOut).toBe(false)
  })
})

describe("binary overlay", () => {
  test("bytes that are not valid UTF-8 survive the round trip and the hash", async () => {
    const repo = tmp("bench-bin-repo-")
    git(repo, "init", "-q")
    const bytes = Buffer.from([0x89, 0x50, 0xff, 0xfe, 0x00, 0x80, 0x0a])
    writeFileSync(join(repo, "blob.bin"), bytes)
    write(repo, "a.txt", "a\n")
    git(repo, "add", "-A")
    git(repo, "commit", "-q", "-m", "one")
    const fix = git(repo, "rev-parse", "HEAD")
    const sha256 = await blobHash(repo, fix, "blob.bin")
    expect(sha256).toBe(new Bun.CryptoHasher("sha256").update(bytes).digest("hex"))
    const dest = tmp()
    await applyOverlay(makeTask({ repo, fix }), dest, [{ path: "blob.bin", sha256 }])
    expect(readFileSync(join(dest, "blob.bin")).equals(bytes)).toBe(true)
  })
})

describe("snapshot guards", () => {
  test("a submodule commit missing from the local repository is an error, not an empty directory", async () => {
    const sub = tmp("bench-sub-")
    git(sub, "init", "-q")
    write(sub, "x", "x")
    git(sub, "add", "-A")
    git(sub, "commit", "-q", "-m", "x")
    const repo = tmp("bench-parent-")
    git(repo, "init", "-q")
    write(repo, "app", "app")
    git(repo, "add", "-A")
    git(repo, "update-index", "--add", "--cacheinfo", `160000,${"1".repeat(40)},vendor`)
    git(repo, "commit", "-q", "-m", "pin")
    const rev = git(repo, "rev-parse", "HEAD")
    await expect(createSnapshot(makeTask({ repo, base: rev, submodules: { vendor: { repo: sub } } }), tmp())).rejects.toThrow()
  })
})

describe("removeQuietly", () => {
  test("a read-only directory left by the agent is removed or at least does not throw", () => {
    const dir = tmp("bench-ro-")
    mkdirSync(join(dir, "mod"))
    writeFileSync(join(dir, "mod", "f"), "x")
    chmodSync(join(dir, "mod"), 0o555)
    expect(() => removeQuietly(dir)).not.toThrow()
    expect(existsSync(dir)).toBe(false)
  })
})

describe("compare with infrastructure errors", () => {
  const result = (id: string, pass: boolean, failure?: TaskResult["failure"]): TaskResult => ({
    id,
    pass,
    failure,
    durationMs: 1000,
    checkMs: 0,
    tokens: { input: 1, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    cost: 0,
    toolCalls: 1,
    agentExitCode: 0,
    timedOut: false,
    transcript: "",
    checkLog: "",
  })
  const A = summarize(base, "t", [result("a", true), result("b", false, "check")])
  const B = summarize(base, "t", [result("a", false, "agent-error"), result("b", false, "timeout")])
  const text = renderCompare(A, B)

  test("a provider error is not awarded to the other side", () => {
    expect(text).toMatch(/^a\s+pass\s+FAIL\(agent-error\).*infra error, no verdict$/m)
  })
  test("a real failure keeps its reason and a verdict", () => {
    expect(text).toMatch(/^b\s+FAIL\(check\)\s+FAIL\(timeout\).*both fail$/m)
  })
  test("the table warns that totals include infrastructure errors", () => {
    expect(text).toContain("0 task(s) in A and 1 in B ended in infrastructure errors")
  })
})

describe("task loader", () => {
  test("a scaffold stub prompt is refused", () => {
    const dir = join(tmp("bench-tasks-"), "stub")
    write(dir, "task.json", JSON.stringify({ id: "stub", title: "t", category: "bugfix", lang: "go", repo: "~/x", base: "abcdef1", check: { type: "command", run: "true" } }))
    write(dir, "prompt.md", "TODO: write the request as a person would\n")
    expect(() => loadTask(dir)).toThrow("scaffold stub")
  })
})
