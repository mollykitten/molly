import { describe, expect, test } from "bun:test"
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
  const defined = (command: string) => new Map([["s", { config: local(command), file: "/work/app/opencode.json" }]])

  test("is the same for the same definitions, whatever order the keys were written in", () => {
    expect(ExtensionsStore.approvalHash(defined("a"))).toBe(ExtensionsStore.approvalHash(defined("a")))
    expect(ExtensionsStore.canonical({ b: 1, a: [2, { d: 1, c: 2 }] })).toBe(
      ExtensionsStore.canonical({ a: [2, { c: 2, d: 1 }], b: 1 }),
    )
  })

  test("changes with the command, the name or an added server", () => {
    const base = ExtensionsStore.approvalHash(defined("a"))
    expect(ExtensionsStore.approvalHash(defined("b"))).not.toBe(base)
    expect(ExtensionsStore.approvalHash(new Map([["t", { config: local("a"), file: undefined }]]))).not.toBe(base)
    expect(
      ExtensionsStore.approvalHash(new Map([...defined("a"), ["u", { config: local("a"), file: undefined }]])),
    ).not.toBe(base)
  })

  test("does not depend on which file defined a server", () => {
    expect(ExtensionsStore.approvalHash(new Map([["s", { config: local("a"), file: "/elsewhere" }]]))).toBe(
      ExtensionsStore.approvalHash(defined("a")),
    )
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
