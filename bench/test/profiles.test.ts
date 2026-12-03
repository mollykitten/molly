import { afterAll, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { parseAbConfig, planAb, readEnvFiles } from "../src/ab"
import { buildIsolation, readProfileLog } from "../src/agent"
import { profileWarnings, renderCompare } from "../src/compare"
import { summarize } from "../src/runner"
import { loadAllTasks } from "../src/tasks"
import type { RunConfig, TaskResult } from "../src/types"
import { cleanup, tmp, write } from "./helpers"

afterAll(cleanup)

const base: RunConfig = { label: "x", model: "p/m", bin: "oc", parallel: 1, timeoutSec: 1 }
const provider = () => {
  const home = tmp("bench-profiles-home-")
  write(home, "opencode.json", JSON.stringify({ provider: { p: { options: { apiKey: "SECRET" } } } }))
  return join(home, "opencode.json")
}

describe("isolation for profiles", () => {
  test("molly's own home is private to the run and the profile log is inside the run's root", () => {
    const iso = buildIsolation(tmp("bench-iso-"), base, provider())
    expect(iso.env.MOLLY_HOME!.startsWith(iso.root)).toBe(true)
    expect(iso.env.MOLLY_PROFILE_LOG).toBe(join(iso.root, "profile.log"))
  })

  test("profiles off sets MOLLY_PROFILES=0; on and absent leave it unset", () => {
    expect(buildIsolation(tmp("bench-iso-"), { ...base, profiles: "off" }, provider()).env.MOLLY_PROFILES).toBe("0")
    expect(buildIsolation(tmp("bench-iso-"), { ...base, profiles: "on" }, provider()).env.MOLLY_PROFILES).toBeUndefined()
    expect(buildIsolation(tmp("bench-iso-"), base, provider()).env.MOLLY_PROFILES).toBeUndefined()
  })

  test("the built-in prompt can stay on without a prompt set, so the profile section has something to ride on", () => {
    expect(buildIsolation(tmp("bench-iso-"), base, provider()).env.MOLLY_PROMPT).toBe("0")
    expect(buildIsolation(tmp("bench-iso-"), { ...base, builtinPrompt: true }, provider()).env.MOLLY_PROMPT).toBeUndefined()
  })
})

describe("readProfileLog", () => {
  const line = (profile: string | null) => JSON.stringify({ session: "s", profile })
  test("no log, or an empty one, means the build has no profiles", () => {
    expect(readProfileLog(undefined)).toBeUndefined()
    expect(readProfileLog("")).toBeUndefined()
    expect(readProfileLog("not json\n")).toBeUndefined()
  })
  test("null when every request says no profile applied", () => {
    expect(readProfileLog([line(null), line(null)].join("\n"))).toBeNull()
  })
  test("the most frequent profile id wins", () => {
    expect(readProfileLog([line("glm-5"), line("claude"), line("glm-5"), line(null)].join("\n"))).toBe("glm-5")
  })
})

describe("A/B config", () => {
  const valid = {
    tasks: ["a", "b"],
    models: ["openrouter/x/m1", "openrouter/y/m2"],
    arms: [
      { label: "off", profiles: "off" },
      { label: "on", profiles: "on" },
    ],
    maxCostTotal: 3,
    envFromFile: { KEY: "~/k.token" },
  }
  const parse = (value: unknown) => parseAbConfig(JSON.stringify(value))

  test("parses with defaults", () => {
    const config = parse(valid)
    expect(config).toMatchObject({ builtinPrompt: true, parallel: 2, timeoutSec: 900, maxCostTotal: 3 })
  })

  test("rejects what would make the A/B meaningless", () => {
    expect(() => parse({ ...valid, arms: [valid.arms[0]] })).toThrow("exactly two")
    expect(() => parse({ ...valid, arms: [valid.arms[0], valid.arms[0]] })).toThrow("must differ")
    expect(() => parse({ ...valid, arms: [{ label: "a", profiles: "maybe" }, valid.arms[1]] })).toThrow("arm 1")
    expect(() => parse({ ...valid, models: [] })).toThrow("models")
    expect(() => parse({ ...valid, maxCostTotal: -1 })).toThrow("maxCostTotal")
    expect(() => parseAbConfig("{")).toThrow("not valid JSON")
  })

  test("splits the spend limit evenly between the runs, and arms differ only in profiles", () => {
    const runs = planAb(parse(valid))
    expect(runs).toHaveLength(4)
    expect(runs.map((run) => run.config.maxCost)).toEqual([0.75, 0.75, 0.75, 0.75])
    const [off, on] = runs
    expect({ ...off!.config, label: "", profiles: undefined }).toEqual({ ...on!.config, label: "", profiles: undefined })
    expect([off!.config.profiles, on!.config.profiles]).toEqual(["off", "on"])
    expect(new Set(runs.map((run) => run.config.label)).size).toBe(4)
  })

  test("a one-model override shares the whole limit between two runs", () => {
    const runs = planAb(parse(valid), ["openrouter/x/m1"])
    expect(runs.map((run) => run.config.maxCost)).toEqual([1.5, 1.5])
  })

  test("the shipped config is valid, fits the cap, and names real tasks with a mix of kinds", () => {
    const config = parseAbConfig(readFileSync(join(import.meta.dir, "..", "configs", "profiles-ab.json"), "utf8"))
    const tasks = loadAllTasks()
    const chosen = config.tasks.map((id) => tasks.find((task) => task.id === id))
    expect(chosen.every(Boolean)).toBe(true)
    expect(config.tasks).toHaveLength(8)
    expect(new Set(chosen.map((task) => task!.category)).size).toBeGreaterThanOrEqual(4)
    expect(config.maxCostTotal).toBe(3)
    expect(config.arms.map((arm) => arm.profiles)).toEqual(["off", "on"])
    expect(config.builtinPrompt).toBe(true)
  })

  test("reading a key file reports the file, never the value", () => {
    const dir = tmp("bench-keys-")
    write(dir, "ok.token", "  sk-secret-value\n")
    write(dir, "empty.token", "\n")
    expect(readEnvFiles({ KEY: join(dir, "ok.token") })).toEqual({ KEY: "sk-secret-value" })
    expect(() => readEnvFiles({ KEY: join(dir, "missing.token") })).toThrow("not found")
    expect(() => readEnvFiles({ KEY: join(dir, "empty.token") })).toThrow("empty")
    try {
      readEnvFiles({ KEY: join(dir, "empty.token") })
    } catch (error) {
      expect(String(error)).not.toContain("sk-secret-value")
    }
  })
})

describe("compare with profiles", () => {
  const result = (id: string, profile?: string | null, failure?: TaskResult["failure"]): TaskResult => ({
    id,
    pass: !failure,
    ...(failure ? { failure } : {}),
    durationMs: 1000,
    checkMs: 0,
    tokens: { input: 1, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    cost: 0,
    toolCalls: 1,
    agentExitCode: 0,
    timedOut: false,
    transcript: "",
    checkLog: "",
    ...(profile !== undefined ? { profile } : {}),
  })
  const run = (profiles: "on" | "off", tasks: TaskResult[]) => summarize({ ...base, label: profiles, profiles, builtinPrompt: true }, "t", tasks)

  test("the header names the profile setting and the built-in prompt of each arm", () => {
    const text = renderCompare(run("off", [result("a", null)]), run("on", [result("a", "glm-5")]))
    expect(text).toContain("A: off (p/m, built-in molly prompt, profiles off)")
    expect(text).toContain("B: on (p/m, built-in molly prompt, profiles on)")
  })

  test("no warning when the arms did what their labels say", () => {
    expect(profileWarnings([run("off", [result("a", null)]), run("on", [result("a", "glm-5"), result("b", "fallback")])])).toEqual([])
  })

  test("warns when an 'on' arm logged no profile, or an 'off' arm logged one", () => {
    const on = run("on", [result("a", "glm-5"), result("b", null), result("c", undefined)])
    expect(profileWarnings([run("off", [result("a", null)]), on]).join("\n")).toContain("run B is labelled profiles on, but 2 of its 3 task(s) log no profile")
    expect(profileWarnings([run("off", [result("a", "glm-5")]), run("on", [result("a", "glm-5")])]).join("\n")).toContain(
      "run A is labelled profiles off, but 1 of its 1 task(s) log a profile",
    )
  })

  test("tasks that never reached the agent are not judged", () => {
    expect(profileWarnings([run("on", [result("a", "glm-5"), result("b", undefined, "budget"), result("c", undefined, "setup")])])).toEqual([])
  })

  test("runs without a profiles setting are never warned about", () => {
    expect(profileWarnings([summarize(base, "t", [result("a")])])).toEqual([])
  })
})
