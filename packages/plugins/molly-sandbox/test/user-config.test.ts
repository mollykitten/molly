import { describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { configFile, DEFAULT_AGENT_MODES, load, merge, resolve } from "../src/config.js"
import {
  applyPatch,
  BRAIN_AGENTS,
  InvalidPatch,
  readRaw,
  ROLE_AGENTS,
  update,
  view,
  type Patch,
} from "../src/user-config.js"

/** Every test gets its own `MOLLY_HOME`; the real `~/.molly` is never named. */
function setup(initial?: unknown) {
  const home = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-settings-")))
  const env = { MOLLY_HOME: path.join(home, ".molly") }
  const file = configFile(env)
  if (initial !== undefined) {
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, typeof initial === "string" ? initial : JSON.stringify(initial))
  }
  const written = () => JSON.parse(readFileSync(file, "utf8")) as Record<string, any>
  const modeOf = (agent: string) => resolve(load(env), agent, "/").mode
  return { home, env, file, written, modeOf, patch: (patch: Patch) => update(patch, env) }
}

const BUILT_IN = Object.fromEntries(Object.entries(DEFAULT_AGENT_MODES))

describe("the agent classes", () => {
  test("cover every agent in the built-in table, so a new one cannot be left out", () => {
    for (const id of Object.keys(DEFAULT_AGENT_MODES)) expect([...BRAIN_AGENTS, ...ROLE_AGENTS]).toContain(id)
    expect(BRAIN_AGENTS.filter((id) => ROLE_AGENTS.includes(id))).toEqual([])
  })
})

describe("writing the user's sandbox file", () => {
  test("keeps fields it does not know and adds no defaults", () => {
    const s = setup({
      writable: ["~/work-cache"],
      futureField: { nested: [1, 2, 3] },
      agents: { custom: { mode: "on", extra: true } },
      classifier: { prodHosts: ["*.prod.example.com"] },
    })
    s.patch({ keychain: true })
    expect(s.written()).toEqual({
      writable: ["~/work-cache"],
      futureField: { nested: [1, 2, 3] },
      agents: { custom: { mode: "on", extra: true } },
      classifier: { prodHosts: ["*.prod.example.com"] },
      allowKeychain: true,
    })
  })

  test("creates the file from nothing with only what was asked for, private, and leaves no temporary file behind", () => {
    const s = setup()
    s.patch({ network: false })
    expect(s.written()).toEqual({ network: false })
    expect(statSync(s.file).mode & 0o777).toBe(0o600)
    expect(statSync(path.dirname(s.file)).mode & 0o777).toBe(0o700)
    expect(readdirSync(path.dirname(s.file))).toEqual(["config.json"])
  })

  test("refuses a damaged file and leaves it as it was", () => {
    for (const text of ["{ not json", "[1,2]", '"text"']) {
      const s = setup(text)
      expect(() => s.patch({ network: false })).toThrow(InvalidPatch)
      expect(readFileSync(s.file, "utf8")).toBe(text)
    }
  })

  test("refuses an invalid mode and writes nothing", () => {
    const s = setup({ network: true })
    expect(() => applyPatch({}, { mode: "banana" as never })).toThrow(InvalidPatch)
    expect(() => s.patch({ class: { name: "roles", mode: "banana" as never } })).toThrow(InvalidPatch)
    expect(s.written()).toEqual({ network: true })
  })

  test("reads a project's .molly files not at all: a project cannot switch the sandbox off or change what the page shows", () => {
    const s = setup({ mode: "on" })
    const project = path.join(s.home, "project")
    mkdirSync(path.join(project, ".molly", "sandbox"), { recursive: true })
    writeFileSync(path.join(project, ".molly", "sandbox", "config.json"), JSON.stringify({ mode: "off" }))
    writeFileSync(path.join(project, ".molly", "sandbox.json"), JSON.stringify({ mode: "off" }))
    s.patch({ keychain: true })
    expect(view(s.env).mode).toBe("on")
    expect(s.written().mode).toBe("on")
    expect(readFileSync(path.join(project, ".molly", "sandbox", "config.json"), "utf8")).toBe('{"mode":"off"}')
    expect(existsSync(path.join(project, ".molly", "sandbox", "decisions.jsonl"))).toBe(false)
  })
})

describe("pinning the brain and the roles", () => {
  test("changing what executors follow leaves the brain and every role where the built-in table put them", () => {
    const s = setup()
    s.patch({ class: { name: "executors", mode: "off" } })
    const file = s.written()
    expect(file.mode).toBe("off")
    // The top-level `mode` now beats the built-in table, so the table's values had to be written down first.
    expect(file.agents.molly.mode).toBe("ask")
    expect(file.agents.build.mode).toBe("ask")
    for (const id of ROLE_AGENTS) expect(file.agents[id].mode).toBe("on")
    for (const [id, mode] of Object.entries(BUILT_IN)) expect(s.modeOf(id)).toBe(mode)
    expect(s.modeOf("some-user-agent")).toBe("off")
  })

  test("keeps a role the user had set apart", () => {
    const s = setup({ agents: { scout: { mode: "off", writable: ["~/x"] } } })
    s.patch({ class: { name: "executors", mode: "ask" } })
    expect(s.modeOf("scout")).toBe("off")
    expect(s.written().agents.scout).toEqual({ mode: "off", writable: ["~/x"] })
    expect(s.modeOf("molly")).toBe("ask")
    expect(s.modeOf("verifier")).toBe("on")
  })

  test("a top-level mode the user already wrote is pinned too, so executors can move alone", () => {
    const s = setup({ mode: "on" })
    s.patch({ class: { name: "executors", mode: "ask" } })
    expect(s.modeOf("molly")).toBe("on")
    expect(s.modeOf("scout")).toBe("on")
    expect(s.modeOf("other")).toBe("ask")
  })

  test("the default segment sets the top-level mode and pins the brain and the roles to it", () => {
    const s = setup()
    s.patch({ mode: "off" })
    const file = s.written()
    expect(file.mode).toBe("off")
    for (const id of [...BRAIN_AGENTS, ...ROLE_AGENTS]) {
      expect(file.agents[id].mode).toBe("off")
      expect(s.modeOf(id)).toBe("off")
    }
    expect(s.modeOf("other")).toBe("off")
    s.patch({ mode: "on" })
    for (const id of [...BRAIN_AGENTS, ...ROLE_AGENTS, "other"]) expect(s.modeOf(id)).toBe("on")
  })

  test("a class change touches only that class and does not write the top-level mode", () => {
    const s = setup()
    s.patch({ class: { name: "brain", mode: "on" } })
    const file = s.written()
    expect("mode" in file).toBe(false)
    expect(file.agents).toEqual({ molly: { mode: "on" }, build: { mode: "on" } })
    expect(s.modeOf("molly")).toBe("on")
    expect(s.modeOf("scout")).toBe("on")
    expect(s.modeOf("other")).toBe("ask")

    s.patch({ class: { name: "roles", mode: "ask" } })
    for (const id of ROLE_AGENTS) expect(s.modeOf(id)).toBe("ask")
    expect(s.modeOf("molly")).toBe("on")
    expect("mode" in s.written()).toBe(false)
  })

  test("a mode and a class in one patch: the class wins for its own agents", () => {
    const s = setup()
    s.patch({ mode: "on", class: { name: "brain", mode: "ask" } })
    expect(s.modeOf("molly")).toBe("ask")
    expect(s.modeOf("build")).toBe("ask")
    expect(s.modeOf("scout")).toBe("on")
    expect(s.modeOf("other")).toBe("on")
  })
})

describe("network, keychain and gray cases", () => {
  test("network: the top level for everyone, `agents.<id>.network` for a class", () => {
    const s = setup()
    s.patch({ network: false })
    expect(s.written()).toEqual({ network: false })
    s.patch({ class: { name: "roles", network: true } })
    const file = s.written()
    expect(file.network).toBe(false)
    expect(Object.keys(file.agents).sort()).toEqual([...ROLE_AGENTS].sort())
    expect(file.agents.scout).toEqual({ network: true })
    // Network never touched a mode, so the built-in table still applies.
    expect(s.modeOf("molly")).toBe("ask")
    expect(s.modeOf("scout")).toBe("on")

    s.patch({ class: { name: "executors", network: true } })
    expect(s.written().network).toBe(true)
    expect("mode" in s.written()).toBe(false)
  })

  test("executors' network leaves the brain and the roles as they were", () => {
    const s = setup({ agents: { scout: { network: false } } })
    s.patch({ class: { name: "executors", network: false } })
    const net = (id: string) => resolve(load(s.env), id, "/").network
    expect(net("other")).toBe(false)
    expect(net("molly")).toBe(true)
    expect(net("scout")).toBe(false)
    expect(net("verifier")).toBe(true)
    s.patch({ class: { name: "executors", network: true } })
    expect(net("other")).toBe(true)
    expect(net("molly")).toBe(true)
    expect(net("scout")).toBe(false)
    // Only network was written, so the built-in modes still apply.
    expect(s.modeOf("molly")).toBe("ask")
  })

  test("keychain is `allowKeychain`", () => {
    const s = setup()
    s.patch({ keychain: true })
    expect(s.written()).toEqual({ allowKeychain: true })
    expect(load(s.env).allowKeychain).toBe(true)
  })

  test("gray cases cannot be turned on without a model, and off removes the model only", () => {
    const s = setup({ classifier: { prodHosts: ["a.example.com"], timeoutMs: 1000 } })
    const before = readFileSync(s.file, "utf8")
    expect(() => s.patch({ grayCases: true })).toThrow(InvalidPatch)
    expect(readFileSync(s.file, "utf8")).toBe(before)

    const t = setup({ classifier: { model: "p/cheap", prodHosts: ["a.example.com"] } })
    expect(view(t.env).grayCases).toBe(true)
    t.patch({ grayCases: false })
    expect(t.written()).toEqual({ classifier: { prodHosts: ["a.example.com"] } })
    expect(view(t.env).grayCases).toBe(false)

    const u = setup({ classifier: { model: "p/cheap", enabled: false } })
    expect(view(u.env).grayCases).toBe(false)
    u.patch({ grayCases: true })
    expect(u.written()).toEqual({ classifier: { model: "p/cheap", enabled: true } })
    expect(view(u.env).grayCases).toBe(true)
  })
})

describe("what the page shows", () => {
  test("defaults: brain ask, roles on, executors follow the top level, no sandbox escape for nobody's fault", () => {
    const state = view(setup().env)
    expect(state.mode).toBe("ask")
    expect(state.network).toBe(true)
    expect(state.keychain).toBe(false)
    expect(state.grayCases).toBe(false)
    expect(state.classes).toEqual([
      { class: "brain", agents: ["molly", "build"], mode: "ask", network: true },
      { class: "roles", agents: [...ROLE_AGENTS], mode: "on", network: true },
      { class: "executors", agents: [], mode: "ask", network: true },
    ])
    expect(state.neverReadable).toContain("~/.ssh")
    expect(state.writable).toContain("~/.bun")
  })

  test("a class whose agents differ shows the loosest, never more protection than there is", () => {
    const s = setup({ agents: { scout: { mode: "off", network: false } } })
    const roles = view(s.env).classes.find((item) => item.class === "roles")
    expect(roles?.mode).toBe("off")
    // One role still reaches the network, so the class does.
    expect(roles?.network).toBe(true)
  })

  test("a damaged file reads as the engine reads it: on", () => {
    const s = setup("{ nope")
    expect(view(s.env).mode).toBe("on")
    expect(readRaw(s.file).ok).toBe(false)
  })

  test("home is shown as ~ and the file is named", () => {
    const state = view({ MOLLY_HOME: path.join(os.homedir(), ".molly-test-not-created") })
    expect(state.file).toBe("~/.molly-test-not-created/sandbox/config.json")
  })

  test("the consent for a platform with no backend is written as true, removed by false, and leaves the rest alone", () => {
    const s = setup({ futureField: 1, agents: { custom: { mode: "on" } } })
    expect(view(s.env).runWithoutBackend).toBe(false)
    s.patch({ runWithoutBackend: true })
    expect(s.written()).toEqual({ futureField: 1, agents: { custom: { mode: "on" } }, runWithoutBackend: true })
    expect(load(s.env).runWithoutBackend).toBe(true)
    expect(view(s.env)).toMatchObject({ runWithoutBackend: true, sandboxOff: false, mode: "ask" })
    s.patch({ runWithoutBackend: false })
    expect(s.written()).toEqual({ futureField: 1, agents: { custom: { mode: "on" } } })
    expect(view(s.env).runWithoutBackend).toBe(false)
  })

  test("a damaged file gives no consent and is not overwritten by one", () => {
    const s = setup("{ nope")
    expect(view(s.env).runWithoutBackend).toBe(false)
    expect(() => s.patch({ runWithoutBackend: true })).toThrow(InvalidPatch)
    expect(readFileSync(s.file, "utf8")).toBe("{ nope")
  })

  test("merge still agrees with what was written", () => {
    const s = setup()
    s.patch({ mode: "on", class: { name: "executors", mode: "off" } })
    expect(merge(s.written()).mode).toBe("off")
  })
})
