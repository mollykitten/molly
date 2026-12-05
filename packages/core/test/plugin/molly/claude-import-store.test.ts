import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ClaudeModels } from "@opencode/core/plugin/molly/claude-import-models"
import { ClaudeSources } from "@opencode/core/plugin/molly/claude-import-sources"
import { ClaudeStore } from "@opencode/core/plugin/molly/claude-import-store"

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-claude-store-")))
const previous = process.env.MOLLY_HOME
const mollyHome = path.join(root, "molly-home")
process.env.MOLLY_HOME = mollyHome
afterAll(() => {
  if (previous === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previous
  rmSync(root, { recursive: true, force: true })
})
beforeEach(() => rmSync(mollyHome, { recursive: true, force: true }))

const models: ClaudeModels.Context = { available: new Set(["claude-agent/haiku"]), slots: {} }
const empty: ClaudeStore.Existing = {
  agents: new Map(),
  otherAgents: new Set(),
  skills: new Map(),
  otherSkills: new Set(),
  servers: new Map(),
  otherServers: new Set(),
  record: {},
}

const agent = (over: Partial<ClaudeSources.Agent> = {}): ClaudeSources.Agent => ({
  name: "scout",
  description: "Finds code.",
  tools: ["Read", "Grep"],
  model: "haiku",
  body: "You look things up.\n",
  raw: "",
  source: "~/.claude/agents/scout.md",
  ignored: [],
  ...over,
})

const skill = (over: Partial<ClaudeSources.Skill> = {}): ClaudeSources.Skill => ({
  id: "deploy",
  name: "deploy",
  description: "Ship it.",
  origin: "user",
  source: "~/.claude/skills/deploy",
  files: [{ path: "SKILL.md", bytes: Buffer.from("---\nname: deploy\ndescription: Ship it.\n---\nGo.\n") }],
  left: [],
  ...over,
})

const server = (over: Partial<ClaudeSources.McpServer> = {}): ClaudeSources.McpServer => ({
  name: "files",
  origin: "claude-code",
  source: "~/.claude.json",
  config: { type: "local", command: ["npx", "files-mcp", "--token", "ARG-SECRET"], environment: { API_KEY: "ENV-SECRET" } },
  notes: [],
  ...over,
})

const plan = (candidates: ClaudeStore.Candidates, existing: ClaudeStore.Existing = empty) => ClaudeStore.plan(candidates, existing, models)

describe("agent file", () => {
  test("the header is Molly's, the body is Claude's text untouched, the mapped model is in it", () => {
    const text = ClaudeStore.renderAgent(agent(), "scout", ClaudeModels.map("haiku", models))
    expect(text).toBe(
      [
        "---",
        'name: "scout"',
        'description: "Finds code."',
        "mode: subagent",
        'model: "claude-agent/haiku"',
        'claude-model: "haiku"',
        'claude-tools: "Read, Grep"',
        'claude-source: "~/.claude/agents/scout.md"',
        "---",
        "You look things up.\n",
      ].join("\n"),
    )
    // and it reads back as an ordinary header
    const parsed = ClaudeSources.parseMarkdown(text)
    expect(parsed?.data).toMatchObject({ name: "scout", mode: "subagent", model: "claude-agent/haiku" })
    expect(parsed?.body).toBe("You look things up.\n")
  })

  test("a description with quotes, colons and newlines survives the header", () => {
    const text = ClaudeStore.renderAgent(agent({ description: 'Says "hi": then\nleaves # alone' }), "scout", undefined)
    expect(ClaudeSources.parseMarkdown(text)?.data.description).toBe('Says "hi": then\nleaves # alone')
  })
})

describe("tool limits", () => {
  test("a tool list denies what it leaves out, and Bash(pattern) keeps only that pattern", () => {
    const { rules } = ClaudeStore.rulesFor(["Read", "Grep", "Bash(rg *)", "Bash(git log:*)"], undefined)
    expect(rules).toEqual([
      { action: "edit", resource: "*", effect: "deny" },
      { action: "patch", resource: "*", effect: "deny" },
      { action: "write", resource: "*", effect: "deny" },
      { action: "shell", resource: "*", effect: "deny" },
      { action: "shell", resource: "rg *", effect: "allow" },
      { action: "shell", resource: "git log *", effect: "allow" },
      { action: "webfetch", resource: "*", effect: "deny" },
      { action: "websearch", resource: "*", effect: "deny" },
      { action: "subagent", resource: "*", effect: "deny" },
    ])
  })

  test("a bare Bash leaves the shell alone, Edit and Write open their actions, no list means no rules", () => {
    expect(ClaudeStore.rulesFor(["Bash", "Edit", "Write", "WebFetch", "WebSearch", "Task"], undefined).rules).toEqual([])
    expect(ClaudeStore.rulesFor(undefined, undefined).rules).toEqual([])
    expect(ClaudeStore.rulesFor(["Edit"], undefined).rules.map((rule) => rule.action)).toEqual(["write", "shell", "webfetch", "websearch", "subagent"])
  })

  test("disallowed tools are denied; a denied Bash pattern carries over, any other pattern is said not to", () => {
    const { rules, notes } = ClaudeStore.rulesFor(undefined, ["Write", "Bash(rm:*)", "Read(.env)", "mcp__x__y"])
    expect(rules).toEqual([
      { action: "write", resource: "*", effect: "deny" },
      { action: "shell", resource: "rm *", effect: "deny" },
    ])
    expect(notes).toEqual(["1 denied tool pattern could not be carried over."])
  })

  test("a list that leaves out the Task tool denies other agents, so a limited agent cannot hand work to a free one", () => {
    expect(ClaudeStore.rulesFor(["Read"], undefined).rules).toContainEqual({ action: "subagent", resource: "*", effect: "deny" })
    expect(ClaudeStore.rulesFor(["Read", "Task"], undefined).rules).not.toContainEqual({ action: "subagent", resource: "*", effect: "deny" })
  })
})

describe("what an item shows", () => {
  test("a server's preview hides secrets: values of variables, headers, arguments after --token, and a URL's credentials", () => {
    const [local, remote] = plan({
      agents: [],
      skills: [],
      mcp: {
        servers: [
          server(),
          server({ name: "docs", config: { type: "remote", url: "https://user:PASS@docs.example.com/mcp?key=QUERY-SECRET", headers: { Authorization: "Bearer HEADER-SECRET" } } }),
        ],
        blocked: [],
        problems: [],
      },
    })
    expect(local!.item.secrets).toEqual(["API_KEY"])
    expect(remote!.item.secrets).toEqual(["Authorization"])
    const shown = JSON.stringify([local!.item, remote!.item])
    for (const secret of ["ARG-SECRET", "ENV-SECRET", "PASS", "QUERY-SECRET", "HEADER-SECRET"]) expect(shown).not.toContain(secret)
    expect(local!.item.preview).toContain("env: API_KEY (values hidden)")
    expect(remote!.item.preview).toContain("headers: Authorization (values hidden)")
    // the write keeps them whole, it is what gets copied
    expect(JSON.stringify(local!.write)).toContain("ENV-SECRET")
  })

  test("an agent's model mapping and what is not carried over are told", () => {
    const [entry] = plan({ agents: [agent({ ignored: ["hooks"] })], skills: [] })
    expect(entry!.item.model).toMatchObject({ claude: "haiku", mapped: "claude-agent/haiku" })
    expect(entry!.item.notes.join(" ")).toContain("Not carried over: hooks.")
    expect(entry!.item.notes.join(" ")).toContain("permission rules")
  })

  test("a skill with scripts says they will not run, a name Molly cannot take is blocked", () => {
    const [entry] = plan({
      agents: [],
      skills: [skill({ files: [...skill().files, { path: "scripts/run.sh", bytes: Buffer.from("echo") }] })],
    })
    expect(entry!.item.files).toBe(2)
    expect(entry!.item.notes.join(" ")).toContain("scripts will not run")
    const [bad] = plan({ agents: [agent({ name: "bad name!" })], skills: [] })
    expect(bad!.item.blocked).toMatch(/characters/)
  })

  test("the preview is cut to a few lines", () => {
    const long = Array.from({ length: 40 }, (_, line) => `line ${line}`).join("\n")
    const preview = ClaudeStore.previewOf(long)
    expect(preview.split("\n").length).toBeLessThanOrEqual(13)
    expect(preview.endsWith("…")).toBe(true)
  })
})

describe("conflicts", () => {
  const rendered = ClaudeStore.renderAgent(agent(), "scout", ClaudeModels.map("haiku", models))

  test("nothing there, a built-in of the same name, the user's own, an identical copy, a changed import", () => {
    const base = plan({ agents: [agent()], skills: [] })[0]!.item
    expect(base.conflict).toBe("none")
    expect(plan({ agents: [agent()], skills: [] }, { ...empty, otherAgents: new Set(["scout"]) })[0]!.item.conflict).toBe("builtin")
    expect(plan({ agents: [agent()], skills: [] }, { ...empty, agents: new Map([["scout", "my own scout"]]) })[0]!.item.conflict).toBe("exists")
    expect(plan({ agents: [agent()], skills: [] }, { ...empty, agents: new Map([["scout", rendered]]) })[0]!.item.conflict).toBe("same")
    const record = { "agent:scout.md": { kind: "agent" as const, name: "scout", hash: "old", importedAt: 1234, into: "agent scout" } }
    const changed = plan({ agents: [agent()], skills: [] }, { ...empty, agents: new Map([["scout", "an older import"]]), record })[0]!.item
    expect(changed).toMatchObject({ conflict: "changed", importedAt: 1234 })
  })

  test("the same text typed by hand is 'same', not a conflict, for instructions too", () => {
    const text = "# Rules\n"
    const candidates = { agents: [], skills: [], instructions: { text, source: "~/.claude/CLAUDE.md" } }
    expect(plan(candidates)[0]!.item.conflict).toBe("none")
    expect(plan(candidates, { ...empty, instructions: text })[0]!.item.conflict).toBe("same")
    expect(plan(candidates, { ...empty, instructions: "mine" })[0]!.item.conflict).toBe("exists")
  })

  test("skills and servers compare by content", () => {
    const stored = ClaudeStore.skillHash(skill().files)
    expect(plan({ agents: [], skills: [skill()] }, { ...empty, skills: new Map([["deploy", stored]]) })[0]!.item.conflict).toBe("same")
    expect(plan({ agents: [], skills: [skill()] }, { ...empty, skills: new Map([["deploy", "other"]]) })[0]!.item.conflict).toBe("exists")
    expect(plan({ agents: [], skills: [skill()] }, { ...empty, otherSkills: new Set(["deploy"]) })[0]!.item.conflict).toBe("builtin")
    const mcp = { servers: [server()], blocked: [], problems: [] }
    const text = ClaudeStore.serverText(server().config)
    expect(plan({ agents: [], skills: [], mcp }, { ...empty, servers: new Map([["files", text]]) })[0]!.item.conflict).toBe("same")
    expect(plan({ agents: [], skills: [], mcp }, { ...empty, servers: new Map([["files", "{}"]]) })[0]!.item.conflict).toBe("exists")
    expect(plan({ agents: [], skills: [], mcp }, { ...empty, otherServers: new Set(["files"]) })[0]!.item.conflict).toBe("builtin")
  })

  test("the hash changes when the source does, so a changed source cannot be imported under an old list", () => {
    const one = plan({ agents: [agent()], skills: [] })[0]!.item.hash
    const two = plan({ agents: [agent({ raw: "a different file" })], skills: [] })[0]!.item.hash
    expect(one).not.toBe(two)
    // a model that was not connected before and is now does not change what the screen sends back
    const connected = ClaudeStore.plan({ agents: [agent()], skills: [] }, empty, { available: new Set(["claude-agent/haiku", "x/y"]), slots: {} })[0]!.item.hash
    const before = ClaudeStore.plan({ agents: [agent()], skills: [] }, empty, { available: new Set(), slots: {} })[0]!.item.hash
    expect(connected).toBe(before)
  })
})

describe("project servers", () => {
  const project = path.join(root, "app")

  test("secrets, a missing folder and a URL with credentials are blocked: a project's config is part of the repository", () => {
    mkdirSync(project, { recursive: true })
    const mcp = (config: ClaudeSources.McpServer["config"], directory = project) => ({
      servers: [server({ name: "p", origin: "project", project: directory, config })],
      blocked: [],
      problems: [],
    })
    expect(plan({ agents: [], skills: [], mcp: mcp({ type: "local", command: ["node", "srv.js"] }) })[0]!.item.blocked).toBeUndefined()
    expect(plan({ agents: [], skills: [], mcp: mcp({ type: "local", command: ["node"], environment: { K: "V" } }) })[0]!.item.blocked).toMatch(/secret/)
    expect(plan({ agents: [], skills: [], mcp: mcp({ type: "remote", url: "https://x.example.com", headers: { A: "b" } }) })[0]!.item.blocked).toMatch(/secret/)
    expect(plan({ agents: [], skills: [], mcp: mcp({ type: "remote", url: "https://x.example.com/mcp?token=abc" }) })[0]!.item.blocked).toMatch(/secret/)
    expect(plan({ agents: [], skills: [], mcp: mcp({ type: "local", command: ["node", "--api-key", "abc"] }) })[0]!.item.blocked).toMatch(/secret/)
    expect(plan({ agents: [], skills: [], mcp: mcp({ type: "local", command: ["node"] }, path.join(root, "nowhere")) })[0]!.item.blocked).toMatch(/not there/)
  })

  test("a server goes into the project's opencode.json, and the file's comments and other keys stay", () => {
    const dir = path.join(root, "app2")
    mkdirSync(dir, { recursive: true })
    writeFileSync(path.join(dir, "opencode.jsonc"), '{\n  // keep me\n  "theme": "dark",\n  "mcp": { "old": { "type": "local", "command": ["x"] } }\n}\n')
    ClaudeStore.writeProjectServer(dir, "local", { type: "local", command: ["node", "srv.js"] })
    const text = readFileSync(path.join(dir, "opencode.jsonc"), "utf8")
    expect(text).toContain("// keep me")
    expect(text).toContain('"theme": "dark"')
    expect(text).toContain('"old"')
    expect(ClaudeStore.readProjectServer(dir, "local")).toBe(ClaudeStore.serverText({ type: "local", command: ["node", "srv.js"] }))
    expect(ClaudeStore.readProjectServer(dir, "missing")).toBeUndefined()
  })

  test("with no config file a new opencode.json is written; a linked config is refused; Molly's own folder is refused", () => {
    const dir = path.join(root, "app3")
    mkdirSync(dir, { recursive: true })
    ClaudeStore.writeProjectServer(dir, "a", { type: "remote", url: "https://x.example.com/mcp" })
    expect(JSON.parse(readFileSync(path.join(dir, "opencode.json"), "utf8"))).toEqual({ mcp: { servers: { a: { type: "remote", url: "https://x.example.com/mcp" } } } })
    expect(statSync(path.join(dir, "opencode.json")).mode & 0o777).toBe(0o644)

    const linked = path.join(root, "app4")
    mkdirSync(linked, { recursive: true })
    writeFileSync(path.join(root, "real.json"), "{}")
    require("node:fs").symlinkSync(path.join(root, "real.json"), path.join(linked, "opencode.json"))
    expect(() => ClaudeStore.writeProjectServer(linked, "a", { type: "local", command: ["x"] })).toThrow(/symbolic link/)

    mkdirSync(mollyHome, { recursive: true })
    expect(() => ClaudeStore.writeProjectServer(mollyHome, "a", { type: "local", command: ["x"] })).toThrow(/own data folder/)
    expect(() => ClaudeStore.writeProjectServer("relative/dir", "a", { type: "local", command: ["x"] })).toThrow(/absolute/)
  })
})

describe("what is written", () => {
  test("instructions: written, or appended after a rule line; private file", () => {
    ClaudeStore.writeInstructions("# Claude rules\n", "write")
    expect(readFileSync(path.join(mollyHome, "AGENTS.md"), "utf8")).toBe("# Claude rules\n")
    ClaudeStore.writeInstructions("# More\n", "append")
    expect(readFileSync(path.join(mollyHome, "AGENTS.md"), "utf8")).toBe("# Claude rules\n\n---\n\n# More\n")
    expect(statSync(path.join(mollyHome, "AGENTS.md")).mode & 0o777).toBe(0o600)
  })

  test("agent file: private, and listed back", () => {
    ClaudeStore.writeAgentFile("scout", "---\nname: scout\n---\nbody\n")
    expect(statSync(path.join(mollyHome, "agents", "scout.md")).mode & 0o777).toBe(0o600)
    expect(ClaudeStore.readStoredAgents().map((stored) => stored.id)).toEqual(["scout"])
  })

  test("skill folder: every file copied with its bytes, replaced as a whole, no half-written folder left", () => {
    const binary = Buffer.from([0, 1, 2, 255, 254])
    ClaudeStore.writeSkillFolder("deploy", [...skill().files, { path: "assets/logo.bin", bytes: binary }])
    expect(readFileSync(path.join(mollyHome, "skills", "deploy", "assets", "logo.bin")).equals(binary)).toBe(true)
    ClaudeStore.writeSkillFolder("deploy", skill().files)
    expect(existsSync(path.join(mollyHome, "skills", "deploy", "assets"))).toBe(false)
    expect(ClaudeStore.readStoredSkills().has("deploy")).toBe(true)
    expect(ClaudeStore.readStoredSkills().get("deploy")).toBe(ClaudeStore.skillHash(skill().files))
    // nothing but the skill is in the skills folder
    expect(require("node:fs").readdirSync(path.join(mollyHome, "skills"))).toEqual(["deploy"])
    expect(() => ClaudeStore.writeSkillFolder("x", [{ path: "../escape.txt", bytes: Buffer.from("x") }])).toThrow(/leaves/)
    expect(existsSync(path.join(mollyHome, "skills", "escape.txt"))).toBe(false)
    expect(lstatSync(path.join(mollyHome, "skills")).isDirectory()).toBe(true)
  })

  test("the record keeps what was imported and survives a restart; a damaged record is empty", () => {
    expect(ClaudeStore.readRecord()).toEqual({})
    const entry = { kind: "agent" as const, name: "scout", hash: "h", importedAt: 5, into: "agent scout" }
    ClaudeStore.writeRecord({ "agent:scout.md": entry })
    expect(ClaudeStore.readRecord()).toEqual({ "agent:scout.md": entry })
    writeFileSync(ClaudeStore.recordFile(), "{ not json")
    expect(ClaudeStore.readRecord()).toEqual({})
  })
})

describe("secrets in a command line", () => {
  const hidden = (...words: string[]) => ClaudeStore.maskImportCommand(words)

  test("the three common ways a token rides in an argument are hidden", () => {
    expect(hidden("docker", "run", "-i", "--rm", "-e", "GITHUB_PERSONAL_ACCESS_TOKEN=ghp_SECRETSECRET1234", "ghcr.io/github/github-mcp-server")).toEqual({
      text: "docker run -i --rm -e \u2022\u2022\u2022 ghcr.io/github/github-mcp-server",
      hidden: 1,
    })
    expect(hidden("npx", "@modelcontextprotocol/server-postgres", "postgresql://user:pw@host/db").text).toBe("npx @modelcontextprotocol/server-postgres \u2022\u2022\u2022")
    expect(hidden("mcp-remote", "https://h/sse", "--header", "Authorization: Bearer abc").text).toBe("mcp-remote https://h/sse --header \u2022\u2022\u2022")
  })

  test("the value after a secret-looking flag, NAME=value anywhere, and a key-like word are hidden; plain words and paths stay", () => {
    expect(hidden("srv", "--api-key", "abc123").text).toBe("srv --api-key \u2022\u2022\u2022")
    expect(hidden("srv", "--token=abc").text).toBe("srv --token=\u2022\u2022\u2022")
    expect(hidden("srv", "KEY=v").text).toBe("srv KEY=\u2022\u2022\u2022")
    expect(hidden("srv", "ghp_abcdefghijklmnop1234").text).toBe("srv \u2022\u2022\u2022")
    expect(hidden("node", "/Users/me/dev/server.js", "--port", "3000", "-y", "files-mcp")).toEqual({ text: "node /Users/me/dev/server.js --port 3000 -y files-mcp", hidden: 0 })
  })

  test("a project's server whose arguments could hold a secret is not written into the repository", () => {
    const check = (...command: string[]) => ClaudeStore.hasSecrets(server({ origin: "project", project: "/p", config: { type: "local", command } }))
    expect(check("docker", "run", "-e", "GITHUB_PERSONAL_ACCESS_TOKEN=ghp_X", "img")).toBe(true)
    expect(check("npx", "pg-mcp", "postgresql://user:pw@host/db")).toBe(true)
    expect(check("mcp-remote", "https://h/sse", "--header", "Authorization: Bearer abc")).toBe(true)
    expect(check("npx", "-y", "files-mcp", "--root", "src")).toBe(false)
    expect(ClaudeStore.hasSecrets(server({ config: { type: "remote", url: "https://host.example.com/s/9f8a7b6c5d4e3f2a1b0c9d8e" } }))).toBe(true)
    expect(ClaudeStore.hasSecrets(server({ config: { type: "remote", url: "https://host.example.com/mcp" } }))).toBe(false)
  })
})

describe("two items for one target", () => {
  test("the same server in two files, or a skill of the user's and of a plugin, are not both new", () => {
    const mcp = {
      servers: [
        server({ name: "github", origin: "claude-code", source: "~/.claude.json" }),
        server({ name: "github", origin: "claude-desktop", source: "~/Library/Application Support/Claude/claude_desktop_config.json" }),
      ],
      blocked: [],
      problems: [],
    }
    const [one, two] = plan({ agents: [], skills: [], mcp })
    expect(one!.item.conflict).toBe("none")
    expect(two!.item.conflict).toBe("exists")
    expect(two!.item.notes.join(" ")).toContain("same name as ~/.claude.json")

    const [a, b] = plan({ agents: [], skills: [skill(), skill({ origin: "plugin:p@m", source: "~/.claude/plugins/p/skills/deploy" })] })
    expect([a!.item.conflict, b!.item.conflict]).toEqual(["none", "exists"])
  })
})

describe("project folders", () => {
  test("the home folder itself and the folders above it are not a project", () => {
    expect(ClaudeStore.projectFolderProblem(os.homedir())).toMatch(/home folder|data folder/)
    expect(ClaudeStore.projectFolderProblem(path.dirname(os.homedir()))).toMatch(/home folder|data folder|not there/)
  })

  test("a project that is the home folder is blocked in the plan, not at write time", () => {
    const [entry] = plan({
      agents: [],
      skills: [],
      mcp: { servers: [server({ name: "p", origin: "project", project: os.homedir(), config: { type: "local", command: ["node"] } })], blocked: [], problems: [] },
    })
    expect(entry!.item.blocked).toMatch(/home folder|data folder/)
  })
})

describe("built-in agents", () => {
  const planned = () => {
    const entries = plan({ agents: [agent()], skills: [] }, { ...empty, otherAgents: new Set(["scout"]) })
    return new Map(entries.map((entry) => [entry.item.key, entry] as const))
  }

  test("a built-in agent is not replaced: replace is refused, keep both brings it in beside it", () => {
    const entry = [...planned().values()][0]!
    expect(entry.item.conflict).toBe("builtin")
    expect(entry.item.notes.join(" ")).toContain("comes in as scout-claude")
    const refused = ClaudeStore.applyChoice(planned(), { key: entry.item.key, hash: entry.item.hash, action: "replace" }, {}, 1)
    expect(refused).toMatchObject({ left: { reason: expect.stringContaining("is not replaced") } })
    expect(ClaudeStore.readStoredAgents()).toEqual([])
    const kept = ClaudeStore.applyChoice(planned(), { key: entry.item.key, hash: entry.item.hash, action: "keep-both" }, {}, 1)
    expect(kept).toMatchObject({ done: { into: "agent scout-claude" } })
    expect(ClaudeStore.readStoredAgents().map((stored) => stored.id)).toEqual(["scout-claude"])
  })

  test("a tool list says it does not limit MCP tools, and a local server says where the mask stops", () => {
    const [entry] = plan({ agents: [agent()], skills: [] })
    expect(entry!.item.notes.join(" ")).toContain("does not limit MCP tools")
    const [local] = plan({ agents: [], skills: [], mcp: { servers: [server()], blocked: [], problems: [] } })
    expect(local!.item.notes.join(" ")).toContain("Arguments are shown except those that look like secrets")
  })
})

describe("what an import leaves behind", () => {
  test("replacing or adding to AGENTS.md keeps what was there as AGENTS.md.bak", () => {
    ClaudeStore.writeInstructions("# Mine\n", "write")
    ClaudeStore.writeInstructions("# From Claude\n", "write")
    expect(readFileSync(path.join(mollyHome, "AGENTS.md.bak"), "utf8")).toBe("# Mine\n")
    expect(readFileSync(path.join(mollyHome, "AGENTS.md"), "utf8")).toBe("# From Claude\n")
    ClaudeStore.writeInstructions("# More\n", "append")
    expect(readFileSync(path.join(mollyHome, "AGENTS.md.bak"), "utf8")).toBe("# From Claude\n")
  })

  test("a skill folder being written is not a skill, and is cleared at the start", () => {
    ClaudeStore.writeSkillFolder("deploy", skill().files)
    mkdirSync(path.join(mollyHome, "skills", ".deploy.123.new"), { recursive: true })
    writeFileSync(path.join(mollyHome, "skills", ".deploy.123.new", "SKILL.md"), "half")
    mkdirSync(path.join(mollyHome, "skills", ".deploy.123.old"), { recursive: true })
    expect([...ClaudeStore.readStoredSkills().keys()]).toEqual(["deploy"])
    expect(ClaudeStore.cleanTemporarySkills()).toBe(2)
    expect(require("node:fs").readdirSync(path.join(mollyHome, "skills"))).toEqual(["deploy"])
  })
})
