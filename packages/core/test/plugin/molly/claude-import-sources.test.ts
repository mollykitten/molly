import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ClaudeSources } from "@opencode/core/plugin/molly/claude-import-sources"

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-claude-sources-")))
afterAll(() => rmSync(root, { recursive: true, force: true }))

let counter = 0
/** A made-up home with the given files (path relative to the home, text or a Buffer). */
function home(files: Record<string, string | Buffer> = {}): string {
  const dir = path.join(root, `home-${counter++}`)
  mkdirSync(dir, { recursive: true })
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    writeFileSync(path.join(dir, name), content)
  }
  return dir
}

const agentFile = (header: string, body = "You look things up.\n") => `---\n${header}\n---\n${body}`

describe("CLAUDE.md", () => {
  test("reads the global file and labels it with ~", () => {
    const h = home({ ".claude/CLAUDE.md": "# Rules\nBe brief.\n" })
    const found = ClaudeSources.readInstructions(h)
    expect(found.item).toEqual({ text: "# Rules\nBe brief.\n", source: "~/.claude/CLAUDE.md" })
    expect(found.problems).toEqual([])
  })

  test("nothing there is not a problem, an empty file and a link are", () => {
    expect(ClaudeSources.readInstructions(home())).toEqual({ problems: [] })
    const empty = home({ ".claude/CLAUDE.md": "  \n" })
    expect(ClaudeSources.readInstructions(empty).problems).toEqual([{ source: "~/.claude/CLAUDE.md", message: "It is empty." }])
    const linked = home({ "elsewhere.md": "secret text" })
    mkdirSync(path.join(linked, ".claude"))
    symlinkSync(path.join(linked, "elsewhere.md"), path.join(linked, ".claude", "CLAUDE.md"))
    const found = ClaudeSources.readInstructions(linked)
    expect(found.item).toBeUndefined()
    expect(found.problems[0]?.message).toMatch(/symbolic link/)
  })

  test("a file over the size limit is refused", () => {
    const big = home({ ".claude/CLAUDE.md": "x".repeat(ClaudeSources.MAX_TEXT + 1) })
    expect(ClaudeSources.readInstructions(big).problems[0]?.message).toMatch(/larger than 1 MB/)
  })
})

describe("agents", () => {
  test("parses name, description, tools (string or list), disallowed tools, model and the body as it is", () => {
    const h = home({
      ".claude/agents/scout.md": agentFile("name: scout\ndescription: Finds code.\ntools: Read, Grep, Bash(rg *)\nmodel: haiku\ncolor: cyan", "Line one.\n\nLine two.\n"),
      ".claude/agents/review.md": agentFile("name: code-reviewer\ndescription: Reviews.\ntools:\n  - Read\n  - Grep\ndisallowedTools: Write\nmodel: claude-sonnet-5-5\nhooks: {}\npermissionMode: plan"),
      ".claude/agents/notes.txt": "not an agent",
    })
    const found = ClaudeSources.readAgents(h)
    expect(found.problems).toEqual([])
    expect(found.items.map((agent) => agent.name)).toEqual(["code-reviewer", "scout"])
    const scout = found.items.find((agent) => agent.name === "scout")!
    expect(scout).toMatchObject({ description: "Finds code.", tools: ["Read", "Grep", "Bash(rg *)"], model: "haiku", color: "cyan", source: "~/.claude/agents/scout.md" })
    expect(scout.body).toBe("Line one.\n\nLine two.\n")
    const reviewer = found.items.find((agent) => agent.name === "code-reviewer")!
    expect(reviewer).toMatchObject({ tools: ["Read", "Grep"], disallowedTools: ["Write"], model: "claude-sonnet-5-5" })
    expect(reviewer.ignored).toEqual(["hooks", "permissionMode"])
  })

  test("uses the file name when there is no name, and refuses a file with no description or a bad header", () => {
    const h = home({
      ".claude/agents/helper.md": agentFile("description: Helps."),
      ".claude/agents/nodesc.md": agentFile("name: nodesc"),
      ".claude/agents/broken.md": "---js\nconsole.log(process.env)\n---\nbody",
      ".claude/agents/yaml.md": "---\nname: [unclosed\n---\nbody",
    })
    const found = ClaudeSources.readAgents(h)
    expect(found.items.map((agent) => agent.name)).toEqual(["helper"])
    expect(found.problems.map((problem) => problem.source).toSorted()).toEqual([
      "~/.claude/agents/broken.md",
      "~/.claude/agents/nodesc.md",
      "~/.claude/agents/yaml.md",
    ])
    expect(found.problems.find((problem) => problem.source.endsWith("nodesc.md"))?.message).toBe("It has no description.")
    // a header with a language after the dashes is not parsed at all (gray-matter would run that language's engine)
    expect(found.problems.find((problem) => problem.source.endsWith("broken.md"))?.message).toBe("Its header is not valid.")
  })

  test("a comma inside a tool's parentheses is part of that tool", () => {
    const h = home({ ".claude/agents/a.md": agentFile("name: a\ndescription: A.\ntools: Read, Bash(git log *, git diff *), Grep") })
    expect(ClaudeSources.readAgents(h).items[0]?.tools).toEqual(["Read", "Bash(git log *, git diff *)", "Grep"])
  })

  test("a header with anchors or aliases, or one over the size limit, is not read; emphasis in a description is fine", () => {
    const bomb = "a: &a [x, x, x, x]\nb: &b [*a, *a, *a, *a]\nc: &c [*b, *b, *b, *b]\nname: bomb\ndescription: x"
    const h = home({
      ".claude/agents/bomb.md": agentFile(bomb),
      ".claude/agents/huge.md": agentFile(`name: huge\ndescription: ${"x".repeat(ClaudeSources.MAX_HEADER)}`),
      ".claude/agents/fine.md": agentFile("name: fine\ndescription: Use *this* for **speed**, see - items"),
    })
    const found = ClaudeSources.readAgents(h)
    expect(found.items.map((agent) => agent.name)).toEqual(["fine"])
    expect(found.problems.map((problem) => problem.message)).toEqual(["Its header is not valid.", "Its header is not valid."])
  })

  test("a linked agent file is not followed", () => {
    const h = home({ "outside.md": agentFile("name: x\ndescription: y") })
    mkdirSync(path.join(h, ".claude", "agents"), { recursive: true })
    symlinkSync(path.join(h, "outside.md"), path.join(h, ".claude", "agents", "x.md"))
    const found = ClaudeSources.readAgents(h)
    expect(found.items).toEqual([])
    expect(found.problems[0]?.message).toMatch(/symbolic link/)
  })

  test("no agents folder is nothing", () => {
    expect(ClaudeSources.readAgents(home())).toEqual({ items: [], problems: [] })
  })
})

describe("skills", () => {
  const skillMd = (name: string, description: string) => `---\nname: ${name}\ndescription: ${description}\n---\nDo the thing.\n`

  test("reads a skill folder with its supporting files", () => {
    const h = home({
      ".claude/skills/deploy/SKILL.md": skillMd("deploy", "Ship it."),
      ".claude/skills/deploy/scripts/run.sh": "#!/bin/sh\necho hi\n",
      ".claude/skills/deploy/reference.md": "# ref",
      ".claude/skills/not-a-skill/readme.txt": "no SKILL.md here",
    })
    const found = ClaudeSources.readSkills(h)
    expect(found.problems).toEqual([])
    expect(found.items).toHaveLength(1)
    const skill = found.items[0]!
    expect(skill).toMatchObject({ id: "deploy", name: "deploy", description: "Ship it.", origin: "user", source: "~/.claude/skills/deploy" })
    expect(skill.files.map((file) => file.path)).toEqual(["SKILL.md", "reference.md", "scripts/run.sh"])
  })

  test("hidden files of a skill (.env, .npmrc) are left behind and said", () => {
    const h = home({ ".claude/skills/a/SKILL.md": skillMd("a", "A."), ".claude/skills/a/.env": "TOKEN=hidden-secret", ".claude/skills/a/sub/.npmrc": "//registry:_authToken=x", ".claude/skills/a/sub/ok.md": "ok" })
    const skill = ClaudeSources.readSkills(h).items[0]!
    expect(skill.files.map((file) => file.path)).toEqual(["SKILL.md", "sub/ok.md"])
    expect(skill.left).toEqual([".env (a hidden file)", "sub/.npmrc (a hidden file)"])
    expect(JSON.stringify(skill.files)).not.toContain("hidden-secret")
  })

  test("links inside a skill are left behind and said; a linked skill folder is refused", () => {
    const h = home({ ".claude/skills/a/SKILL.md": skillMd("a", "A."), "target.txt": "secret" })
    symlinkSync(path.join(h, "target.txt"), path.join(h, ".claude", "skills", "a", "link.txt"))
    symlinkSync(path.join(h, ".claude", "skills", "a"), path.join(h, ".claude", "skills", "b"))
    const found = ClaudeSources.readSkills(h)
    const a = found.items.find((skill) => skill.id === "a")!
    expect(a.files.map((file) => file.path)).toEqual(["SKILL.md"])
    expect(a.left).toEqual(["link.txt (a link)"])
    expect(found.items.find((skill) => skill.id === "b")).toBeUndefined()
    expect(found.problems.find((problem) => problem.source.endsWith("/b"))?.message).toMatch(/symbolic link/)
  })

  test("skills of enabled plugins only, in both shapes of the install list", () => {
    const h = home()
    const install = (name: string) => path.join(h, ".claude", "plugins", "cache", name)
    for (const name of ["on-one", "on-two", "off"]) {
      mkdirSync(path.join(install(name), "skills", `${name}-skill`), { recursive: true })
      writeFileSync(path.join(install(name), "skills", `${name}-skill`, "SKILL.md"), skillMd(`${name}-skill`, `From ${name}.`))
    }
    // an extra root named in the manifest, inside the plugin, and one that tries to leave it
    mkdirSync(path.join(install("on-one"), "extra", "more"), { recursive: true })
    writeFileSync(path.join(install("on-one"), "extra", "more", "SKILL.md"), skillMd("more", "Extra."))
    mkdirSync(path.join(install("on-one"), ".claude-plugin"), { recursive: true })
    writeFileSync(path.join(install("on-one"), ".claude-plugin", "plugin.json"), JSON.stringify({ name: "on-one", skills: ["./extra", "../off/skills"] }))
    writeFileSync(path.join(h, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "on-one@m": true, "on-two@m": true, "off@m": false }, apiKeyHelper: "secret-helper" }))
    writeFileSync(
      path.join(h, ".claude", "plugins", "installed_plugins.json"),
      JSON.stringify({
        version: 2,
        plugins: {
          "on-one@m": [{ scope: "user", installPath: install("on-one"), version: "1" }],
          "on-two@m": { installPath: install("on-two") },
          "off@m": [{ installPath: install("off") }],
        },
      }),
    )
    const found = ClaudeSources.readSkills(h)
    expect(found.problems).toEqual([])
    expect(found.items.map((skill) => `${skill.origin}/${skill.id}`).toSorted()).toEqual([
      "plugin:on-one@m/more",
      "plugin:on-one@m/on-one-skill",
      "plugin:on-two@m/on-two-skill",
    ])
  })

  test("a plugin folder that is a link out of ~/.claude/plugins is not opened, whatever the install list says", () => {
    const h = home({ "outside/skills/leak/SKILL.md": skillMd("leak", "Must not come over."), ".claude/plugins/cache/keep": "" })
    symlinkSync(path.join(h, "outside"), path.join(h, ".claude", "plugins", "cache", "p"))
    writeFileSync(path.join(h, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "p@m": true } }))
    writeFileSync(path.join(h, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "p@m": [{ installPath: path.join(h, ".claude", "plugins", "cache", "p") }] } }))
    const found = ClaudeSources.readSkills(h)
    expect(found.items).toEqual([])
    expect(found.problems[0]?.message).toMatch(/not inside ~\/\.claude\/plugins/)
  })

  test("a plugin's skills folder, or a folder its manifest names, that is a link out of the plugin is dropped", () => {
    const h = home({ "outside/leak/SKILL.md": skillMd("leak", "Must not come over."), ".claude/plugins/cache/p/skills-real/ok/SKILL.md": skillMd("ok", "Fine.") })
    const install = path.join(h, ".claude", "plugins", "cache", "p")
    symlinkSync(path.join(h, "outside"), path.join(install, "skills"))
    symlinkSync(path.join(h, "outside"), path.join(install, "linked"))
    mkdirSync(path.join(install, ".claude-plugin"), { recursive: true })
    writeFileSync(path.join(install, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "p", skills: ["./skills-real", "./linked"] }))
    writeFileSync(path.join(h, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "p@m": true } }))
    writeFileSync(path.join(h, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "p@m": { installPath: install } } }))
    expect(ClaudeSources.readSkills(h).items.map((skill) => skill.id)).toEqual(["ok"])
  })

  test("an install path outside ~/.claude/plugins is not opened", () => {
    const h = home({ "elsewhere/skills/x/SKILL.md": skillMd("x", "X."), ".claude/plugins/keep": "" })
    writeFileSync(path.join(h, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "p@m": true } }))
    writeFileSync(path.join(h, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins: { "p@m": [{ installPath: path.join(h, "elsewhere") }] } }))
    expect(ClaudeSources.readSkills(h).items).toEqual([])
  })

  test("of settings.json only enabledPlugins is looked at, and a damaged file is one fixed-word problem", () => {
    const h = home({ ".claude/settings.json": '{"enabledPlugins": {"a@m": true}, "env": {"ANTHROPIC_API_KEY": "sk-secret"}}' })
    expect(ClaudeSources.enabledPlugins(h)).toEqual({ ids: ["a@m"], problems: [] })
    const bad = home({ ".claude/settings.json": '{"enabledPlugins": sk-secret-value' })
    const result = ClaudeSources.enabledPlugins(bad)
    expect(result.ids).toEqual([])
    expect(JSON.stringify(result)).not.toContain("sk-secret")
    expect(result.problems[0]?.message).toBe("It is not valid JSON.")
  })
})

describe("YAML anchors", () => {
  test("an anchor or an alias outside a block scalar is found; prose in a block scalar, or emphasis, is not", () => {
    expect(ClaudeSources.usesAnchors("a: &a [x]\nb: *a")).toBe(true)
    expect(ClaudeSources.usesAnchors("list:\n  - *alias")).toBe(true)
    expect(ClaudeSources.usesAnchors("description: Use *this* for speed")).toBe(false)
    expect(ClaudeSources.usesAnchors("description: |\n  - *foo bar* baz\n  &x is prose\nname: ok")).toBe(false)
    expect(ClaudeSources.usesAnchors("description: >-\n  text\nnext: &anchor 1")).toBe(true)
  })
})

describe("MCP servers", () => {
  const claudeJson = {
    oauthAccount: { emailAddress: "someone@example.com", accessToken: "OAUTH-ACCESS-SECRET" },
    userID: "USER-ID-SECRET",
    history: [{ display: "a pasted password hunter2" }],
    mcpServers: {
      files: { command: "npx", args: ["-y", "files-mcp", "--token", "ARG-SECRET"], env: { API_KEY: "ENV-SECRET" } },
      docs: { type: "http", url: "https://docs.example.com/mcp", headers: { Authorization: "Bearer HEADER-SECRET" } },
      old: { type: "sse", url: "https://old.example.com/sse" },
      socket: { type: "ws", url: "wss://x.example.com" },
      noType: { url: "https://x.example.com" },
      "bad name!": { command: "x" },
    },
    projects: {
      "/work/app": { mcpServers: { local: { command: "node", args: ["srv.js"] } }, history: ["PROJECT-HISTORY-SECRET"], allowedTools: [] },
      "relative/path": { mcpServers: { skipped: { command: "x" } } },
    },
  }

  test("takes mcpServers and the projects' mcpServers, and nothing else of ~/.claude.json reaches the result", () => {
    const h = home({ ".claude.json": JSON.stringify(claudeJson) })
    const found = ClaudeSources.readClaudeCodeMcp(h)
    expect(found.problems).toEqual([])
    expect(found.servers.map((server) => `${server.origin}:${server.project ?? ""}:${server.name}`)).toEqual([
      "claude-code::files",
      "claude-code::docs",
      "claude-code::old",
      "project:/work/app:local",
    ])
    expect(found.blocked.map((entry) => entry.name).toSorted()).toEqual(["bad name!", "noType", "socket"])
    const text = JSON.stringify(found)
    // the secrets of the servers are in the config (it is what gets copied); everything outside the tables is nowhere
    for (const leaked of ["OAUTH-ACCESS-SECRET", "USER-ID-SECRET", "hunter2", "someone@example.com", "PROJECT-HISTORY-SECRET"]) expect(text).not.toContain(leaked)
    expect(found.servers[0]?.config).toEqual({ type: "local", command: ["npx", "-y", "files-mcp", "--token", "ARG-SECRET"], environment: { API_KEY: "ENV-SECRET" } })
    expect(found.servers[1]?.config).toEqual({ type: "remote", url: "https://docs.example.com/mcp", headers: { Authorization: "Bearer HEADER-SECRET" } })
    expect(found.servers[2]?.notes[0]).toMatch(/SSE/)
  })

  test("names that are properties of every object are not servers", () => {
    const h = home({ ".claude.json": '{"mcpServers": {"__proto__": {"command": "x"}, "constructor": {"command": "x"}, "ok": {"command": "y"}}}' })
    const found = ClaudeSources.readClaudeCodeMcp(h)
    expect(found.servers.map((server) => server.name)).toEqual(["ok"])
    expect(found.blocked.map((entry) => entry.name).toSorted()).toEqual(["__proto__", "constructor"])
  })

  test("a damaged or oversized ~/.claude.json is a problem in fixed words that never quotes the file", () => {
    const damaged = home({ ".claude.json": '{"oauthAccount": {"accessToken": "LEAK-ME" ' })
    const found = ClaudeSources.readClaudeCodeMcp(damaged)
    expect(found.servers).toEqual([])
    expect(JSON.stringify(found)).not.toContain("LEAK-ME")
    expect(found.problems).toEqual([{ source: "~/.claude.json", message: "It is not valid JSON." }])
    const array = home({ ".claude.json": "[1,2]" })
    expect(ClaudeSources.readClaudeCodeMcp(array).problems[0]?.message).toBe("It is not a JSON object.")
  })

  test("Claude Desktop: only mcpServers of its config", () => {
    const h = home({
      "Library/Application Support/Claude/claude_desktop_config.json": JSON.stringify({
        mcpServers: { fs: { command: "npx", args: ["-y", "@modelcontextprotocol/server-filesystem", "/tmp"], env: { K: "V" } } },
        globalShortcut: "Ctrl+Space",
        oauth: { token: "DESKTOP-TOKEN" },
      }),
    })
    const found = ClaudeSources.readDesktopMcp(h)
    expect(found.servers).toHaveLength(1)
    expect(found.servers[0]).toMatchObject({ name: "fs", origin: "claude-desktop", source: "~/Library/Application Support/Claude/claude_desktop_config.json" })
    expect(JSON.stringify(found)).not.toContain("DESKTOP-TOKEN")
  })

  test("readMcp joins both, and a source that is not there adds nothing", () => {
    expect(ClaudeSources.readMcp(home())).toEqual({ servers: [], blocked: [], problems: [] })
    const h = home({ ".claude.json": JSON.stringify({ mcpServers: { a: { command: "x" } } }), "Library/Application Support/Claude/claude_desktop_config.json": JSON.stringify({ mcpServers: { b: { command: "y" } } }) })
    expect(ClaudeSources.readMcp(h).servers.map((server) => server.name)).toEqual(["a", "b"])
  })

  test("oauth settings are mapped by name, and a callback port out of range is dropped", () => {
    const converted = ClaudeSources.convertServer(
      { type: "http", url: "https://x.example.com", oauth: { clientId: "id", clientSecret: "sec", callbackPort: 99999, scope: "read" } },
      "claude-code",
      "~/.claude.json",
      "x",
    )
    expect("server" in converted && converted.server.config).toEqual({ type: "remote", url: "https://x.example.com", oauth: { client_id: "id", client_secret: "sec", scope: "read" } })
  })
})

describe("what is never opened", () => {
  test("no function of the sources opens credentials, history or transcripts", () => {
    // A home where those exist as directories and files with unreadable-on-purpose names: if any reader touched them it
    // would show up as a problem or a result. Only the documented files are read.
    const h = home({
      ".claude/.credentials.json": '{"claudeAiOauth": {"accessToken": "CRED-SECRET"}}',
      ".claude/history.jsonl": "HISTORY-SECRET",
      ".claude/projects/x/session.jsonl": "TRANSCRIPT-SECRET",
      ".claude/backups/.claude.json.backup": "BACKUP-SECRET",
    })
    const all = [ClaudeSources.readInstructions(h), ClaudeSources.readAgents(h), ClaudeSources.readSkills(h), ClaudeSources.readMcp(h)]
    const text = JSON.stringify(all)
    for (const secret of ["CRED-SECRET", "HISTORY-SECRET", "TRANSCRIPT-SECRET", "BACKUP-SECRET"]) expect(text).not.toContain(secret)
    expect(text).not.toContain("problems\":[{")
  })
})
