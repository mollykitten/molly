import { describe, expect, test } from "bun:test"
import type { MollyExtensions } from "@opencode/schema/molly-extensions"
import { canApprove, formReady, heldRows, integrityOf, mcpLines, partLabel, pluginGroups, pluginLines, serverInput, skillGroups, splitArgs, type PluginLine, type ServerPlugin } from "./extensions-view"

const row = (fields: Partial<MollyExtensions.McpRow> & { name: string }): MollyExtensions.McpRow => ({
  state: "connected",
  transport: "stdio",
  target: "node server.js",
  headerNames: [],
  envNames: [],
  scope: "global",
  tools: [],
  toolTotal: fields.tools?.length ?? 0,
  switchedOff: false,
  editable: false,
  ...fields,
})

describe("mcpLines", () => {
  test("a connected server is on, can restart and has no sign-in", () => {
    const [line] = mcpLines([row({ name: "fs", tools: [{ name: "read" }, { name: "write" }] })])

    expect(line).toMatchObject({ enabled: true, canRestart: true, canSignIn: false, toolCount: 2 })
  })

  test("a server still connecting can be restarted too", () => {
    expect(mcpLines([row({ name: "a", state: "pending" })])[0]).toMatchObject({ canRestart: true, enabled: true })
  })

  test("the tool count is how many the server lists, not how many the page was sent", () => {
    expect(mcpLines([row({ name: "a", tools: [{ name: "x" }], toolTotal: 640 })])[0]?.toolCount).toBe(640)
  })

  test("a server that needs a sign-in offers it, and cannot restart", () => {
    expect(mcpLines([row({ name: "a", state: "needs_auth", error: "sign in" })])[0]).toMatchObject({
      canSignIn: true,
      canRestart: false,
      enabled: true,
    })
  })

  test("a disabled server and one waiting for approval are off", () => {
    const lines = mcpLines([row({ name: "a", state: "disabled" }), row({ name: "b", state: "waiting", scope: "project" })])

    expect(lines.map((line) => line.enabled)).toEqual([false, false])
    expect(lines.map((line) => line.canRestart)).toEqual([false, false])
  })

  test("a failed server can restart, and keeps its error", () => {
    expect(mcpLines([row({ name: "a", state: "failed", error: "spawn ENOENT" })])[0]).toMatchObject({
      canRestart: true,
      error: "spawn ENOENT",
    })
  })
})

describe("pluginLines", () => {
  const plugin = (id: string | undefined, source: ServerPlugin["source"], state: ServerPlugin["state"] = { status: "active" }): ServerPlugin => ({
    id,
    source,
    state,
  })

  test("lists the plugins the server runs, then the ones switched off that it no longer lists", () => {
    const lines = pluginLines(
      [plugin("opencode.sandbox", { type: "builtin" }), plugin("acme", { type: "package", target: "@acme/molly" })],
      ["gone"],
      ["opencode.sandbox"],
    )

    expect(lines.map((line) => [line.id, line.state, line.locked, line.target])).toEqual([
      ["acme", "active", false, "@acme/molly"],
      ["gone", "off", false, undefined],
      ["opencode.sandbox", "active", true, undefined],
    ])
  })

  test("a failed plugin keeps its error, and one with no id cannot be named", () => {
    const lines = pluginLines(
      [plugin("bad", { type: "local", path: "/p/bad.ts" }, { status: "failed", error: "boom" }), plugin(undefined, { type: "sdk" })],
      [],
      [],
    )

    expect(lines).toEqual([{ id: "bad", source: "local", target: "/p/bad.ts", state: "failed", error: "boom", locked: false }])
  })

  test("a plugin switched off but still running (until the restart) is shown as off", () => {
    expect(pluginLines([plugin("acme", { type: "package", target: "acme" })], ["acme"], [])[0]?.state).toBe("off")
  })
})

describe("skillGroups", () => {
  const skill = (id: string, scope: MollyExtensions.SkillScope, description?: string): MollyExtensions.SkillRow => {
    const row: MollyExtensions.SkillRow = { id, name: id, scope, path: `~/${id}/SKILL.md`, enabled: true, wins: true }

    return description === undefined ? row : { ...row, description }
  }

  test("project skills come first, then global, built in and remote; empty groups are left out", () => {
    const groups = skillGroups([skill("a", "global"), skill("b", "project"), skill("c", "builtin")])

    expect(groups.map((group) => group.scope)).toEqual(["project", "global", "builtin"])
  })

  test("a query matches the id, the name and the description, ignoring case", () => {
    const rows = [skill("deploy", "global", "Ship it to staging"), skill("review", "global", "Read a diff")]

    expect(skillGroups(rows, "STAGING")[0]?.skills.map((item) => item.id)).toEqual(["deploy"])
    expect(skillGroups(rows, "zzz")).toEqual([])
  })
})

describe("the add form", () => {
  test("a command line becomes a command, its arguments and the environment; empty names are dropped", () => {
    expect(
      serverInput({
        type: "stdio",
        name: "fs",
        command: " npx ",
        args: `-y "my pkg" --flag=x`,
        env: [
          { key: "TOKEN", value: "s3cret" },
          { key: " ", value: "ignored" },
        ],
      }),
    ).toEqual({ type: "stdio", command: "npx", args: ["-y", "my pkg", "--flag=x"], env: { TOKEN: "s3cret" } })
  })

  test("a URL server sends its headers", () => {
    expect(
      serverInput({ type: "http", name: "x", url: " https://a.test/mcp ", headers: [{ key: "Authorization", value: "Bearer t" }] }),
    ).toEqual({ type: "http", url: "https://a.test/mcp", headers: { Authorization: "Bearer t" } })
  })

  test("splitArgs keeps quoted words together", () => {
    expect(splitArgs(`a "b c" 'd e' f`)).toEqual(["a", "b c", "d e", "f"])
    expect(splitArgs("")).toEqual([])
  })

  test("Save needs a name and a command or an address", () => {
    expect(formReady({ type: "stdio", name: "", command: "x", args: "", env: [] })).toBe(false)
    expect(formReady({ type: "stdio", name: "a", command: " ", args: "", env: [] })).toBe(false)
    expect(formReady({ type: "stdio", name: "a", command: "x", args: "", env: [] })).toBe(true)
    expect(formReady({ type: "http", name: "a", url: "", headers: [] })).toBe(false)
    expect(formReady({ type: "http", name: "a", url: "https://a.test", headers: [] })).toBe(true)
  })
})

describe("pluginGroups", () => {
  const line = (id: string, source: PluginLine["source"], state: PluginLine["state"] = "active"): PluginLine => ({
    id,
    source,
    target: undefined,
    state,
    error: undefined,
    locked: false,
  })

  test("built-in plugins that run fine wait behind the link; anything else, or anything that needs a look, is shown", () => {
    const groups = pluginGroups([
      line("a", "builtin"),
      line("b", "package"),
      line("c", "builtin", "failed"),
      line("d", "builtin", "off"),
      line("e", "local"),
    ])

    expect(groups.shown.map((item) => item.id)).toEqual(["b", "c", "d", "e"])
    expect(groups.builtin.map((item) => item.id)).toEqual(["a"])
  })
})

const integrity = (fields: Partial<MollyExtensions.IntegrityRow> & Pick<MollyExtensions.IntegrityRow, "kind" | "id">): MollyExtensions.IntegrityRow => ({
  state: "approved",
  digest: "0123456789ab",
  ...fields,
})

describe("heldRows", () => {
  test("lists what is changed or not approved, servers first, then skills, then agents, each by name", () => {
    const held = heldRows([
      integrity({ kind: "agent", id: "b", state: "new" }),
      integrity({ kind: "skill", id: "z", state: "changed" }),
      integrity({ kind: "mcp", id: "ok" }),
      integrity({ kind: "mcp", id: "s", state: "changed" }),
      integrity({ kind: "skill", id: "a", state: "new" }),
    ])

    expect(held.map((entry) => `${entry.kind}:${entry.id}`)).toEqual(["mcp:s", "skill:a", "skill:z", "agent:b"])
  })

  test("is empty when everything is approved", () => {
    expect(heldRows([integrity({ kind: "skill", id: "a" })])).toEqual([])
  })
})

describe("integrityOf", () => {
  test("finds a row by kind and id: a skill and a server may share a name", () => {
    const rows = [integrity({ kind: "skill", id: "x", digest: "aaaaaaaaaaaa" }), integrity({ kind: "mcp", id: "x", digest: "bbbbbbbbbbbb" })]

    expect(integrityOf(rows, "mcp", "x")?.digest).toBe("bbbbbbbbbbbb")
    expect(integrityOf(rows, "agent", "x")).toBeUndefined()
  })
})

describe("partLabel", () => {
  test("a file of a skill or an agent is its path, even when it is named like a server's part", () => {
    expect(partLabel("skill", "command")).toEqual({ file: "command" })
    expect(partLabel("agent", "scout.md")).toEqual({ file: "scout.md" })
  })

  test("a server's parts are named by a word, a variable or a header by its name", () => {
    expect(partLabel("mcp", "command")).toEqual({ key: "command" })
    expect(partLabel("mcp", "env:NODE_OPTIONS")).toEqual({ key: "env", name: "NODE_OPTIONS" })
    expect(partLabel("mcp", "header:Authorization")).toEqual({ key: "header", name: "Authorization" })
  })
})

describe("canApprove", () => {
  test("a link out of a skill, clashing names and a missing key leave nothing to approve; the rest can be approved", () => {
    expect([canApprove("link"), canApprove("path"), canApprove("keyUnavailable")]).toEqual([false, false, false])
    expect([canApprove("registry"), canApprove("keyChanged"), canApprove(undefined)]).toEqual([true, true, true])
  })

  test("a skill kept as a file is found by its skill id", () => {
    const rows: MollyExtensions.IntegrityRow[] = [{ kind: "skill", id: "notes.md", state: "approved", digest: "aaaaaaaaaaaa" }]
    expect(integrityOf(rows, "skill", "notes")?.id).toBe("notes.md")
    expect(integrityOf(rows, "agent", "notes")).toBeUndefined()
  })
})
