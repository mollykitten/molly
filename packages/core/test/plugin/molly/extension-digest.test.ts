import { afterAll, beforeEach, describe, expect, test } from "bun:test"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Mcp } from "@opencode/schema/mcp"
import { ExtensionDigest } from "@opencode/core/plugin/molly/extension-digest"
import { ExtensionsStore } from "@opencode/core/plugin/molly/extensions-store"

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-digest-")))
const previous = process.env.MOLLY_HOME
const home = path.join(root, "home")
process.env.MOLLY_HOME = home
afterAll(() => {
  if (previous === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previous
  rmSync(root, { recursive: true, force: true })
})
beforeEach(() => {
  rmSync(home, { recursive: true, force: true })
  ExtensionDigest.forgetKey()
})

const skill = (id: string, files: Record<string, string>) => {
  for (const [name, text] of Object.entries(files)) {
    const file = path.join(home, "skills", id, name)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, text)
  }
}
const agent = (id: string, text: string) => {
  mkdirSync(path.join(home, "agents"), { recursive: true })
  writeFileSync(path.join(home, "agents", `${id}.md`), text)
}
const local = (command: string[], environment?: Record<string, string>) => new Mcp.LocalConfig({ type: "local", command, ...(environment ? { environment } : {}) })
const servers = (map: Record<string, Mcp.ServerConfig>) => ExtensionsStore.writeMcp({ kept: {}, servers: map, off: [] })

const bytes = (path: string, text: string) => ({ path, bytes: Buffer.from(text) })
/** The files of a folder, for a test that expects it to be pinnable. */
const files = (directory: string) => {
  const walked = ExtensionDigest.readTree(directory)
  if (!walked || "blocked" in walked) throw new Error(`not pinnable: ${JSON.stringify(walked)}`)
  return walked.files
}

describe("treeDigest", () => {
  test("is the same whatever order the files come in", () => {
    const a = ExtensionDigest.treeDigest([bytes("SKILL.md", "x"), bytes("b/two.txt", "2"), bytes("a.txt", "1")])
    const b = ExtensionDigest.treeDigest([bytes("a.txt", "1"), bytes("b/two.txt", "2"), bytes("SKILL.md", "x")])
    expect(a.digest).toBe(b.digest)
    expect(a.digest).toMatch(/^sha256:[0-9a-f]{64}$/)
  })

  test("changes with the content, a path, or a file added or removed", () => {
    const base = ExtensionDigest.treeDigest([bytes("SKILL.md", "x"), bytes("a.txt", "1")]).digest
    expect(ExtensionDigest.treeDigest([bytes("SKILL.md", "y"), bytes("a.txt", "1")]).digest).not.toBe(base)
    expect(ExtensionDigest.treeDigest([bytes("SKILL.md", "x"), bytes("b.txt", "1")]).digest).not.toBe(base)
    expect(ExtensionDigest.treeDigest([bytes("SKILL.md", "x"), bytes("a.txt", "1"), bytes("c.txt", "")]).digest).not.toBe(base)
    expect(ExtensionDigest.treeDigest([bytes("SKILL.md", "x")]).digest).not.toBe(base)
  })

  test("a path cannot pass for content: moving a byte between name and content changes the digest", () => {
    expect(ExtensionDigest.treeDigest([bytes("ab", "c")]).digest).not.toBe(ExtensionDigest.treeDigest([bytes("a", "bc")]).digest)
  })

  test("a path is the same in NFC and NFD, and with a backslash for a slash", () => {
    const composed = ExtensionDigest.treeDigest([bytes("café.md", "1")]).digest
    expect(ExtensionDigest.treeDigest([bytes("café.md", "1")]).digest).toBe(composed)
    expect(ExtensionDigest.treeDigest([bytes("a\\b.md", "1")]).digest).toBe(ExtensionDigest.treeDigest([bytes("a/b.md", "1")]).digest)
  })

  test("a path called __proto__ is a part like any other", () => {
    const tree = ExtensionDigest.treeDigest([bytes("__proto__", "1")])
    expect(Object.keys(tree.parts)).toEqual(["__proto__"])
  })
})

describe("readTree", () => {
  const dir = () => path.join(root, "tree")
  beforeEach(() => rmSync(dir(), { recursive: true, force: true }))

  test("ignores modification times: touching a file does not change the digest", () => {
    mkdirSync(dir(), { recursive: true })
    writeFileSync(path.join(dir(), "SKILL.md"), "hello")
    const before = ExtensionDigest.treeDigest(files(dir())).digest
    utimesSync(path.join(dir(), "SKILL.md"), new Date(2001, 1, 1), new Date(2002, 2, 2))
    expect(ExtensionDigest.treeDigest(files(dir())).digest).toBe(before)
  })

  test("reads the folder in any directory order and nested", () => {
    mkdirSync(path.join(dir(), "z", "deep"), { recursive: true })
    writeFileSync(path.join(dir(), "z", "deep", "f.txt"), "1")
    writeFileSync(path.join(dir(), "a.txt"), "2")
    const tree = ExtensionDigest.treeDigest(files(dir()))
    expect(Object.keys(tree.parts).sort()).toEqual(["a.txt", "z/deep/f.txt"])
  })

  test("counts a hidden file, but not .DS_Store, .git or node_modules", () => {
    mkdirSync(path.join(dir(), ".git"), { recursive: true })
    mkdirSync(path.join(dir(), "node_modules", "p"), { recursive: true })
    writeFileSync(path.join(dir(), "SKILL.md"), "x")
    writeFileSync(path.join(dir(), ".DS_Store"), "1")
    writeFileSync(path.join(dir(), ".git", "HEAD"), "1")
    writeFileSync(path.join(dir(), "node_modules", "p", "i.js"), "1")
    const plain = ExtensionDigest.treeDigest(files(dir())).digest
    writeFileSync(path.join(dir(), ".env"), "A=1")
    const withHidden = ExtensionDigest.treeDigest(files(dir()))
    expect(withHidden.digest).not.toBe(plain)
    expect(Object.keys(withHidden.parts).sort()).toEqual([".env", "SKILL.md"])
  })

  test("a link inside the folder counts as the content it points to", () => {
    mkdirSync(path.join(dir(), "docs"), { recursive: true })
    writeFileSync(path.join(dir(), "docs", "real.md"), "one")
    symlinkSync("docs/real.md", path.join(dir(), "l.md"))
    const first = ExtensionDigest.treeDigest(files(dir()))
    expect(Object.keys(first.parts).sort()).toEqual(["docs/real.md", "l.md"])
    // What the link points to is what a skill scan reads, so a change there is a change of the skill.
    writeFileSync(path.join(dir(), "docs", "real.md"), "two")
    expect(ExtensionDigest.treeDigest(files(dir())).digest).not.toBe(first.digest)
    // The link pointing elsewhere inside the folder, with other content, changes it too.
    writeFileSync(path.join(dir(), "docs", "other.md"), "one")
    writeFileSync(path.join(dir(), "docs", "real.md"), "one")
    const before = ExtensionDigest.treeDigest(files(dir())).digest
    rmSync(path.join(dir(), "l.md"))
    symlinkSync("docs/other.md", path.join(dir(), "l.md"))
    expect(ExtensionDigest.treeDigest(files(dir())).digest).toBe(before)
    writeFileSync(path.join(dir(), "docs", "other.md"), "three")
    expect(ExtensionDigest.treeDigest(files(dir())).digest).not.toBe(before)
  })

  test("a link inside the folder to a folder is walked, and its files are in the digest", () => {
    mkdirSync(path.join(dir(), "real"), { recursive: true })
    writeFileSync(path.join(dir(), "real", "a.txt"), "1")
    symlinkSync("real", path.join(dir(), "alias"))
    expect(Object.keys(ExtensionDigest.treeDigest(files(dir())).parts).sort()).toEqual(["alias/a.txt", "real/a.txt"])
  })

  test("a link that leaves the folder blocks it, and what the target holds does not matter", () => {
    mkdirSync(dir(), { recursive: true })
    writeFileSync(path.join(root, "outside.txt"), "one")
    symlinkSync(path.join(root, "outside.txt"), path.join(dir(), "l"))
    expect(ExtensionDigest.readTree(dir())).toEqual({ blocked: "link" })
    // A relative link out of the folder, to a folder, too.
    rmSync(path.join(dir(), "l"))
    symlinkSync("..", path.join(dir(), "up"))
    expect(ExtensionDigest.readTree(dir())).toEqual({ blocked: "link" })
  })

  test("a dangling link and a link that loops block it", () => {
    mkdirSync(path.join(dir(), "a"), { recursive: true })
    symlinkSync("missing.txt", path.join(dir(), "dangling"))
    expect(ExtensionDigest.readTree(dir())).toEqual({ blocked: "link" })
    rmSync(path.join(dir(), "dangling"))
    symlinkSync("..", path.join(dir(), "a", "back"))
    expect(ExtensionDigest.readTree(dir())).toEqual({ blocked: "link" })
    rmSync(path.join(dir(), "a", "back"))
    symlinkSync("a", path.join(dir(), "a", "self"))
    expect(ExtensionDigest.readTree(dir())).toEqual({ blocked: "link" })
  })

  test("two files with one name once normalized block it (where the file system keeps both)", () => {
    mkdirSync(dir(), { recursive: true })
    writeFileSync(path.join(dir(), "caf\u00e9.md"), "1")
    writeFileSync(path.join(dir(), "cafe\u0301.md"), "2")
    // APFS treats the two spellings as one file, so there is nothing to collide there.
    if (readdirSync(dir()).length < 2) return
    expect(ExtensionDigest.readTree(dir())).toEqual({ blocked: "path" })
  })

  test("a folder that cannot be read is undefined", () => {
    expect(ExtensionDigest.readTree(path.join(root, "nothing-here"))).toBeUndefined()
  })
})

describe("mcpDigest", () => {
  const key = Buffer.alloc(32, 7)
  const digest = (config: Mcp.ServerConfig) => ExtensionDigest.mcpDigest(config, key)

  test("never carries an environment value, in the digest or in the parts", () => {
    const tree = digest(local(["npx", "tool"], { API_TOKEN: "s3cret-value-123" }))
    expect(JSON.stringify(tree)).not.toContain("s3cret")
    expect(Object.keys(tree.parts)).toContain("env:API_TOKEN")
  })

  test("changes when the command, an argument, a variable's name or its value changes", () => {
    const base = digest(local(["npx", "tool"], { A: "1" })).digest
    expect(digest(local(["npx", "other"], { A: "1" })).digest).not.toBe(base)
    expect(digest(local(["npx", "tool", "--flag"], { A: "1" })).digest).not.toBe(base)
    expect(digest(local(["npx", "tool"], { B: "1" })).digest).not.toBe(base)
    // The value is fingerprinted, so an injected NODE_OPTIONS is not invisible.
    expect(digest(local(["npx", "tool"], { A: "2" })).digest).not.toBe(base)
  })

  test("does not depend on the order variables were written in", () => {
    expect(digest(local(["x"], { A: "1", B: "2" })).digest).toBe(digest(local(["x"], { B: "2", A: "1" })).digest)
  })

  test("the page's own switches are not content", () => {
    const base = digest(local(["x"])).digest
    expect(digest(new Mcp.LocalConfig({ type: "local", command: ["x"], disabled: true })).digest).toBe(base)
  })

  test("a remote server counts its address and the headers' names and values", () => {
    const remote = (url: string, headers?: Record<string, string>) => new Mcp.RemoteConfig({ type: "remote", url, ...(headers ? { headers } : {}) })
    const base = digest(remote("https://a.test/mcp", { Authorization: "Bearer one" })).digest
    expect(digest(remote("https://b.test/mcp", { Authorization: "Bearer one" })).digest).not.toBe(base)
    expect(digest(remote("https://a.test/mcp", { Authorization: "Bearer two" })).digest).not.toBe(base)
    expect(digest(remote("https://a.test/mcp", { "X-Other": "Bearer one" })).digest).not.toBe(base)
    expect(JSON.stringify(digest(remote("https://a.test/mcp?token=abc", { Authorization: "Bearer one" })))).not.toContain("abc")
  })

  test("another key gives another digest, so a digest cannot be tested offline against a guessed value", () => {
    const config = local(["x"], { A: "1" })
    expect(ExtensionDigest.mcpDigest(config, Buffer.alloc(32, 1)).digest).not.toBe(ExtensionDigest.mcpDigest(config, Buffer.alloc(32, 2)).digest)
  })
})

describe("the registry", () => {
  test("the first check adopts what is there, and the registry is private", () => {
    skill("one", { "SKILL.md": "---\nname: one\n---\nA" })
    agent("scout", "text")
    const checked = ExtensionDigest.check()
    expect(checked.map((entry) => [entry.item.kind, entry.item.id, entry.state]).sort()).toEqual([
      ["agent", "scout", "approved"],
      ["skill", "one", "approved"],
    ])
    expect(checked.every((entry) => entry.approved?.how === "adopted")).toBe(true)
    expect(lstatSync(ExtensionDigest.registryFile()).mode & 0o777).toBe(0o600)
  })

  test("something put there after the first check is new, and an edit to an approved file is changed", () => {
    skill("one", { "SKILL.md": "A" })
    ExtensionDigest.check()
    skill("two", { "SKILL.md": "B" })
    writeFileSync(path.join(home, "skills", "one", "SKILL.md"), "A, edited")
    const by = Object.fromEntries(ExtensionDigest.check().map((entry) => [entry.item.id, entry.state]))
    expect(by).toEqual({ one: "changed", two: "new" })
  })

  test("an edit that is put back is approved again", () => {
    skill("one", { "SKILL.md": "A" })
    ExtensionDigest.check()
    writeFileSync(path.join(home, "skills", "one", "SKILL.md"), "B")
    expect(ExtensionDigest.check()[0]?.state).toBe("changed")
    writeFileSync(path.join(home, "skills", "one", "SKILL.md"), "A")
    expect(ExtensionDigest.check()[0]?.state).toBe("approved")
  })

  test("approve records the content, and only the content the user was shown", () => {
    skill("one", { "SKILL.md": "A" })
    ExtensionDigest.check()
    writeFileSync(path.join(home, "skills", "one", "SKILL.md"), "B")
    const shown = ExtensionDigest.check()[0]!.item.tree.digest
    writeFileSync(path.join(home, "skills", "one", "SKILL.md"), "C")
    expect(ExtensionDigest.approve("skill", "one", "review", undefined, shown)).toEqual({ ok: false, reason: "stale" })
    expect(ExtensionDigest.check()[0]?.state).toBe("changed")
    const now = ExtensionDigest.check()[0]!.item.tree.digest
    expect(ExtensionDigest.approve("skill", "one", "review", undefined, now)).toEqual({ ok: true, digest: now })
    expect(ExtensionDigest.check()[0]?.state).toBe("approved")
    expect(ExtensionDigest.check()[0]?.approved?.how).toBe("review")
    expect(ExtensionDigest.approve("skill", "missing", "review")).toEqual({ ok: false, reason: "missing" })
  })

  test("an import approves what it wrote, with where it came from", () => {
    skill("one", { "SKILL.md": "A" })
    ExtensionDigest.check()
    skill("two", { "SKILL.md": "B" })
    ExtensionDigest.approve("skill", "two", "import", "~/.claude/skills/two")
    const two = ExtensionDigest.check(["skill"], "two")[0]
    expect(two?.state).toBe("approved")
    expect(two?.approved).toMatchObject({ how: "import", source: "~/.claude/skills/two" })
  })

  test("gate keeps held extensions out of the list", () => {
    agent("a", "1")
    agent("b", "2")
    ExtensionDigest.check()
    agent("b", "2 edited")
    agent("c", "3")
    const list = [{ id: "a" }, { id: "b" }, { id: "c" }]
    const { allowed, held } = ExtensionDigest.gate("agent", list, (entry) => entry.id)
    expect(allowed.map((entry) => entry.id)).toEqual(["a"])
    expect(held.sort()).toEqual(["b", "c"])
  })

  test("drifted names the kind whose files changed since it was last gated", () => {
    agent("a", "1")
    ExtensionDigest.check()
    ExtensionDigest.gate("agent", [{ id: "a" }], (entry) => entry.id)
    expect(ExtensionDigest.drifted(ExtensionDigest.check())).not.toContain("agent")
    agent("a", "edited")
    expect(ExtensionDigest.drifted(ExtensionDigest.check())).toContain("agent")
    ExtensionDigest.gate("agent", [{ id: "a" }], (entry) => entry.id)
    expect(ExtensionDigest.drifted(ExtensionDigest.check())).not.toContain("agent")
  })

  test("a server of the user's is approved when saved and held when its file is edited by hand", () => {
    servers({ s: local(["npx", "tool"], { KEY: "value-one" }) })
    ExtensionDigest.check()
    expect(ExtensionDigest.mcpAllowed("s")).toBe(true)
    servers({ s: local(["npx", "tool"], { KEY: "value-two" }) })
    expect(ExtensionDigest.mcpAllowed("s")).toBe(false)
    expect(ExtensionDigest.diff(ExtensionDigest.check(["mcp"])[0]!.approved?.parts, ExtensionDigest.check(["mcp"])[0]!.item.tree.parts)).toEqual([
      { part: "env:KEY", change: "changed" },
    ])
    servers({ s: local(["npx", "tool"], { KEY: "value-two" }), t: local(["x"]) })
    expect(ExtensionDigest.mcpAllowed("t")).toBe(false)
    ExtensionDigest.approve("mcp", "t", "page")
    expect(ExtensionDigest.mcpAllowed("t")).toBe(true)
  })

  test("the registry and the key never hold a server's values", () => {
    servers({ s: local(["npx", "tool"], { KEY: "very-secret-value" }) })
    ExtensionDigest.check()
    ExtensionDigest.approve("mcp", "s", "page")
    expect(readFileSync(ExtensionDigest.registryFile(), "utf8")).not.toContain("very-secret-value")
    expect(lstatSync(ExtensionDigest.keyFile()).mode & 0o777).toBe(0o600)
  })

  test("forget drops an approval", () => {
    servers({ s: local(["x"]) })
    ExtensionDigest.check()
    ExtensionDigest.forget("mcp", "s")
    expect(ExtensionDigest.check(["mcp"])[0]?.state).toBe("new")
  })

  test("a registry that cannot be read approves nothing, and approving moves it aside", () => {
    skill("one", { "SKILL.md": "A" })
    ExtensionDigest.check()
    writeFileSync(ExtensionDigest.registryFile(), "{ not json")
    expect(ExtensionDigest.check()[0]?.state).toBe("new")
    expect(ExtensionDigest.approve("skill", "one", "review")).toMatchObject({ ok: true })
    expect(ExtensionDigest.check()[0]?.state).toBe("approved")
    expect(readdirSync(path.dirname(ExtensionDigest.registryFile())).some((name) => name.includes(".broken-"))).toBe(true)
  })

  test("a damaged registry approves nothing, and approving one item does not approve the rest", () => {
    skill("one", { "SKILL.md": "A" })
    skill("two", { "SKILL.md": "B" })
    ExtensionDigest.check()
    writeFileSync(ExtensionDigest.registryFile(), "{ not json")
    // Something put there while it was damaged is not adopted, and nothing that was approved counts any more.
    skill("three", { "SKILL.md": "C" })
    expect(ExtensionDigest.check().map((entry) => [entry.item.id, entry.state, entry.reason])).toEqual([
      ["one", "new", "registry"],
      ["three", "new", "registry"],
      ["two", "new", "registry"],
    ])
    expect(ExtensionDigest.approve("skill", "one", "review")).toMatchObject({ ok: true })
    const by = Object.fromEntries(ExtensionDigest.check().map((entry) => [entry.item.id, entry.state]))
    expect(by).toEqual({ one: "approved", three: "new", two: "new" })
  })

  test("a registry that is gone after the adoption is not adopted over", () => {
    skill("one", { "SKILL.md": "A" })
    ExtensionDigest.check()
    expect(existsSync(path.join(path.dirname(ExtensionDigest.registryFile()), "adopted"))).toBe(true)
    rmSync(ExtensionDigest.registryFile())
    skill("two", { "SKILL.md": "B" })
    expect(ExtensionDigest.check().map((entry) => [entry.item.id, entry.state, entry.reason])).toEqual([
      ["one", "new", "registry"],
      ["two", "new", "registry"],
    ])
    expect(existsSync(ExtensionDigest.registryFile())).toBe(false)
    expect(ExtensionDigest.approve("skill", "two", "review")).toMatchObject({ ok: true })
    expect(Object.fromEntries(ExtensionDigest.check().map((entry) => [entry.item.id, entry.state]))).toEqual({ one: "new", two: "approved" })
  })

  test("a damaged registry on a home that has no record of an adoption is not adopted over either", () => {
    skill("one", { "SKILL.md": "A" })
    skill("two", { "SKILL.md": "B" })
    mkdirSync(path.dirname(ExtensionDigest.registryFile()), { recursive: true })
    writeFileSync(ExtensionDigest.registryFile(), "{ not json")
    expect(ExtensionDigest.approve("skill", "one", "review")).toMatchObject({ ok: true })
    expect(Object.fromEntries(ExtensionDigest.check().map((entry) => [entry.item.id, entry.state]))).toEqual({ one: "approved", two: "new" })
  })

  test("the adoption happens once: the record is in the registry and beside it", () => {
    skill("one", { "SKILL.md": "A" })
    ExtensionDigest.check()
    const written = JSON.parse(readFileSync(ExtensionDigest.registryFile(), "utf8")) as { version: number; adoptedAt: number }
    expect(written.version).toBe(1)
    expect(typeof written.adoptedAt).toBe("number")
    // An approval later keeps the time of the adoption.
    skill("two", { "SKILL.md": "B" })
    ExtensionDigest.approve("skill", "two", "import")
    expect((JSON.parse(readFileSync(ExtensionDigest.registryFile(), "utf8")) as { adoptedAt: number }).adoptedAt).toBe(written.adoptedAt)
  })

  test("one function maps a path to its unit: the folder, the file, and SKILL.md at the top are three different things", () => {
    expect(ExtensionDigest.skillUnit("foo/SKILL.md")).toBe("foo")
    expect(ExtensionDigest.skillUnit("foo/a/b/SKILL.md")).toBe("foo")
    expect(ExtensionDigest.skillUnit("foo.md")).toBe("foo.md")
    expect(ExtensionDigest.skillUnit("SKILL.md")).toBe("SKILL.md")
    skill("foo", { "SKILL.md": "folder" })
    writeFileSync(path.join(home, "skills", "foo.md"), "file")
    writeFileSync(path.join(home, "skills", "SKILL.md"), "top")
    // Every unit the digest finds is one the gate on loading would name for a skill file in it.
    const units = ExtensionDigest.inspect(["skill"]).map((item) => item.id)
    expect(units).toEqual(["SKILL.md", "foo", "foo.md"])
    for (const file of ["SKILL.md", "foo/SKILL.md", "foo.md"]) expect(units).toContain(ExtensionDigest.skillUnit(file))
  })

  test("a skill with a link out of its folder is never approved, and never passes the gate", () => {
    skill("one", { "SKILL.md": "A" })
    ExtensionDigest.check()
    writeFileSync(path.join(root, "outside.txt"), "x")
    symlinkSync(path.join(root, "outside.txt"), path.join(home, "skills", "one", "out.txt"))
    const entry = ExtensionDigest.check()[0]!
    expect([entry.state, entry.reason]).toEqual(["new", "link"])
    expect(ExtensionDigest.approve("skill", "one", "review")).toEqual({ ok: false, reason: "blocked" })
    expect(ExtensionDigest.gate("skill", [{ id: "one" }], (item) => item.id).allowed).toEqual([])
    // The target changing changes nothing about the answer, and neither does removing the link: it is approved again.
    writeFileSync(path.join(root, "outside.txt"), "y")
    expect(ExtensionDigest.check()[0]?.state).toBe("new")
    rmSync(path.join(home, "skills", "one", "out.txt"))
    expect(ExtensionDigest.check()[0]?.state).toBe("approved")
  })

  test("a record of the adoption that cannot be told from absent keeps the home from being adopted", () => {
    skill("one", { "SKILL.md": "A" })
    // A link that loops is a stat that fails with something other than ENOENT.
    mkdirSync(path.dirname(ExtensionDigest.registryFile()), { recursive: true })
    symlinkSync("adopted", path.join(path.dirname(ExtensionDigest.registryFile()), "adopted"))
    const entry = ExtensionDigest.check()[0]!
    expect([entry.state, entry.reason]).toEqual(["new", "registry"])
    expect(existsSync(ExtensionDigest.registryFile())).toBe(false)
  })

  test("a link at the top of the skills folder is a skill that cannot be pinned", () => {
    skill("real", { "SKILL.md": "A" })
    ExtensionDigest.check()
    symlinkSync(path.join(home, "skills", "real"), path.join(home, "skills", "alias"))
    const by = Object.fromEntries(ExtensionDigest.check().map((entry) => [entry.item.id, [entry.state, entry.reason]]))
    expect(by).toEqual({ alias: ["new", "link"], real: ["approved", undefined] })
  })

  test("when the key cannot be made no server is approved, and the reason is the key", () => {
    servers({ s: local(["x"], { A: "1" }) })
    mkdirSync(ExtensionDigest.keyFile(), { recursive: true })
    const entry = ExtensionDigest.check(["mcp"])[0]!
    expect([entry.state, entry.reason]).toEqual(["new", "keyUnavailable"])
    expect(ExtensionDigest.mcpAllowed("s")).toBe(false)
    expect(ExtensionDigest.approve("mcp", "s", "page")).toEqual({ ok: false, reason: "blocked" })
  })

  test("a key that was lost or replaced shows every server as changed, with that reason, and approving fixes it", () => {
    servers({ s: local(["x"], { A: "1" }), t: local(["y"]) })
    ExtensionDigest.check()
    rmSync(ExtensionDigest.keyFile())
    ExtensionDigest.forgetKey()
    const checked = ExtensionDigest.check(["mcp"])
    expect(checked.map((entry) => [entry.item.id, entry.state, entry.reason])).toEqual([
      ["s", "changed", "keyChanged"],
      ["t", "changed", "keyChanged"],
    ])
    expect(ExtensionDigest.mcpAllowed("s")).toBe(false)
    ExtensionDigest.approve("mcp", "s", "review")
    expect(ExtensionDigest.check(["mcp"]).map((entry) => [entry.item.id, entry.state])).toEqual([
      ["s", "approved"],
      ["t", "changed"],
    ])
  })

  test("a loose <id>.md in the skills folder is a skill of its own name; a hidden folder is not", () => {
    mkdirSync(path.join(home, "skills", ".half.1.new"), { recursive: true })
    writeFileSync(path.join(home, "skills", ".half.1.new", "SKILL.md"), "x")
    writeFileSync(path.join(home, "skills", "loose.md"), "x")
    expect(ExtensionDigest.inspect(["skill"]).map((item) => item.id)).toEqual(["loose.md"])
  })

  test("the registry file is not created by a read of an empty home", () => {
    expect(existsSync(ExtensionDigest.keyFile())).toBe(false)
  })
})

describe("diff", () => {
  test("lists what was added, removed and changed, and nothing for what is the same", () => {
    expect(ExtensionDigest.diff({ a: "1", b: "2", c: "3" }, { a: "1", b: "9", d: "4" })).toEqual([
      { part: "b", change: "changed" },
      { part: "d", change: "added" },
      { part: "c", change: "removed" },
    ])
  })

  test("everything is added for an extension that was never approved", () => {
    expect(ExtensionDigest.diff(undefined, { x: "1", a: "2" })).toEqual([
      { part: "a", change: "added" },
      { part: "x", change: "added" },
    ])
  })
})
