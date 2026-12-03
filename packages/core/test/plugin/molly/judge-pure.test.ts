import { describe, expect, test } from "bun:test"
import os from "node:os"
import path from "node:path"
import { JudgeConfig } from "@opencode/core/plugin/molly/judge-config"
import { JudgeDigest } from "@opencode/core/plugin/molly/judge-digest"
import { JudgeTrust } from "@opencode/core/plugin/molly/judge-trust"
import { MollyHome } from "@opencode/core/plugin/molly/home"
import { JudgeModels } from "@opencode/core/plugin/molly/judge-models"
import { canEdit } from "@opencode/core/plugin/molly/judge"
import { JudgeVerdict } from "@opencode/core/plugin/molly/verdict"
import { VerifyProfile } from "@opencode/core/plugin/molly/verify-profile"

const profileText = (commands: unknown) => JSON.stringify({ commands })
const must = (text: string) => {
  const parsed = VerifyProfile.parse(text)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.profile
}
const run = (name: string, status: VerifyProfile.Status, extra: Partial<VerifyProfile.Run> = {}): VerifyProfile.Run => ({
  name,
  run: name,
  required: true,
  status,
  output: "",
  durationMs: 1,
  ...extra,
})

describe("verdict parsing", () => {
  test("reads the three verdicts, with fences and extra words around the JSON", () => {
    expect(JudgeVerdict.parse('{"verdict":"done","reasons":["All checks pass."]}')).toEqual({
      verdict: "done",
      reasons: ["All checks pass."],
    })
    expect(
      JudgeVerdict.parse('Sure:\n```json\n{"verdict":"not_done","reasons":["Tests missing."],"next_step":"Add them."}\n```'),
    ).toEqual({ verdict: "not_done", reasons: ["Tests missing."], nextStep: "Add them." })
    expect(JudgeVerdict.parse('{"verdict":"needs_user","reason":"Needs an API key."}')).toEqual({
      verdict: "needs_user",
      reasons: ["Needs an API key."],
    })
  })

  test("accepts the goal loop's words as aliases", () => {
    expect(JudgeVerdict.parse('{"verdict":"continue","reason":"x"}')?.verdict).toBe("not_done")
    expect(JudgeVerdict.parse('{"verdict":"blocked","reason":"x"}')?.verdict).toBe("needs_user")
    expect(JudgeVerdict.parse('{"verdict":"Not Done","reasons":["x"]}')?.verdict).toBe("not_done")
  })

  test.each([
    ["prose", "Looks good to me."],
    ["unknown verdict", '{"verdict":"maybe","reasons":["x"]}'],
    ["no reason", '{"verdict":"done"}'],
    ["blank reason", '{"verdict":"done","reasons":["  "]}'],
    ["broken json", '{"verdict":"done",'],
  ])("rejects %s", (_name, text) => {
    expect(JudgeVerdict.parse(text)).toBeUndefined()
  })
})

describe("verify profile", () => {
  test("defaults every command to required with a timeout and rejects a profile that cannot be trusted", () => {
    expect(must(profileText([{ run: "go test ./..." }, { run: "bun lint", required: false, timeoutSec: 20 }]))).toEqual({
      commands: [
        { name: "go test ./...", run: "go test ./...", timeoutMs: 300_000, required: true },
        { name: "bun lint", run: "bun lint", timeoutMs: 20_000, required: false },
      ],
    })
    for (const bad of [
      "not json",
      profileText([{ run: "  " }]),
      profileText([{ run: "x", cwd: "../elsewhere" }]),
      profileText([{ run: "x", cwd: "/etc" }]),
      profileText([{ run: "x", timeoutSec: 0 }]),
      profileText(Array.from({ length: 13 }, (_, index) => ({ run: `c${index}` }))),
    ])
      expect(VerifyProfile.parse(bad).ok).toBe(false)
  })

  test("a required command that failed, timed out, errored or was not run blocks; an optional one does not", () => {
    const profile = must(
      profileText([{ run: "a" }, { run: "b" }, { run: "c" }, { run: "d" }, { run: "optional", required: false }]),
    )
    const gate = VerifyProfile.gate(profile, [
      run("a", "passed"),
      run("b", "failed", { exitCode: 2 }),
      run("c", "timeout"),
      // "d" has no result at all.
      run("optional", "failed", { required: false }),
    ])
    expect(gate.ok).toBe(false)
    expect(gate.blocking).toEqual(["b: failed with exit code 2", "c: timed out after 300s", "d: was not run"])
    expect(VerifyProfile.gate(profile, [run("a", "passed"), run("b", "passed"), run("c", "passed"), run("d", "passed")]).ok).toBe(
      true,
    )
    expect(VerifyProfile.gate(profile, [run("a", "passed"), run("b", "passed"), run("c", "passed"), run("d", "error")])).toEqual({
      ok: false,
      blocking: ["d: could not be started"],
    })
  })

  test("an empty profile gates nothing", () => {
    expect(VerifyProfile.gate({ commands: [] }, []).ok).toBe(true)
  })

  test("the profile gate overrides a model's done and a changed profile hands the work to the user", () => {
    const done: JudgeVerdict.Verdict = { verdict: "done", reasons: ["Looks complete."] }
    const failing = { ok: false, blocking: ["typecheck: failed with exit code 1"] }
    expect(JudgeVerdict.enforce(done, { gate: failing, profileTampered: false })).toMatchObject({
      verdict: "not_done",
      reasons: ["Required check not passing: typecheck: failed with exit code 1"],
    })
    expect(JudgeVerdict.enforce(done, { gate: { ok: true, blocking: [] }, profileTampered: true }).verdict).toBe("needs_user")
    expect(JudgeVerdict.enforce(done, { gate: { ok: true, blocking: [] }, profileTampered: false })).toBe(done)
    // Refusals pass through untouched.
    const refusal: JudgeVerdict.Verdict = { verdict: "not_done", reasons: ["No tests."] }
    expect(JudgeVerdict.enforce(refusal, { gate: failing, profileTampered: true })).toBe(refusal)
  })

  test("detection proposes commands from the repository's files and never claims more than it saw", () => {
    const listing = (names: string[], files: Record<string, string> = {}) => ({
      names: new Set(names),
      read: (name: string) => files[name],
    })
    expect(VerifyProfile.detect(listing([])).profile.commands).toEqual([])
    expect(
      VerifyProfile.detect(listing(["pubspec.yaml", "test"], { "pubspec.yaml": "dependencies:\n  flutter:\n    sdk: flutter\n" }))
        .profile.commands.map((item) => item.run),
    ).toEqual(["flutter analyze", "flutter test"])
    expect(VerifyProfile.detect(listing(["pubspec.yaml"], { "pubspec.yaml": "name: tool\n" })).profile.commands.map((item) => item.run)).toEqual([
      "dart analyze",
    ])
    expect(VerifyProfile.detect(listing(["go.mod"])).profile.commands.map((item) => [item.run, item.required])).toEqual([
      ["go test ./...", true],
      ["go vet ./...", false],
    ])
    const web = VerifyProfile.detect(
      listing(["package.json", "bun.lock"], { "package.json": JSON.stringify({ scripts: { typecheck: "tsc", lint: "x", dev: "y" } }) }),
    )
    expect(web.profile.commands.map((item) => [item.run, item.required])).toEqual([
      ["bun run typecheck", true],
      ["bun run lint", false],
    ])
    // A script that does not exist is not proposed, and a broken package.json proposes nothing.
    expect(VerifyProfile.detect(listing(["package.json"], { "package.json": "{" })).profile.commands).toEqual([])
    // What it proposes is valid input for the parser, so a user can save it as it is.
    expect(VerifyProfile.parse(VerifyProfile.render(web)).ok).toBe(true)
  })
})

describe("judge model choice", () => {
  const model = (providerID: string, id: string, family?: string) => ({ providerID, id, ...(family ? { family } : {}) })
  const available = [
    model("lutheos", "kimi-k3.1-pro"),
    model("lutheos", "glm-5.3"),
    model("lutheos", "deepseek-4.1-flash"),
  ]

  test("families come from the model name, then the reported family", () => {
    expect(JudgeModels.familyOf(model("lutheos", "kimi-k3.1-pro"))).toBe("kimi")
    expect(JudgeModels.familyOf(model("x", "claude-sonnet-5-5"))).toBe("anthropic")
    expect(JudgeModels.familyOf(model("x", "gpt-5.5-fast"))).toBe("openai")
    expect(JudgeModels.familyOf(model("x", "mystery-1", "Mistral-Large"))).toBe("mistral")
    expect(JudgeModels.familyOf(model("acme", "mystery-1"))).toBe("acme")
  })

  test("defaults to a different family than the worker's, cheap lines first, with the advisor model last", () => {
    expect(JudgeModels.choose({ worker: { providerID: "lutheos", id: "kimi-k3.1-pro" }, available, configured: [] }).map((item) => item.id)).toEqual([
      "glm-5.3",
      "deepseek-4.1-flash",
    ])
    const fromGlm = JudgeModels.choose({ worker: { providerID: "lutheos", id: "glm-5.3" }, available, configured: [] })
    expect(fromGlm.map((item) => [item.id, item.independent])).toEqual([
      ["deepseek-4.1-flash", true],
      ["kimi-k3.1-pro", true],
    ])
  })

  test("by default only the worker's provider is searched, and configured models may come from anywhere", () => {
    const mixed = [model("a", "glm-5.3"), model("a", "deepseek-4.1-flash"), model("b", "qwen-3-flash"), model("b", "gpt-5-mini")]
    const worker = { providerID: "a", id: "glm-5.3" }
    expect(JudgeModels.choose({ worker, available: mixed, configured: [], sameProviderOnly: true }).map((item) => item.id)).toEqual([
      "deepseek-4.1-flash",
    ])
    expect(JudgeModels.choose({ worker, available: mixed, configured: ["b/gpt-5-mini"], sameProviderOnly: true }).map((item) => item.id)).toEqual([
      "gpt-5-mini",
      "deepseek-4.1-flash",
    ])
    expect(JudgeModels.choose({ worker, available: mixed, configured: [] }).map((item) => item.providerID)).toContain("b")
  })

  test("the configured list comes first, and a model that is not available is skipped", () => {
    const chosen = JudgeModels.choose({
      worker: { providerID: "lutheos", id: "kimi-k3.1-pro" },
      available,
      configured: ["lutheos/deepseek-4.1-flash", "lutheos/missing-model", "nonsense"],
    })
    expect(chosen.map((item) => item.id)).toEqual(["deepseek-4.1-flash", "glm-5.3"])
  })

  test("with only the worker's own family it falls back, marked as not independent, and never to nothing", () => {
    const sameFamily = [model("a", "glm-5.3"), model("a", "glm-5.2")]
    expect(JudgeModels.choose({ worker: { providerID: "a", id: "glm-5.3" }, available: sameFamily, configured: [] })).toEqual([
      { providerID: "a", id: "glm-5.2", independent: false },
    ])
    expect(
      JudgeModels.choose({ worker: { providerID: "a", id: "glm-5.3" }, available: [model("a", "glm-5.3")], configured: [] }),
    ).toEqual([{ providerID: "a", id: "glm-5.3", independent: false }])
    expect(JudgeModels.choose({ available: [], configured: [] })).toEqual([])
  })
})

describe("judge settings and loop", () => {
  test("later layers win and bad values are clamped or ignored", () => {
    expect(JudgeConfig.merge()).toEqual({ mode: "executors", models: [], maxRounds: 3, allowOtherProviders: false })
    const global = JudgeConfig.parse('{"mode":"always","maxRounds":99,"models":[" a/b ",""]}').value
    expect(global).toEqual({ mode: "always", maxRounds: JudgeConfig.MAX_ROUNDS_LIMIT, models: ["a/b"] })
    expect(JudgeConfig.merge(global, { mode: "off" }, JudgeConfig.fromEnv({ MOLLY_JUDGE_MAX_ROUNDS: "2" }))).toEqual({
      mode: "off",
      models: ["a/b"],
      maxRounds: 2,
      allowOtherProviders: false,
    })
    expect(JudgeConfig.parse("{").warning).toBeDefined()
    expect(JudgeConfig.parse('{"mode":"sometimes"}').warning).toBeDefined()
    expect(JudgeConfig.fromEnv({ MOLLY_JUDGE: "bogus" })).toEqual({})
    expect(JudgeConfig.fromEnv({ MOLLY_JUDGE: "OFF", MOLLY_JUDGE_MODELS: "a/b, c/d" })).toEqual({
      mode: "off",
      models: ["a/b", "c/d"],
    })
  })

  test("executors are checked by default and the interactive session is opt-in, by mode or by override", () => {
    const executor = { isExecutor: true }
    const brain = { isExecutor: false }
    expect(JudgeConfig.applies({ mode: "executors", ...executor })).toBe(true)
    expect(JudgeConfig.applies({ mode: "executors", ...brain })).toBe(false)
    expect(JudgeConfig.applies({ mode: "executors", override: "on", ...brain })).toBe(true)
    expect(JudgeConfig.applies({ mode: "always", ...brain })).toBe(true)
    expect(JudgeConfig.applies({ mode: "always", override: "off", ...executor })).toBe(false)
    expect(JudgeConfig.applies({ mode: "off", ...executor })).toBe(false)
    expect(JudgeConfig.applies({ mode: "off", override: "on", ...executor })).toBe(true)
  })

  test("not done sends the work back until the cap, then asks the user once", () => {
    let loop = JudgeConfig.FRESH
    const steps: string[] = []
    for (let index = 0; index < 3; index++) {
      const next = JudgeConfig.step(loop, "not_done", 2)
      steps.push(next.action + (next.action === "ask_user" && next.capped ? ":capped" : ""))
      loop = next.loop
    }
    expect(steps).toEqual(["steer", "steer", "ask_user:capped"])
    expect(loop).toEqual({ rounds: 2, parked: true })
  })

  test("done resets the budget and needs_user parks without spending a round", () => {
    expect(JudgeConfig.step({ rounds: 2, parked: false }, "done", 3)).toEqual({ action: "accept", loop: JudgeConfig.FRESH })
    expect(JudgeConfig.step({ rounds: 1, parked: false }, "needs_user", 3)).toEqual({
      action: "ask_user",
      loop: { rounds: 1, parked: true },
      capped: false,
    })
  })

  test("edit rights follow the last matching rule and ask still counts", () => {
    expect(canEdit([{ action: "*", resource: "*", effect: "allow" }])).toBe(true)
    expect(canEdit([{ action: "*", resource: "*", effect: "deny" }, { action: "read", resource: "*", effect: "allow" }])).toBe(false)
    expect(canEdit([{ action: "*", resource: "*", effect: "allow" }, { action: "edit", resource: "*", effect: "deny" }])).toBe(false)
    expect(canEdit([{ action: "edit", resource: "*", effect: "deny" }, { action: "edit", resource: "*", effect: "ask" }])).toBe(true)
    expect(canEdit([])).toBe(true)
  })
})

describe("approval of a repository's profile", () => {
  test("is untrusted until approved, pinned to the content, and per project", () => {
    expect(JudgeTrust.state({}, "/p", "h1")).toBe("unapproved")
    const approved = JudgeTrust.approve({}, "/p", "h1")
    expect(JudgeTrust.state(approved, "/p", "h1")).toBe("trusted")
    expect(JudgeTrust.state(approved, "/p", "h2")).toBe("changed")
    expect(JudgeTrust.state(approved, "/other", "h1")).toBe("unapproved")
    expect(JudgeTrust.parse(JudgeTrust.render(approved))).toEqual(approved)
    // A damaged store approves nothing.
    for (const bad of ["{", '{"projects":[]}', '{"projects":{"/p":1}}', undefined]) expect(JudgeTrust.parse(bad)).toEqual({})
  })
})

describe("molly home", () => {
  test("is MOLLY_HOME or ~/.molly, and never OpenCode's config directory", () => {
    expect(MollyHome.dir({ MOLLY_HOME: "/data/molly" })).toBe("/data/molly")
    expect(MollyHome.judge({ MOLLY_HOME: "/data/molly" })).toBe("/data/molly/judge")
    expect(MollyHome.dir({})).toMatch(/\.molly$/)
    expect(MollyHome.dir({ MOLLY_HOME: "  " })).toMatch(/\.molly$/)
    // The same rule as the sandbox plugin: trimmed, and a leading `~` is the home directory.
    expect(MollyHome.dir({ MOLLY_HOME: "  /data/molly  " })).toBe("/data/molly")
    expect(MollyHome.dir({ MOLLY_HOME: "~" })).toBe(os.homedir())
    expect(MollyHome.dir({ MOLLY_HOME: " ~/molly-data " })).toBe(path.join(os.homedir(), "molly-data"))
    expect(MollyHome.dir({})).not.toContain("opencode")
  })
})

describe("redaction", () => {
  test("hides JSON pairs and credentials in URLs, and stays fast on hostile input", () => {
    expect(JudgeDigest.redact('{"password": "hunter2","api_key":"abcd1234","name":"ok"}')).toBe(
      '{"password": [redacted],"api_key":[redacted],"name":"ok"}',
    )
    expect(JudgeDigest.redact("postgres://user:hunter2pass@host/db")).toBe("postgres://user:[redacted]@host/db")
    for (const hostile of ["a.".repeat(8_000), "key".repeat(8_000), `token${" ".repeat(20_000)}x`, "a=".repeat(20_000)]) {
      const started = performance.now()
      JudgeDigest.redact(hostile)
      expect(performance.now() - started).toBeLessThan(200)
    }
  })

  test("hides credential-shaped values and leaves the rest", () => {
    expect(JudgeDigest.redact("API_KEY=abc123 and openai_token: xyz789\nok line")).toBe("API_KEY=[redacted] and openai_token: [redacted]\nok line")
    expect(JudgeDigest.redact("Authorization: Bearer abcdefghijklmnop1234")).toBe("Authorization: [redacted]")
    expect(JudgeDigest.redact("key sk-abcdefghijklmnopqrstuv end")).toBe("key [redacted] end")
    expect(JudgeDigest.redact("error TS2322: not assignable")).toBe("error TS2322: not assignable")
  })
})

describe("judge digest", () => {
  const base: JudgeDigest.Input = {
    goal: "Fix the <b>parser</b>",
    diff: "M src/parser.ts",
    claims: "All fixed, I ran the tests.",
    runs: [],
    round: 0,
    maxRounds: 3,
  }

  test("holds the goal, the change, the check results and the claims, all as escaped untrusted data", () => {
    const profile = must(profileText([{ name: "types", run: "bun run typecheck" }, { run: "bun test", required: false }]))
    const text = JudgeDigest.render({
      ...base,
      profile,
      runs: [run("types", "failed", { run: "bun run typecheck", exitCode: 2, output: "error TS2322: bad" })],
    })
    expect(text).toContain("<untrusted_goal>\nFix the &lt;b&gt;parser&lt;/b&gt;\n</untrusted_goal>")
    expect(text).toContain("<untrusted_change>\nM src/parser.ts\n</untrusted_change>")
    expect(text).toContain("- REQUIRED `bun run typecheck`: FAILED (exit 2)\n    error TS2322: bad")
    expect(text).toContain("- optional `bun test`: NOT RUN")
    expect(text).toContain("<untrusted_worker_claims>\nAll fixed, I ran the tests.\n</untrusted_worker_claims>")
  })

  test("says plainly when there is no profile, and cuts long text with a marker", () => {
    expect(JudgeDigest.render(base)).toContain("no verify profile")
    const long = JudgeDigest.render({ ...base, goal: "g".repeat(JudgeDigest.LIMITS.goal + 50), claims: "c".repeat(5_000) })
    expect(long).toContain("[cut: 50 more characters]")
    expect(long).toContain("[cut: 2000 earlier characters]")
  })
})
