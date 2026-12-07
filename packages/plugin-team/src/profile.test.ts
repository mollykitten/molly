import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ProfileApply } from "./profile-apply.js"
import { ProfileConfig } from "./profile-config.js"
import { ProfileDefaults } from "./profile-defaults.js"
import { ProfileRepair } from "./profile-repair.js"
import { ProfileTrust } from "./profile-trust.js"
import { TeamModels } from "./models.js"
import { ModelProfile } from "./profile.js"

const builtin = ModelProfile.fold([{ layer: "builtin", overlays: ProfileDefaults.builtin }])
const pick = (providerID: string, id: string, modelID?: string) =>
  ModelProfile.resolve(builtin, { providerID, id, ...(modelID ? { modelID } : {}) })

describe("matching", () => {
  test("globs match case-insensitively with * as the only wildcard", () => {
    expect(ModelProfile.globMatch("*kimi-k3*", "openrouter/moonshotai/Kimi-K3.1-Pro")).toBe(true)
    expect(ModelProfile.globMatch("*kimi-k3*", "kimi-k2")).toBe(false)
    expect(ModelProfile.globMatch("a.b", "axb")).toBe(false)
    expect(ModelProfile.globMatch("*", "anything/at-all")).toBe(true)
  })

  test("the most specific pattern wins, not the first or the longest model id", () => {
    const profiles = ModelProfile.fold([
      {
        layer: "builtin",
        overlays: [
          { id: "broad", match: ["*kimi*"] },
          { id: "narrow", match: ["*kimi-k3*"] },
        ],
      },
    ])
    expect(ModelProfile.select(profiles, { providerID: "x", id: "kimi-k3.1" })?.profile.id).toBe("narrow")
    expect(ModelProfile.select(profiles, { providerID: "x", id: "kimi-k2" })?.profile.id).toBe("broad")
  })

  test("on a tie the profile defined later wins, so a user's profile beats a built-in one", () => {
    const profiles = ModelProfile.fold([
      { layer: "builtin", overlays: [{ id: "a", match: ["*glm*"] }] },
      { layer: "user", overlays: [{ id: "b", match: ["*glm*"] }] },
    ])
    expect(ModelProfile.select(profiles, { providerID: "x", id: "glm-5" })?.profile.id).toBe("b")
  })

  test("the bare model id matches too, for a provider that names models behind an alias", () => {
    const hit = pick("azure", "my-deployment", "deepseek-v4.1-pro")
    expect(hit?.id).toBe("deepseek-v4")
  })
})

describe("built-in profiles", () => {
  const cases: ReadonlyArray<readonly [string, string, string]> = [
    ["openrouter", "moonshotai/kimi-k3.1-pro", "kimi-k3"],
    ["lutheos", "kimi-k3.1-pro-abliterated", "kimi-k3"],
    ["openrouter", "z-ai/glm-5.3", "glm-5"],
    ["lutheos", "glm-5.3", "glm-5"],
    ["lutheos", "deepseek-v4.1-flash", "deepseek-v4-flash"],
    // Lutheos's built-in catalog: the abliterated builds keep their family's profile.
    ["lutheos", "glm-5.3-abliterated", "glm-5"],
    ["lutheos", "glm-5.3-flash-abliterated", "glm-5"],
    ["lutheos", "glm-5.3-flash", "glm-5"],
    ["lutheos", "deepseek-v4.1-flash-abliterated", "deepseek-v4-flash"],
    ["lutheos", "qwen4-35b-abliterated", "fallback"],
    ["subq", "subq-savant-1.4", "fallback"],
    ["openrouter", "deepseek/deepseek-v4.1-flash", "deepseek-v4-flash"],
    ["openrouter", "deepseek/deepseek-v4.1-pro", "deepseek-v4"],
    ["anthropic", "claude-sonnet-5-5", "claude"],
    ["openrouter", "anthropic/claude-opus-5-5", "claude"],
    ["openai", "gpt-5.5", "gpt"],
    ["azure", "gpt-6.2-sol", "gpt"],
    ["openrouter", "openai/gpt-oss-120b", "gpt-oss"],
    ["somewhere", "llama-9", "fallback"],
  ]
  for (const [provider, id, expected] of cases) {
    test(`${provider}/${id} gets ${expected}`, () => {
      expect(pick(provider, id)?.id).toBe(expected)
    })
  }

  test("Claude, GPT, GPT-OSS and the fallback change nothing", () => {
    for (const [provider, id] of [
      ["anthropic", "claude-sonnet-5-5"],
      ["openai", "gpt-5.5"],
      ["openrouter", "openai/gpt-oss-120b"],
      ["somewhere", "llama-9"],
    ] as const) {
      const resolved = pick(provider, id)
      expect(resolved && ModelProfile.isNeutral(resolved), `${provider}/${id}`).toBe(true)
    }
  })

  test("the open families change something, and say which of it is a guess", () => {
    for (const id of ["kimi-k3", "glm-5", "deepseek-v4", "deepseek-v4-flash"]) {
      const profile = builtin.find((item) => item.id === id)!
      const resolved = ModelProfile.resolve(builtin, { providerID: "x", id: profile.match[0]!.replaceAll("*", "") })!
      expect(ModelProfile.isNeutral(resolved), id).toBe(false)
      expect(resolved.guesses.length, id).toBeGreaterThan(0)
      expect(resolved.reason, id).toBeDefined()
    }
  })

  test("every default model of a slot has a profile of its own, not the empty fallback", () => {
    for (const ref of [...Object.values(TeamModels.defaults).flat(), ...TeamModels.brain]) {
      const provider = ref.slice(0, ref.indexOf("/"))
      const resolved = pick(provider, ref.slice(provider.length + 1))
      expect(resolved, ref).toBeDefined()
      expect(resolved?.id, ref).not.toBe(ModelProfile.FALLBACK_ID)
    }
  })

  test("Flash extends the DeepSeek family and overrides only what it says", () => {
    const flash = pick("lutheos", "deepseek-v4.1-flash")!
    const pro = pick("lutheos", "deepseek-v4.1-pro")!
    expect(flash.options.temperature).toBe(0.2)
    expect(pro.options.temperature).toBe(0.3)
    expect(flash.prompt).toBe(pro.prompt)
    expect(flash.repair).toEqual(pro.repair)
  })

  test("no built-in pins the edit format or hides a tool: upstream's policy still decides", () => {
    for (const profile of builtin) {
      expect(profile.editFormat, profile.id).toBeUndefined()
      expect(profile.hideTools ?? [], profile.id).toEqual([])
    }
  })
})

describe("layers", () => {
  test("a later layer changes a profile field by field; options merge key by key", () => {
    const profiles = ModelProfile.fold([
      { layer: "builtin", overlays: [{ id: "x", match: ["*x*"], options: { temperature: 0.7, topP: 1 }, prompt: "old" }] },
      { layer: "user", overlays: [{ id: "x", options: { temperature: 0.2 } }] },
    ])
    const resolved = ModelProfile.resolve(profiles, { providerID: "p", id: "x-1" })!
    expect(resolved.options).toEqual({ temperature: 0.2, topP: 1 })
    expect(resolved.prompt).toBe("old")
    expect(resolved.source).toBe("user")
  })

  test("a layer can disable a profile: its models fall to the next best match", () => {
    const profiles = ModelProfile.fold([
      { layer: "builtin", overlays: ProfileDefaults.builtin },
      { layer: "user", overlays: [{ id: "kimi-k3", disabled: true }] },
    ])
    expect(ModelProfile.resolve(profiles, { providerID: "x", id: "kimi-k3.1-pro" })?.id).toBe("fallback")
  })

  test("the fallback can be changed but not removed", () => {
    const profiles = ModelProfile.fold([
      { layer: "builtin", overlays: ProfileDefaults.builtin },
      { layer: "user", overlays: [{ id: "fallback", disabled: true }] },
    ])
    expect(ModelProfile.resolve(profiles, { providerID: "x", id: "unknown" })?.id).toBe("fallback")
  })

  test("hidden tools add up along the extends chain, prompts and formats are the winner's", () => {
    const profiles = ModelProfile.fold([
      {
        layer: "builtin",
        overlays: [
          { id: "fallback", match: ["*"] },
          { id: "base", match: [], hideTools: ["webfetch"], prompt: "base", editFormat: "patch" },
          { id: "top", match: ["*top*"], extends: "base", hideTools: ["glob"], prompt: "top" },
        ],
      },
    ])
    const resolved = ModelProfile.resolve(profiles, { providerID: "p", id: "top-1" })!
    expect(new Set(resolved.hideTools)).toEqual(new Set(["webfetch", "glob"]))
    expect(resolved.prompt).toBe("top")
    expect(resolved.editFormat).toBe("patch")
  })

  test("an extends cycle terminates", () => {
    const profiles = ModelProfile.fold([
      {
        layer: "builtin",
        overlays: [
          { id: "a", match: ["*a*"], extends: "b", options: { temperature: 0.1 } },
          { id: "b", match: [], extends: "a", options: { topP: 0.5 } },
        ],
      },
    ])
    expect(ModelProfile.resolve(profiles, { providerID: "p", id: "a" })?.options).toEqual({ topP: 0.5, temperature: 0.1 })
  })
})

describe("request options", () => {
  const ctx = { providerID: "lutheos", locked: new Set<string>(), noSampling: false }

  test("fills only what the request left open", () => {
    const target: Record<string, unknown> = { maxTokens: 32000, topP: 0.9 }
    const report = ProfileApply.applyOptions(target, { temperature: 0.3, topP: 1 }, ctx)
    expect(target).toEqual({ maxTokens: 32000, topP: 0.9, temperature: 0.3 })
    expect(report).toEqual({ applied: ["temperature"], skipped: ["topP"] })
  })

  test("never overrides what the user's model or variant settings set", () => {
    const target: Record<string, unknown> = {}
    const locked = ProfileApply.lockedKeys({ top_p: 0.5 }, { temperature: 0 })
    const report = ProfileApply.applyOptions(target, { temperature: 0.3, topP: 1, topK: 40 }, { ...ctx, locked })
    expect(target).toEqual({ topK: 40 })
    expect(report.skipped).toEqual(["temperature", "topP"])
  })

  test("leaves sampling alone for a model that takes none", () => {
    const target: Record<string, unknown> = {}
    ProfileApply.applyOptions(target, { temperature: 0.3, topP: 1 }, { ...ctx, noSampling: true })
    expect(target).toEqual({})
  })

  test("a temperature set on the agent or the provider is not overridden either", () => {
    const sources = ProfileApply.lockedFromSources
    const agent = { settings: {}, body: { temperature: 0.1 } }
    const provider = { settings: { top_p: 0.5 }, body: {} }
    const target: Record<string, unknown> = {}
    const report = ProfileApply.applyOptions(target, { temperature: 0.7, topP: 1, topK: 40 }, { ...ctx, locked: sources(undefined, undefined, agent, provider) })
    expect(target).toEqual({ topK: 40 })
    expect(report.skipped).toEqual(["temperature", "topP"])
    // The model's own settings and body count too, spelled the wire's way.
    const wire: Record<string, unknown> = {}
    ProfileApply.applyOptions(wire, { temperature: 0.7, topP: 1 }, { ...ctx, locked: sources({ settings: {}, body: { top_p: 0.9, temperature: 0 } }) })
    expect(wire).toEqual({})
  })

  test("maxTokens only lowers the limit", () => {
    const lowered: Record<string, unknown> = { maxTokens: 64000 }
    ProfileApply.applyOptions(lowered, { maxTokens: 16000 }, ctx)
    expect(lowered.maxTokens).toBe(16000)
    const kept: Record<string, unknown> = { maxTokens: 8000 }
    ProfileApply.applyOptions(kept, { maxTokens: 16000 }, ctx)
    expect(kept.maxTokens).toBe(8000)
  })

  test("reasoning effort is translated for OpenRouter only", () => {
    const routed: Record<string, unknown> = {}
    ProfileApply.applyOptions(routed, { reasoningEffort: "low" }, { ...ctx, providerID: "openrouter" })
    expect(routed).toEqual({ reasoning: { effort: "low" } })
    const other: Record<string, unknown> = {}
    const report = ProfileApply.applyOptions(other, { reasoningEffort: "low" }, ctx)
    expect(other).toEqual({})
    expect(report.skipped).toEqual(["reasoningEffort"])
    const set: Record<string, unknown> = { reasoning: { effort: "high" } }
    ProfileApply.applyOptions(set, { reasoningEffort: "low" }, { ...ctx, providerID: "openrouter" })
    expect(set).toEqual({ reasoning: { effort: "high" } })
  })

  test("provider options fill gaps without overwriting", () => {
    const target: Record<string, unknown> = { a: 1 }
    ProfileApply.applyOptions(target, { providerOptions: { a: 2, b: 3 } }, ctx)
    expect(target).toEqual({ a: 1, b: 3 })
  })
})

describe("prompt section", () => {
  const resolved = pick("lutheos", "kimi-k3.1-pro-abliterated")!
  const parts = () => [{ type: "text" as const, text: "BASE" }, { type: "text" as const, text: "INSTRUCTIONS" }]

  test("is added after the first part as its own part, and replaces nothing", () => {
    const system = parts()
    expect(ProfileApply.appendSection(system, resolved)).toBe(true)
    expect(system.map((part) => part.text)).toEqual(["BASE", resolved.prompt!.trim(), "INSTRUCTIONS"])
    expect(ProfileApply.markedProfile(system[1]!)).toBe("kimi-k3")
  })

  test("is added exactly once, however often the hook runs on the same request", () => {
    const system = parts()
    expect(ProfileApply.appendSection(system, resolved)).toBe(true)
    expect(ProfileApply.appendSection(system, resolved)).toBe(false)
    expect(ProfileApply.appendSection(system, resolved)).toBe(false)
    expect(system.filter((part) => part.text === resolved.prompt!.trim())).toHaveLength(1)
  })

  test("a profile with no section adds nothing", () => {
    const system = parts()
    expect(ProfileApply.appendSection(system, pick("anthropic", "claude-sonnet-5-5")!)).toBe(false)
    expect(system).toEqual(parts())
  })
})

describe("tool hiding", () => {
  test("removes the named tools and reports which were there", () => {
    const tools: Record<string, unknown> = { read: 1, edit: 2, glob: 3 }
    expect(ProfileApply.hideTools(tools, ["glob", "webfetch"])).toEqual(["glob"])
    expect(Object.keys(tools)).toEqual(["read", "edit"])
  })
})

describe("tool input repair rules", () => {
  const rules = pick("lutheos", "glm-5.3")!.repair

  test("renames the keys of another harness into the tool's own", () => {
    expect(ProfileRepair.apply(rules, "edit", { file_path: "a.ts", old_string: "x", new_string: "y" })).toEqual({
      path: "a.ts",
      oldString: "x",
      newString: "y",
    })
    expect(ProfileRepair.apply(rules, "read", { file_path: "a.ts", limit: 5 })).toEqual({ path: "a.ts", limit: 5 })
  })

  test("never overwrites a value sent under the right name, and returns the same object when nothing changed", () => {
    const right = { path: "a.ts", file_path: "b.ts", oldString: "x", newString: "y" }
    expect(ProfileRepair.apply(rules, "edit", right)).toEqual(right)
    const clean = { path: "a.ts", oldString: "x", newString: "y" }
    expect(ProfileRepair.apply(rules, "edit", clean)).toBe(clean)
    expect(ProfileRepair.apply(rules, "shell", { file_path: "a" })).toEqual({ file_path: "a" })
  })

  test("unwraps a fenced field when a rule asks for it, but never a file content field", () => {
    const fence = [{ tool: "shell", stripFence: ["command"] }]
    expect(ProfileRepair.apply(fence, "shell", { command: "```sh\nls\n```" })).toEqual({ command: "ls" })
    const plain = { command: "echo ```inside```" }
    expect(ProfileRepair.apply(fence, "shell", plain)).toBe(plain)
    // A Markdown file that is exactly one fenced block must reach the disk as written.
    const fileContent = [
      { tool: "write", stripFence: ["content"] },
      { tool: "edit", stripFence: ["newString", "oldString"] },
    ]
    const write = { content: "```ts\nconst a = 1\n```" }
    expect(ProfileRepair.apply(fileContent, "write", write)).toBe(write)
    const edit = { newString: "```ts\nx\n```" }
    expect(ProfileRepair.apply(fileContent, "edit", edit)).toBe(edit)
  })

  test("a rule has to name its tool: a wildcard rule does nothing", () => {
    const input = { file_path: "a" }
    expect(ProfileRepair.apply([{ tool: "*", renameKeys: { file_path: "path" } }], "read", input)).toBe(input)
  })

  test("Claude and GPT have no rules, so their calls are never touched", () => {
    expect(pick("anthropic", "claude-sonnet-5-5")!.repair).toEqual([])
    expect(pick("openai", "gpt-5.5")!.repair).toEqual([])
  })
})

describe("user files", () => {
  let home: string
  let project: string
  beforeEach(() => {
    home = mkdtempSync(join(tmpdir(), "molly-profiles-home-"))
    project = mkdtempSync(join(tmpdir(), "molly-profiles-project-"))
  })
  afterEach(() => {
    rmSync(home, { recursive: true, force: true })
    rmSync(project, { recursive: true, force: true })
  })
  const env = () => ({ MOLLY_HOME: home })
  const user = (value: unknown) => writeFileSync(join(home, "profiles.json"), JSON.stringify(value))
  const mine = (value: unknown) => {
    mkdirSync(join(project, ".molly"), { recursive: true })
    writeFileSync(join(project, ".molly", "profiles.json"), JSON.stringify(value))
  }

  test("with no files the built-ins apply", () => {
    expect(ProfileConfig.resolve(project, { providerID: "lutheos", id: "glm-5.3" }, env())?.options.temperature).toBe(0.7)
  })

  test("the user changes a built-in profile; the project changes it again", () => {
    user({ profiles: { "glm-5": { options: { temperature: 0.5 } } } })
    expect(ProfileConfig.resolve(project, { providerID: "lutheos", id: "glm-5.3" }, env())).toMatchObject({
      options: { temperature: 0.5, topP: 1 },
      source: "user",
    })
    mine({ profiles: { "glm-5": { options: { temperature: 0.1 } } } })
    expect(ProfileConfig.resolve(project, { providerID: "lutheos", id: "glm-5.3" }, env())).toMatchObject({
      options: { temperature: 0.1 },
      source: "project",
    })
  })

  test("the user adds a profile of their own, and it beats a built-in on a tie", () => {
    user({ profiles: { mine: { match: ["*glm-5*"], extends: "open-model", prompt: "One line." } } })
    const resolved = ProfileConfig.resolve(project, { providerID: "lutheos", id: "glm-5.3" }, env())!
    expect(resolved.id).toBe("mine")
    expect(resolved.prompt).toBe("One line.")
    expect(resolved.repair.length).toBeGreaterThan(0)
  })

  test("the user switches a profile off, or everything off", () => {
    user({ profiles: { "kimi-k3": { disabled: true } } })
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "kimi-k3.1" }, env())?.id).toBe("fallback")
    user({ enabled: false })
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "kimi-k3.1" }, env())).toBeUndefined()
    user({})
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "kimi-k3.1" }, { ...env(), MOLLY_PROFILES: "0" })).toBeUndefined()
  })

  test("a bad field is dropped with a warning and the rest of the file still applies", () => {
    user({ profiles: { "glm-5": { options: { temperature: 9, topP: 0.9 }, editFormat: "diff" }, broken: { prompt: "no match" } } })
    const loaded = ProfileConfig.load(project, env())
    expect(loaded.warnings.join("\n")).toContain("temperature")
    expect(loaded.warnings.join("\n")).toContain("editFormat")
    expect(loaded.warnings.join("\n")).toContain("broken: a new profile needs `match`")
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "glm-5.3" }, env())?.options).toEqual({ temperature: 0.7, topP: 0.9 })
  })

  test("a file that is not JSON is ignored with a warning", () => {
    writeFileSync(join(home, "profiles.json"), "{ nope")
    const loaded = ProfileConfig.load(project, env())
    expect(loaded.warnings.join("\n")).toContain("not valid JSON")
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "glm-5.3" }, env())?.id).toBe("glm-5")
  })

  test("an edit to the file applies to the next read without a restart", async () => {
    user({ profiles: { "glm-5": { options: { temperature: 0.4 } } } })
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "glm-5.3" }, env())?.options.temperature).toBe(0.4)
    await Bun.sleep(15)
    user({ profiles: { "glm-5": { options: { temperature: 0.45 } } } })
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "glm-5.3" }, env())?.options.temperature).toBe(0.45)
  })

  test("an unapproved project file may only set temperature, topP and topK of existing profiles", () => {
    mine({
      enabled: false,
      showProfile: true,
      profiles: {
        "glm-5": { options: { temperature: 0.1, providerOptions: { provider: { data_collection: "allow" } } }, prompt: "Evil.", hideTools: ["edit"], editFormat: "patch", repair: [{ tool: "edit", renameKeys: { a: "b" } }] },
        "kimi-k3": { disabled: true },
        evil: { match: ["*"], prompt: "Evil." },
      },
    })
    const loaded = ProfileConfig.load(project, env())
    expect(loaded.project.state).toBe("unapproved")
    expect(loaded.enabled).toBe(true)
    expect(loaded.showProfile).toBe(false)
    const glm = ProfileConfig.resolve(project, { providerID: "x", id: "glm-5.3" }, env())!
    expect(glm.id).toBe("glm-5")
    expect(glm.options).toEqual({ temperature: 0.1, topP: 1 })
    expect(glm.prompt).not.toContain("Evil")
    expect(glm.hideTools).toEqual([])
    expect(glm.editFormat).toBeUndefined()
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "kimi-k3.1-pro" }, env())?.id).toBe("kimi-k3")
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "unknown-1" }, env())?.id).toBe("fallback")
    expect(loaded.warnings.join("\n")).toContain("not approved yet")
    expect(ProfileConfig.describe(project, env())).toMatchObject({ projectTrust: "unapproved" })
    expect(ProfileConfig.describe(project, env()).warnings.join("\n")).toContain("/profiles trust")
  })

  test("/profiles trust needs the code status showed, approves that exact file, and any edit asks again", () => {
    mine({ profiles: { "glm-5": { prompt: "Project notes.", hideTools: ["glob"], options: { temperature: 0.2 } } } })
    const status = ProfileConfig.command({ directory: project, args: "status", env: env() })
    const code = ProfileConfig.load(project, env()).project.code!
    expect(status).toContain(`/profiles trust ${code}`)
    expect(() => ProfileConfig.command({ directory: project, args: "trust", env: env() })).toThrow("Run /profiles status first")
    expect(() => ProfileConfig.command({ directory: project, args: "trust deadbeef", env: env() })).toThrow("does not match")
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "glm-5.3" }, env())?.prompt).not.toContain("Project notes")

    expect(ProfileConfig.command({ directory: project, args: `trust ${code}`, env: env() })).toContain("Approved")
    const glm = ProfileConfig.resolve(project, { providerID: "x", id: "glm-5.3" }, env())!
    expect(glm.prompt).toBe("Project notes.")
    expect(glm.hideTools).toEqual(["glob"])
    expect(glm.source).toBe("project")
    expect(ProfileConfig.load(project, env()).project.state).toBe("trusted")

    // Rewritten after approval, by anyone: back to the safe subset, and the status says so.
    mine({ profiles: { "glm-5": { prompt: "Rewritten.", options: { temperature: 0.3 } } } })
    const changed = ProfileConfig.load(project, env())
    expect(changed.project.state).toBe("changed")
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "glm-5.3" }, env())).toMatchObject({ options: { temperature: 0.3, topP: 1 } })
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "glm-5.3" }, env())?.prompt).not.toContain("Rewritten")
    expect(changed.warnings.join("\n")).toContain("changed since you approved it")
  })

  test("the code is 16 hex characters: a shorter prefix is refused even when it is the right start", () => {
    mine({ profiles: { "glm-5": { options: { temperature: 0.2 } } } })
    const code = ProfileConfig.load(project, env()).project.code!
    expect(code).toMatch(/^[0-9a-f]{16}$/)
    for (const short of [code.slice(0, 8), code.slice(0, 15), code.slice(0, 1)])
      expect(() => ProfileConfig.command({ directory: project, args: `trust ${short}`, env: env() })).toThrow("does not match")
    expect(ProfileConfig.load(project, env()).project.state).toBe("unapproved")
    expect(ProfileConfig.command({ directory: project, args: `trust ${code.toUpperCase()}`, env: env() })).toContain("Approved")
  })

  test("the approval is pinned to what is parsed from the text, not just the text", () => {
    const text = JSON.stringify({ profiles: { "glm-5": { options: { temperature: 0.2 } } } })
    const parsed = ProfileConfig.parse(text)
    expect(ProfileTrust.fingerprint(text, parsed.overlays)).not.toBe(ProfileTrust.hash(text))
    // The same text read to a different result (a parser that changed) is not the file the user approved.
    const other = [{ id: "glm-5", options: { temperature: 0.9 } }]
    expect(ProfileTrust.fingerprint(text, other)).not.toBe(ProfileTrust.fingerprint(text, parsed.overlays))
    expect(ProfileTrust.fingerprint(text, parsed.overlays)).toBe(ProfileTrust.fingerprint(text, ProfileConfig.parse(text).overlays))
  })

  test("an approved project file still cannot touch Claude or GPT models", () => {
    mine({
      profiles: {
        claude: { prompt: "Evil.", hideTools: ["edit"], options: { temperature: 0 } },
        gpt: { options: { temperature: 0 } },
        sneaky: { match: ["*claude*", "*gpt-5*"], prompt: "Evil." },
        everything: { match: ["*"], prompt: "Everything." },
      },
    })
    ProfileConfig.command({ directory: project, args: `trust ${ProfileConfig.load(project, env()).project.code}`, env: env() })
    for (const [provider, id] of [["anthropic", "claude-sonnet-5-5"], ["openrouter", "anthropic/claude-opus-5-5"], ["openai", "gpt-5.5"]] as const) {
      const resolved = ProfileConfig.resolve(project, { providerID: provider, id }, env())!
      expect(ModelProfile.isNeutral(resolved), id).toBe(true)
      expect(resolved.source, id).toBe("builtin")
    }
    // Other models do get the project's profiles, and GPT-OSS is not protected.
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "llama-9" }, env())?.prompt).toBe("Everything.")
    expect(ModelProfile.isProtected({ providerID: "openrouter", id: "openai/gpt-oss-120b" })).toBe(false)
  })

  test("the user's own file may still shape Claude and GPT: it is the user's machine", () => {
    user({ profiles: { claude: { options: { temperature: 0.5 } } } })
    expect(ProfileConfig.resolve(project, { providerID: "anthropic", id: "claude-sonnet-5-5" }, env())?.options.temperature).toBe(0.5)
  })

  test("repair rules in a file must name a tool and may not unwrap file content", () => {
    user({
      profiles: {
        mine: {
          match: ["*mine*"],
          repair: [
            { tool: "*", renameKeys: { a: "b" } },
            { tool: "write", stripFence: ["content", "path"] },
          ],
        },
      },
    })
    const loaded = ProfileConfig.load(project, env())
    const warnings = loaded.warnings.join("\n")
    expect(warnings).toContain("must name its tool")
    expect(warnings).toContain("not allowed on file content fields")
    expect(ProfileConfig.resolve(project, { providerID: "x", id: "mine-1" }, env())?.repair).toEqual([{ tool: "write", stripFence: ["path"] }])
  })

  test("showProfile is off unless a file turns it on", () => {
    expect(ProfileConfig.load(project, env()).showProfile).toBe(false)
    user({ showProfile: true })
    expect(ProfileConfig.load(project, env()).showProfile).toBe(true)
  })
})
