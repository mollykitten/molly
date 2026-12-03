import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect } from "effect"
import { InvalidPatch } from "@opencode/plugin-molly-sandbox/user-config"
import { JudgeProfile } from "@opencode/core/plugin/molly/judge-profile"
import { JudgeTrust } from "@opencode/core/plugin/molly/judge-trust"
import { SettingsBench } from "@opencode/core/plugin/molly/settings-bench"
import { SettingsJudge } from "@opencode/core/plugin/molly/settings-judge"

// Everything here runs against a temporary MOLLY_HOME: the real ~/.molly is never named.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-core-settings-")))
const previousHome = process.env.MOLLY_HOME
const dirs = { n: 0 }
const fresh = (name: string) => {
  const dir = path.join(tmp, `${name}-${dirs.n++}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

beforeAll(() => {
  process.env.MOLLY_HOME = path.join(tmp, "home")
})
afterAll(() => {
  if (previousHome === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previousHome
  rmSync(tmp, { recursive: true, force: true })
})

const trustFile = () => path.join(tmp, "home", "judge", "trust.json")
const project = (profile?: string) => {
  const dir = fresh("project")
  if (profile !== undefined) {
    mkdirSync(path.join(dir, ".molly"))
    writeFileSync(path.join(dir, ".molly", "verify.json"), profile)
  }
  return dir
}
const PROFILE = JSON.stringify({ commands: [{ name: "typecheck", run: "bun typecheck" }] })
const flip = <A, E>(effect: Effect.Effect<A, E>) => Effect.runPromise(Effect.flip(effect))
const approvals = () => (existsSync(trustFile()) ? JudgeTrust.parse(readFileSync(trustFile(), "utf8")) : {})

describe("approving a verify profile", () => {
  test("there is nothing to approve without a file, and nothing is written", async () => {
    const dir = project()
    const error = await flip(JudgeProfile.trust(dir))
    expect(error._tag).toBe("NothingToTrust")
    expect(error.message).toContain("to trust")
    expect(approvals()[dir]).toBeUndefined()
  })

  test("a hash that is not the file's means the file changed after it was shown: stale, nothing written", async () => {
    const dir = project(PROFILE)
    const error = await flip(JudgeProfile.trust(dir, "0".repeat(64)))
    expect(error._tag).toBe("Stale")
    expect(approvals()[dir]).toBeUndefined()
    expect(approvals()[realpathSync(dir)]).toBeUndefined()
  })

  test("the right hash approves exactly that file, and any later edit asks again", async () => {
    const dir = project(PROFILE)
    const loaded = await Effect.runPromise(JudgeProfile.load(dir))
    expect(loaded._tag).toBe("present")
    await Effect.runPromise(JudgeProfile.trust(dir, loaded.hash))
    const key = realpathSync(dir)
    expect(approvals()[key]).toBe(loaded.hash)
    expect(JudgeTrust.state(approvals(), key, loaded.hash)).toBe("trusted")

    writeFileSync(path.join(dir, ".molly", "verify.json"), PROFILE.replace("typecheck", "lint"))
    const edited = await Effect.runPromise(JudgeProfile.load(dir))
    expect(JudgeTrust.state(approvals(), key, edited.hash)).toBe("changed")
    // The page still holds the old hash: approving it now is refused.
    expect((await flip(JudgeProfile.trust(dir, loaded.hash)))._tag).toBe("Stale")
    expect(approvals()[key]).toBe(loaded.hash)
  })

  test("without a hash it approves the current file, which is what /judge trust does", async () => {
    const dir = project(PROFILE)
    await Effect.runPromise(JudgeProfile.trust(dir))
    const loaded = await Effect.runPromise(JudgeProfile.load(dir))
    expect(approvals()[realpathSync(dir)]).toBe(loaded.hash)
  })

  test("a file that is not a usable profile is not approved, whatever the hash", async () => {
    const dir = project("{ nope")
    const loaded = await Effect.runPromise(JudgeProfile.load(dir))
    const error = await flip(JudgeProfile.trust(dir, loaded.hash))
    expect(error._tag).toBe("NothingToTrust")
    expect(approvals()[realpathSync(dir)]).toBeUndefined()
    expect((await flip(JudgeProfile.trust(dir)))._tag).toBe("NothingToTrust")
  })

  test("other projects' approvals stay", async () => {
    const one = project(PROFILE)
    const two = project(PROFILE)
    await Effect.runPromise(JudgeProfile.trust(one))
    await Effect.runPromise(JudgeProfile.trust(two))
    expect(Object.keys(approvals())).toEqual(expect.arrayContaining([realpathSync(one), realpathSync(two)]))
  })
})

describe("the judge's settings", () => {
  const env = (name: string) => ({ MOLLY_HOME: fresh(name) })
  const userFile = (e: { MOLLY_HOME: string }) => path.join(e.MOLLY_HOME, "judge", "settings.json")
  const seed = (e: { MOLLY_HOME: string }, value: unknown) => {
    mkdirSync(path.dirname(userFile(e)), { recursive: true })
    writeFileSync(userFile(e), typeof value === "string" ? value : JSON.stringify(value))
  }
  const written = (e: { MOLLY_HOME: string }) => JSON.parse(readFileSync(userFile(e), "utf8")) as Record<string, unknown>

  test("writes mode and maxRounds and keeps every other field of the user's file", () => {
    const e = env("judge")
    seed(e, { mode: "off", models: ["p/m"], allowOtherProviders: true, extra: { a: 1 } })
    SettingsJudge.update({ mode: "always", maxRounds: 5 }, e)
    expect(written(e)).toEqual({ mode: "always", models: ["p/m"], allowOtherProviders: true, extra: { a: 1 }, maxRounds: 5 })
    expect(statSync(userFile(e)).mode & 0o777).toBe(0o600)
  })

  test("clamps maxRounds to 1..10 and refuses what is not a number", () => {
    const e = env("judge")
    SettingsJudge.update({ maxRounds: 99 }, e)
    expect(written(e).maxRounds).toBe(10)
    SettingsJudge.update({ maxRounds: 0 }, e)
    expect(written(e).maxRounds).toBe(1)
    SettingsJudge.update({ maxRounds: 2.9 }, e)
    expect(written(e).maxRounds).toBe(2)
    expect(() => SettingsJudge.update({ maxRounds: Number.NaN }, e)).toThrow(InvalidPatch)
    expect(written(e).maxRounds).toBe(2)
  })

  test("refuses a damaged file instead of replacing it", () => {
    const e = env("judge")
    seed(e, "{ nope")
    expect(() => SettingsJudge.update({ mode: "off" }, e)).toThrow(InvalidPatch)
    expect(readFileSync(userFile(e), "utf8")).toBe("{ nope")
  })

  test("shows the effective mode, the user's own, and whether the project overrides it", () => {
    const e = env("judge")
    const dir = project()
    expect(SettingsJudge.view(dir, e)).toEqual({ mode: "executors", userMode: "executors", overriddenByProject: false, models: [], maxRounds: 3 })

    seed(e, { mode: "always", maxRounds: 4, models: ["p/m"] })
    mkdirSync(path.join(dir, ".molly"))
    writeFileSync(path.join(dir, ".molly", "judge.json"), JSON.stringify({ mode: "off" }))
    expect(SettingsJudge.view(dir, e)).toEqual({ mode: "off", userMode: "always", overriddenByProject: true, models: ["p/m"], maxRounds: 4 })

    // Writing changes the user's file, never the project's.
    SettingsJudge.update({ mode: "executors" }, e)
    expect(JSON.parse(readFileSync(path.join(dir, ".molly", "judge.json"), "utf8"))).toEqual({ mode: "off" })
    expect(SettingsJudge.view(dir, e).userMode).toBe("executors")

    // A project that says the same thing is not overriding anything.
    writeFileSync(path.join(dir, ".molly", "judge.json"), JSON.stringify({ mode: "executors" }))
    expect(SettingsJudge.view(dir, e).overriddenByProject).toBe(false)
  })

  test("the environment beats both files in what is shown", () => {
    const e = { ...env("judge"), MOLLY_JUDGE: "off" }
    seed(e, { mode: "always" })
    const state = SettingsJudge.view(project(), e)
    expect(state.mode).toBe("off")
    expect(state.userMode).toBe("always")
  })
})

describe("bench runs", () => {
  const benchEnv = () => ({ MOLLY_HOME: fresh("bench-home") })
  const task = (id: string, pass: boolean, extra: Record<string, unknown> = {}) => ({
    id,
    pass,
    durationMs: 10_000,
    checkMs: 100,
    tokens: { input: 100, output: 50, reasoning: 10, cacheRead: 9_999, cacheWrite: 5 },
    cost: 0.25,
    toolCalls: 4,
    agentExitCode: 0,
    timedOut: false,
    transcript: "t",
    checkLog: "c",
    ...extra,
  })
  const write = (e: { MOLLY_HOME: string }, id: string, summary: unknown) => {
    const dir = path.join(e.MOLLY_HOME, "bench", "runs", id)
    mkdirSync(dir, { recursive: true })
    if (summary !== undefined) writeFileSync(path.join(dir, "summary.json"), JSON.stringify(summary))
    return dir
  }
  const summary = (label: string, startedAt: string, tasks: unknown[], config: Record<string, unknown> = {}) => ({
    version: 1,
    config: { label, model: "p/m", bin: "opencode", parallel: 2, timeoutSec: 900, ...config },
    startedAt,
    finishedAt: startedAt,
    complete: true,
    tasks,
    totals: { tasks: tasks.length },
  })

  test("lists finished runs newest first, skips directories without a summary, and tells a dry run", () => {
    const e = benchEnv()
    write(e, "20261201-100000", summary("stock", "2026-12-01T10:00:00.000Z", [task("a", true), task("b", false)]))
    write(e, "20261202-101500", summary("molly", "2026-12-02T10:15:00.000Z", [task("a", true)], { promptSet: "/x", skills: "/s" }))
    write(e, "20261202-120000", summary("floor", "2026-12-02T12:00:00.000Z", [task("a", false, { cost: 0 })], { dryRun: true, model: "" }))
    write(e, "20261203-000000-running", undefined)
    write(e, "20261203-000001-broken", "not a summary")
    writeFileSync(path.join(e.MOLLY_HOME, "bench", "runs", "stray-file.txt"), "x")

    const runs = SettingsBench.runs(e)
    expect(runs.map((run) => run.id)).toEqual(["20261202-120000", "20261202-101500", "20261201-100000"])
    expect(runs[0]).toEqual({
      id: "20261202-120000",
      label: "floor",
      model: "no model",
      prompt: "none",
      skills: false,
      passed: 0,
      total: 1,
      costUsd: null,
      durationSec: 10,
      startedAt: Date.parse("2026-12-02T12:00:00.000Z"),
      dryRun: true,
    })
    expect(runs[1]).toMatchObject({ label: "molly", prompt: "molly", skills: true, passed: 1, total: 1, costUsd: 0.25, model: "p/m", dryRun: false })
    expect(runs[2]).toMatchObject({ prompt: "stock", passed: 1, total: 2, costUsd: 0.5, durationSec: 20 })
  })

  test("a dry run whose summary has no model still shows", () => {
    const e = benchEnv()
    const config = { label: "floor", dryRun: true }
    write(e, "20261202-120000", { version: 1, config, startedAt: "2026-12-02T12:00:00.000Z", tasks: [task("a", true)] })
    expect(SettingsBench.runs(e)).toMatchObject([{ id: "20261202-120000", model: "no model", dryRun: true, prompt: "none" }])
  })

  test("no bench directory means no runs, and MOLLY_BENCH_HOME moves it", () => {
    expect(SettingsBench.runs(benchEnv())).toEqual([])
    const moved = fresh("moved")
    const dir = path.join(moved, "runs", "20261201-100000")
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, "summary.json"), JSON.stringify(summary("x", "2026-12-01T10:00:00.000Z", [task("a", true)])))
    expect(SettingsBench.runs({ MOLLY_HOME: fresh("elsewhere"), MOLLY_BENCH_HOME: moved }).map((run) => run.id)).toEqual(["20261201-100000"])
  })

  test("compares task by task with the bench's verdict rules and totals over the tasks both have", () => {
    const e = benchEnv()
    write(
      e,
      "run-a",
      summary("a", "2026-12-01T10:00:00.000Z", [
        task("both-pass", true),
        task("both-fail", false),
        task("a-wins", true, { durationMs: 3_000, toolCalls: 2 }),
        task("b-wins", false),
        task("only-a", true),
      ]),
    )
    write(
      e,
      "run-b",
      summary("b", "2026-12-02T10:00:00.000Z", [
        task("both-pass", true, { durationMs: 20_000, toolCalls: 6 }),
        task("both-fail", false),
        task("a-wins", false),
        task("b-wins", true),
        task("only-b", false),
      ]),
    )
    const result = SettingsBench.compare("run-a", "run-b", e)!
    expect(result.a.id).toBe("run-a")
    expect(result.b.id).toBe("run-b")
    expect(result.rows.map((row) => [row.task, row.verdict])).toEqual([
      ["a-wins", "a-better"],
      ["b-wins", "b-better"],
      ["both-fail", "both-fail"],
      ["both-pass", "same"],
      ["only-a", "one-run"],
      ["only-b", "one-run"],
    ])
    const onlyA = result.rows.find((row) => row.task === "only-a")!
    expect(onlyA.a).toEqual({ pass: true, durationSec: 10, toolCalls: 4, tokens: 165 })
    expect("b" in onlyA).toBe(false)
    // Four tasks in common. Cache reads are not work tokens: 100 + 50 + 10 + 5 each.
    expect(result.totals).toEqual({
      common: 4,
      aPassed: 2,
      bPassed: 2,
      aDurationSec: 33,
      bDurationSec: 50,
      aToolCalls: 14,
      bToolCalls: 18,
      aTokens: 660,
      bTokens: 660,
    })
  })

  test("an unknown run is not a comparison, whichever side it is", () => {
    const e = benchEnv()
    write(e, "run-a", summary("a", "2026-12-01T10:00:00.000Z", [task("t", true)]))
    expect(SettingsBench.compare("run-a", "nope", e)).toBeUndefined()
    expect(SettingsBench.compare("nope", "run-a", e)).toBeUndefined()
    expect(SettingsBench.load("run-a", e)).toBeDefined()
  })

  test("a run id is a directory name: no separators, no .., no absolute paths, no links out", () => {
    const e = benchEnv()
    write(e, "run-a", summary("a", "2026-12-01T10:00:00.000Z", [task("t", true)]))
    // A real run outside runs/, reachable by `..` and by an absolute path if the id were trusted.
    const outside = fresh("outside")
    writeFileSync(path.join(outside, "summary.json"), JSON.stringify(summary("out", "2026-12-01T10:00:00.000Z", [task("t", true)])))
    writeFileSync(path.join(e.MOLLY_HOME, "bench", "summary.json"), JSON.stringify(summary("parent", "2026-12-01T10:00:00.000Z", [task("t", true)])))
    symlinkSync(outside, path.join(e.MOLLY_HOME, "bench", "runs", "linked"))

    const ids = ["..", "../", "../runs/run-a", "run-a/..", "run-a/../run-a", ".", "", ".hidden", outside, path.relative(path.join(e.MOLLY_HOME, "bench", "runs"), outside), "a\\..\\b", "run-a\0", "linked"]
    for (const id of ids) {
      expect(SettingsBench.load(id, e)).toBeUndefined()
      expect(SettingsBench.compare("run-a", id, e)).toBeUndefined()
      expect(SettingsBench.compare(id, "run-a", e)).toBeUndefined()
    }
    expect(SettingsBench.validId("run-a")).toBe(true)
    expect(SettingsBench.validId("20261202-101500-2")).toBe(true)
    // The link is not listed either.
    expect(SettingsBench.runs(e).map((run) => run.id)).toEqual(["run-a"])
  })
})
