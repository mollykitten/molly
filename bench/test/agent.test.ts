import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { agentCommand, buildIsolation, parseEvents, patchPluginSource } from "../src/agent"
import type { RunConfig } from "../src/types"
import { cleanup, tmp, write } from "./helpers"

afterAll(cleanup)

const ev = (o: unknown) => JSON.stringify(o)

describe("parseEvents", () => {
  const stream = [
    ev({ type: "step_start", part: {} }),
    ev({ type: "tool_use", part: { tool: "read", state: {} } }),
    ev({
      type: "tool_use",
      part: { tool: "execute", state: { metadata: { metadata: { toolCalls: [{ tool: "read" }, { tool: "grep" }, { tool: "edit" }] } } } },
    }),
    ev({ type: "step_finish", part: { cost: 0.01, tokens: { input: 100, output: 10, reasoning: 5, cache: { read: 50, write: 2 } } } }),
    ev({ type: "text", part: { messageID: "m2", text: "first part" } }),
    ev({ type: "text", part: { messageID: "m2", text: "second part" } }),
    ev({ type: "step_finish", part: { cost: 0.02, tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } } } }),
    "not json at all",
  ].join("\n")

  test("sums tokens and cost over steps", () => {
    const s = parseEvents(stream)
    expect(s.tokens).toEqual({ input: 101, output: 12, reasoning: 5, cacheRead: 50, cacheWrite: 2 })
    expect(s.cost).toBeCloseTo(0.03)
  })
  test("counts inner calls of the execute tool", () => {
    expect(parseEvents(stream).toolCalls).toBe(4)
  })
  test("the final answer is the text of the last message only", () => {
    const s = parseEvents([ev({ type: "text", part: { messageID: "m1", text: "thinking aloud" } }), stream].join("\n"))
    expect(s.finalText).toBe("first part\nsecond part")
  })
  test("provider errors are collected", () => {
    const s = parseEvents(ev({ type: "error", error: { type: "provider.quota", message: "Insufficient account credit" } }))
    expect(s.errors).toEqual(["Insufficient account credit"])
  })
})

describe("agentCommand", () => {
  const config = { model: "p/m", bin: "/bin/oc", agent: "scout" } as RunConfig
  test("quotes the prompt so it reaches the binary as one argument", () => {
    const cmd = agentCommand(config, "it's \"quoted\" $(rm -rf x)")
    expect(cmd).toContain("'--agent' 'scout'")
    expect(cmd.endsWith("'it'\\''s \"quoted\" $(rm -rf x)'")).toBe(true)
  })
})

describe("patchPluginSource", () => {
  test("points the config dir at OPENCODE_CONFIG_DIR", () => {
    const patched = patchPluginSource('const CONFIG_DIR = join(homedir(), ".config/opencode")\n')!
    expect(patched).toContain("process.env.OPENCODE_CONFIG_DIR ??")
  })
  test("refuses a plugin it does not understand", () => {
    expect(patchPluginSource("const CONFIG_DIR = '/somewhere'")).toBeUndefined()
  })
})

describe("buildIsolation", () => {
  function fixtures() {
    const home = tmp("bench-home-")
    write(home, "opencode.json", JSON.stringify({ $schema: "s", provider: { p: { options: { apiKey: "SECRET" } } }, instructions: ["~/mine.md"], plugins: ["x"] }))
    write(home, "plugin/index.ts", 'const CONFIG_DIR = join(homedir(), ".config/opencode")\n')
    write(home, "set/base.md", "# prompt\n")
    write(home, "set/tools.md", "## read\nnew\n")
    return home
  }
  const base: RunConfig = { label: "x", model: "p/m", bin: "oc", parallel: 1, timeoutSec: 1 }

  test("stock: provider and deny rules only, molly prompt switched off, private dirs", () => {
    const home = fixtures()
    const iso = buildIsolation(tmp("bench-iso-"), base, join(home, "opencode.json"), join(home, "plugin"))
    const cfg = JSON.parse(readFileSync(join(iso.configDir, "opencode.json"), "utf8"))
    expect(Object.keys(cfg).sort()).toEqual(["$schema", "permissions", "provider"])
    expect(statSync(join(iso.configDir, "opencode.json")).mode & 0o777).toBe(0o600)
    expect(iso.env.MOLLY_PROMPT).toBe("0")
    expect(iso.env.OPENCODE_CONFIG_DIR).toBe(iso.configDir)
    expect(existsSync(join(iso.configDir, "plugins"))).toBe(false)
    for (const key of ["XDG_CONFIG_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) expect(iso.env[key]!.startsWith(iso.root)).toBe(true)
  })

  test("molly: prompt set and patched plugin land in the isolated config", () => {
    const home = fixtures()
    const iso = buildIsolation(tmp("bench-iso-"), { ...base, promptSet: join(home, "set") }, join(home, "opencode.json"), join(home, "plugin"))
    expect(readFileSync(join(iso.configDir, "instructions/molly/base.md"), "utf8")).toBe("# prompt\n")
    expect(readFileSync(join(iso.configDir, "instructions/molly/tools.md"), "utf8")).toContain("## read")
    expect(readFileSync(join(iso.configDir, "plugins/molly-prompt/index.ts"), "utf8")).toContain("OPENCODE_CONFIG_DIR")
    expect(iso.env.MOLLY_PROMPT).toBeUndefined()
  })

  test("a prompt set without base.md is rejected", () => {
    const home = fixtures()
    write(home, "empty/readme.md", "x")
    expect(() => buildIsolation(tmp("bench-iso-"), { ...base, promptSet: join(home, "empty") }, join(home, "opencode.json"), join(home, "plugin"))).toThrow("no base.md")
  })

  test("skills are copied only when asked for", () => {
    const home = fixtures()
    write(home, "skills/learn/SKILL.md", "---\nname: learn\n---\n")
    const off = buildIsolation(tmp("bench-iso-"), base, join(home, "opencode.json"), join(home, "plugin"))
    expect(existsSync(join(off.configDir, "skills"))).toBe(false)
    const on = buildIsolation(tmp("bench-iso-"), { ...base, skills: join(home, "skills") }, join(home, "opencode.json"), join(home, "plugin"))
    expect(existsSync(join(on.configDir, "skills/learn/SKILL.md"))).toBe(true)
  })
})
