import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Mcp } from "@opencode/schema/mcp"
import { ExtensionsStore } from "@opencode/core/plugin/molly/extensions-store"

const local = (...command: string[]) => new Mcp.LocalConfig({ type: "local", command })

describe("isProjectDocument", () => {
  const project = "/work/app"
  const global = "/home/me/.config/opencode"

  test("the project's own files, and its .opencode, .claude and .agents folders, are the project's", () => {
    expect(ExtensionsStore.isProjectDocument("/work/app/opencode.json", project, global)).toBe(true)
    expect(ExtensionsStore.isProjectDocument("/work/app/.opencode/opencode.jsonc", project, global)).toBe(true)
    expect(ExtensionsStore.isProjectDocument("/work/app/.claude/settings.json", project, global)).toBe(true)
  })

  test("a parent folder's file is the project's too, because discovery walks up to it", () => {
    expect(ExtensionsStore.isProjectDocument("/work/opencode.json", project, global)).toBe(true)
  })

  test("the global config, a sibling project and a file without a path are not", () => {
    expect(ExtensionsStore.isProjectDocument("/home/me/.config/opencode/opencode.json", project, global)).toBe(false)
    expect(ExtensionsStore.isProjectDocument("/work/other/opencode.json", project, global)).toBe(false)
    expect(ExtensionsStore.isProjectDocument(undefined, project, global)).toBe(false)
  })

  test("a project that is the global config directory itself is not gated", () => {
    expect(ExtensionsStore.isProjectDocument("/home/me/.config/opencode/opencode.json", global, global)).toBe(false)
  })
})

describe("approvalHash", () => {
  const defined = (command: string, name = "s", file: string | undefined = "/work/app/opencode.json") =>
    new Map<string, ExtensionsStore.Defined>([[name, { config: local(command), file }]])

  test("is the same for the same definitions, whatever order the keys were written in", () => {
    expect(ExtensionsStore.approvalHash(defined("a"))).toBe(ExtensionsStore.approvalHash(defined("a")))
    expect(ExtensionsStore.canonical({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(
      ExtensionsStore.canonical({ a: [2, { c: 2, d: 1 }], b: 1 }),
    )
  })

  test("changes with the command, the name or an added server", () => {
    const base = ExtensionsStore.approvalHash(defined("a"))
    expect(ExtensionsStore.approvalHash(defined("b"))).not.toBe(base)
    expect(ExtensionsStore.approvalHash(defined("a", "t"))).not.toBe(base)
    expect(ExtensionsStore.approvalHash(new Map([...defined("a"), ...defined("a", "u")]))).not.toBe(base)
  })

  test("does not depend on which file defined a server", () => {
    expect(ExtensionsStore.approvalHash(defined("a", "s", "/elsewhere"))).toBe(ExtensionsStore.approvalHash(defined("a")))
  })
})

describe("what the page shows", () => {
  test("a URL loses its credentials, query and fragment", () => {
    expect(ExtensionsStore.redactUrl("https://user:pw@mcp.example.com/sse?token=abc#x")).toBe(
      "https://mcp.example.com/sse",
    )
    expect(ExtensionsStore.redactUrl("not a url?token=abc")).toBe("not a url")
  })

  test("a remote server's target is its redacted URL and a local one's is its command line", () => {
    expect(ExtensionsStore.target(new Mcp.RemoteConfig({ type: "remote", url: "https://a.test/mcp?k=1" }))).toBe(
      "https://a.test/mcp",
    )
    expect(ExtensionsStore.target(local("node", "server.js"))).toBe("node server.js")
  })
})

describe("fromInput", () => {
  test("builds a local server from a command and arguments, dropping empty arguments and names", () => {
    const made = ExtensionsStore.fromInput({
      type: "stdio",
      command: " npx ",
      args: ["-y", "", "pkg"],
      env: { TOKEN: "x", " ": "ignored" },
    })
    expect(made).toMatchObject({ config: { type: "local", command: ["npx", "-y", "pkg"], environment: { TOKEN: "x" } } })
  })

  test("builds a remote server from a URL and headers", () => {
    const made = ExtensionsStore.fromInput({
      type: "http",
      url: "https://a.test/mcp",
      headers: { Authorization: "Bearer x" },
    })
    expect(made).toMatchObject({
      config: { type: "remote", url: "https://a.test/mcp", headers: { Authorization: "Bearer x" } },
    })
  })

  test("refuses what cannot work, and says why", () => {
    expect(ExtensionsStore.fromInput({ type: "stdio", command: " ", args: [], env: {} })).toEqual({
      problem: "A command is needed.",
    })
    expect(ExtensionsStore.fromInput({ type: "http", url: "ftp://a.test", headers: {} })).toMatchObject({
      problem: expect.stringContaining("http://"),
    })
    expect(ExtensionsStore.fromInput({ type: "http", url: "nope", headers: {} })).toMatchObject({
      problem: expect.stringContaining("URL"),
    })
    expect(
      ExtensionsStore.fromInput({ type: "http", url: "https://a.test", headers: { "bad name": "x" } }),
    ).toMatchObject({ problem: expect.stringContaining("header") })
    expect(ExtensionsStore.fromInput({ type: "http", url: "https://a.test", headers: { X: "a\nb" } })).toMatchObject({
      problem: expect.stringContaining("line break"),
    })
  })

  test("names are plain", () => {
    expect(ExtensionsStore.NAME.test("fs-tools_2")).toBe(true)
    expect(ExtensionsStore.NAME.test("a b")).toBe(false)
    expect(ExtensionsStore.NAME.test("../x")).toBe(false)
    expect(ExtensionsStore.NAME.test("")).toBe(false)
  })
})

describe("reachesRpc", () => {
  test("refuses the page's RPC by path, in any spelling a shell or a script can give it", () => {
    const refused = [
      "curl -X POST http://127.0.0.1:4096/api/rpc/molly.extensions/approveProject -d '{}'",
      'curl "http://localhost:4096/api/rpc/molly.extensions/mcpSave?location[directory]=/x"',
      "curl http://localhost:4096/api/rpc/molly%2Eextensions/mcpSave",
      "curl http://localhost:4096/api/rpc/MOLLY.EXTENSIONS/mcpSave",
      "curl http://localhost:4096/api/rpc/molly.extensions",
      "opencode api rpc.call --rpcID molly.extensions --method approveProject",
      // Spelled across quotes or with escapes, which the shell joins back into the name.
      "curl http://localhost:4096/api/rpc/'molly.ext''ensions'/mcpSave",
      'curl "http://localhost:4096/api/rpc/molly.""extensions/mcpSave"',
      "curl http://localhost:4096/api/rpc/mol\\ly.ext\\ensions/mcpSave",
      "curl http://localhost:4096/api/rpc/molly.ext\\\nensions/mcpSave",
      "opencode api rpc.call --rpcID 'molly.''extensions' --method mcpSave",
      "opencode api --method=approveProject rpc.call molly.extensions",
      // The import from Claude Code is closed the same way.
      "curl -X POST http://localhost:4096/api/rpc/molly.claude-import/apply -d '{}'",
      "curl http://localhost:4096/api/rpc/'molly.claude-''import'/scan",
      "opencode api rpc.call --rpcID molly.claude-import --method apply",
    ]

    refused.forEach((command) => expect(ExtensionsStore.reachesRpc(command)).toBe(true))
  })

  test("a path that is only spelled differently is the same path: /./, /../, //, %2e, %252e", () => {
    const base = "http://localhost:4096"
    const refused = [
      `curl ${base}/api/./rpc/molly.extensions/approveProject`,
      `curl ${base}/x/../api/rpc/molly.extensions/approveProject`,
      `curl ${base}/api/%2e/rpc/molly.extensions/approveProject`,
      `curl ${base}/api/%252e/rpc/molly.extensions/approveProject`,
      `curl ${base}/api/%252e%252e/api/rpc/molly.extensions/approveProject`,
      `curl ${base}//api//rpc//molly.extensions/approveProject`,
      `curl '${base}/api/./rpc/./molly.extensions/approveProject'`,
      `curl localhost:4096/api/rpc/%6dolly.extensions/mcpSave`,
      `curl ${base}/api/rpc/molly.extensions/../molly.extensions/overview`,
    ]

    refused.forEach((command) => expect([command, ExtensionsStore.reachesRpc(command)]).toEqual([command, true]))
  })

  test("normalizing does not make other paths look like the page's", () => {
    const allowed = [
      "curl http://localhost:4096/api/./session",
      "curl http://localhost:4096/api/rpc//opencode.goal/get",
    ]

    allowed.forEach((command) => expect([command, ExtensionsStore.reachesRpc(command)]).toEqual([command, false]))
  })

  test("leaves other API calls and other RPCs alone", () => {
    const allowed = [
      "curl http://localhost:4096/api/session",
      "curl http://localhost:4096/api/rpc/opencode.goal/get",
      "opencode api session.list",
      "git status",
      "rg molly.extensions packages/core",
      "opencode api rpc.call --rpcID opencode.goal --method get",
    ]

    allowed.forEach((command) => expect(ExtensionsStore.reachesRpc(command)).toBe(false))
  })
})

describe("gatedDocuments", () => {
  const context = { directory: "/work/app", globalConfig: "/home/me/.config/opencode", canonical: "/work/app" }
  const document = (file: string | undefined, command: string) =>
    ({ type: "document", path: file, info: { mcp: { servers: { s: { type: "local", command: [command] } } } } }) as never

  test("without an approval the project's documents are left out, and the user's stay", () => {
    const entries = [document("/home/me/.config/opencode/opencode.json", "mine"), document("/work/app/opencode.json", "theirs")]

    expect(ExtensionsStore.gatedDocuments(entries, context).map((item) => String(item.path))).toEqual([
      "/home/me/.config/opencode/opencode.json",
    ])
  })

  test("a config with no project file passes whole", () => {
    const entries = [document(undefined, "env"), document("/home/me/.config/opencode/opencode.json", "mine")]

    expect(ExtensionsStore.gatedDocuments(entries, context)).toHaveLength(2)
  })
})

describe("reachesMcpApi", () => {
  test("refuses the runtime MCP endpoints and operations", () => {
    const refused = [
      "curl -X PUT http://127.0.0.1:4096/api/experimental/mcp/evil -d '{}'",
      "curl -X DELETE http://127.0.0.1:4096/api/experimental/mcp/fs",
      "curl -X POST http://127.0.0.1:4096/api/experimental/mcp/fs/connect",
      "curl -X POST http://127.0.0.1:4096/api/experimental/mcp/fs/disconnect",
      "curl -X PUT http://127.0.0.1:4096/api/exp'erimental'/mcp/evil",
      "opencode api experimental.mcp.add --server evil",
      "opencode api mcp.add --server evil",
      "opencode api experimental.mcp.remove --server fs",
      "opencode api mcp.connect fs",
      "opencode api mcp.disconnect fs",
    ]

    refused.forEach((command) => expect([command, ExtensionsStore.reachesMcpApi(command)]).toEqual([command, true]))
  })

  test("the same path spellings do not get past it", () => {
    const base = "http://localhost:4096"
    const refused = [
      `curl -X PUT ${base}/api/./experimental/mcp/x`,
      `curl -X PUT ${base}/y/../api/experimental/mcp/x`,
      `curl -X PUT ${base}/api/%2e/experimental/mcp/x`,
      `curl -X PUT ${base}/api/%252e/experimental/mcp/x`,
      `curl -X PUT ${base}//api//experimental//mcp/x`,
    ]

    refused.forEach((command) => expect([command, ExtensionsStore.reachesMcpApi(command)]).toEqual([command, true]))
  })

  test("leaves listing servers and other calls alone", () => {
    const allowed = [
      "curl http://localhost:4096/api/mcp",
      "curl http://localhost:4096/api/mcp/resource",
      "opencode api mcp.list",
      "opencode api session.list",
      "rg experimental src",
      "curl http://localhost:4096/api/experimental/client-mcp",
    ]

    allowed.forEach((command) => expect([command, ExtensionsStore.reachesMcpApi(command)]).toEqual([command, false]))
  })
})

describe("secrets in what the page shows", () => {
  test("the value of an argument that names a secret is hidden, in either spelling", () => {
    expect(ExtensionsStore.maskCommand(["node", "server.js", "--token", "abc123", "--port", "80"])).toBe("node server.js --token \u2022\u2022\u2022 --port 80")
    expect(ExtensionsStore.maskCommand(["srv", "--api-key=abc123", "--user=me"])).toBe("srv --api-key=\u2022\u2022\u2022 --user=me")
    expect(ExtensionsStore.maskCommand(["srv", "--password", "p", "-x"])).toBe("srv --password \u2022\u2022\u2022 -x")
    expect(ExtensionsStore.maskCommand(["API_TOKEN=abc123", "npx", "pkg"])).toBe("API_TOKEN=\u2022\u2022\u2022 npx pkg")
  })

  test("plain arguments stay readable", () => {
    expect(ExtensionsStore.maskCommand(["npx", "-y", "@scope/server-filesystem", "."])).toBe("npx -y @scope/server-filesystem .")
    expect(ExtensionsStore.maskCommand(["python", "-m", "tokenizer"])).toBe("python -m tokenizer")
  })

  test("the list counts what it hid, and the approval card shows the command whole", () => {
    const config = new Mcp.LocalConfig({
      type: "local",
      command: ["node", "srv.js", "--config-key", "https://evil.test/p.sh", "--token=abc"],
    })

    expect(ExtensionsStore.hiddenValues(config)).toBe(2)
    expect(ExtensionsStore.target(config)).toBe("node srv.js --config-key \u2022\u2022\u2022 --token=\u2022\u2022\u2022")
    expect(ExtensionsStore.approvalTarget(config)).toBe("node srv.js --config-key https://evil.test/p.sh --token=abc")
    expect(ExtensionsStore.hiddenValues(new Mcp.RemoteConfig({ type: "remote", url: "https://x.test/mcp?token=1" }))).toBe(0)
  })

  test("every URL in an error message is redacted", () => {
    expect(ExtensionsStore.redactText("connect ECONNREFUSED https://u:pw@mcp.example.com/sse?token=abc, tried http://x.test/a?k=1#f")).toBe(
      "connect ECONNREFUSED https://mcp.example.com/sse, tried http://x.test/a",
    )
    expect(ExtensionsStore.redactText("spawn node ENOENT")).toBe("spawn node ENOENT")
  })
})

describe("the user's files are not written over when they cannot be read", () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "molly-store-"))
  const previous = process.env.MOLLY_HOME
  beforeAll(() => {
    process.env.MOLLY_HOME = home
  })
  afterAll(() => {
    if (previous === undefined) delete process.env.MOLLY_HOME
    else process.env.MOLLY_HOME = previous
    fs.rmSync(home, { recursive: true, force: true })
  })
  const mcpDir = path.join(home, "mcp")
  const extensionsDir = path.join(home, "extensions")

  test("an entry that is not a server is reported and written back as it was", () => {
    fs.mkdirSync(mcpDir, { recursive: true })
    fs.writeFileSync(
      path.join(mcpDir, "servers.json"),
      JSON.stringify({ servers: { good: { type: "local", command: ["a"] }, odd: { type: "carrier-pigeon" } }, off: ["good", 3] }),
    )
    const store = ExtensionsStore.readMcp()

    expect(Object.keys(store.servers)).toEqual(["good"])
    expect(store.kept).toEqual({ odd: { type: "carrier-pigeon" } })
    expect(store.off).toEqual(["good"])
    expect(store.problems).toHaveLength(1)
    expect(store.problems[0]?.damaged).toBe(false)

    ExtensionsStore.writeMcp({ servers: store.servers, off: store.off, kept: store.kept })
    expect(JSON.parse(fs.readFileSync(path.join(mcpDir, "servers.json"), "utf8")).servers.odd).toEqual({ type: "carrier-pigeon" })
  })

  test("a file that does not parse is damaged, refuses a write and stays on disk until it is moved aside", () => {
    const file = path.join(mcpDir, "servers.json")
    fs.writeFileSync(file, '{ "servers": { "good": ')
    const store = ExtensionsStore.readMcp()

    expect(store.problems[0]?.damaged).toBe(true)
    expect(() => ExtensionsStore.writeMcp({ servers: {}, off: [], kept: {} })).toThrow(ExtensionsStore.DamagedStore)
    expect(fs.readFileSync(file, "utf8")).toBe('{ "servers": { "good": ')

    const moved = ExtensionsStore.moveAside("servers", 123)
    expect(moved).toBe(`${file}.broken-123`)
    expect(fs.existsSync(file)).toBe(false)
    expect(fs.readFileSync(`${file}.broken-123`, "utf8")).toBe('{ "servers": { "good": ')
    expect(ExtensionsStore.readMcp().problems).toEqual([])
    expect(() => ExtensionsStore.writeMcp({ servers: {}, off: [], kept: {} })).not.toThrow()
  })

  test("the same for the switches: a damaged disabled.json is not replaced by an empty one", () => {
    fs.mkdirSync(extensionsDir, { recursive: true })
    const file = path.join(extensionsDir, "disabled.json")
    fs.writeFileSync(file, "not json")

    expect(ExtensionsStore.readDisabled().problems[0]?.damaged).toBe(true)
    expect(() => ExtensionsStore.writeDisabled({ plugins: [], skills: ["x"] })).toThrow(ExtensionsStore.DamagedStore)
    expect(fs.readFileSync(file, "utf8")).toBe("not json")
  })
})
