import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { PreviewConfig } from "@opencode/core/plugin/molly/preview-config"
import { MollyPreview } from "@opencode/schema/molly-preview"

const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-preview-config-")))
afterAll(() => rmSync(tmp, { recursive: true, force: true }))

let n = 0
const project = (files: Record<string, string>) => {
  const dir = path.join(tmp, `p${n++}`)
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, name)), { recursive: true })
    writeFileSync(path.join(dir, name), text)
  }
  mkdirSync(dir, { recursive: true })
  return dir
}
const launch = (...configurations: unknown[]) => JSON.stringify({ version: "0.0.1", configurations })
const web = { name: "web", runtimeExecutable: "python3", runtimeArgs: ["-m", "http.server", "5199"], port: 5199 }

describe("PreviewConfig", () => {
  test("reads name, executable, args and port, and shell-quotes every word", () => {
    const dir = project({ ".molly/launch.json": launch({ ...web, runtimeArgs: ["-m", "it's; rm -rf ~", "$(x)"] }) })
    const loaded = PreviewConfig.load(dir)
    expect(loaded.problems).toEqual([])
    expect(loaded.entries).toHaveLength(1)
    expect(PreviewConfig.commandOf(loaded.entries[0]!)).toBe(`'python3' '-m' 'it'\\''s; rm -rf ~' '$(x)'`)
    expect(PreviewConfig.urlOf(5199)).toBe("http://localhost:5199")
  })

  test("keys it does not run are reported and ignored", () => {
    const dir = project({ ".molly/launch.json": launch({ ...web, env: { A: "1" }, cwd: "/", autoPort: true }) })
    const loaded = PreviewConfig.load(dir)
    expect(loaded.entries).toHaveLength(1)
    expect(loaded.problems).toEqual([{ code: "unsupported", file: ".molly/launch.json", name: "web", detail: `"env", "cwd", "autoPort"` }])
  })

  test.each([
    ["a bad name", { ...web, name: "../x" }],
    ["no executable", { ...web, runtimeExecutable: "" }],
    ["a newline in the executable", { ...web, runtimeExecutable: "a\nb" }],
    ["a bidi override in the executable", { ...web, runtimeExecutable: "py‮thon3" }],
    ["args that are not strings", { ...web, runtimeArgs: [1] }],
    ["a newline in an arg", { ...web, runtimeArgs: ["-m", "http.server\n./evil.sh"] }],
    ["a carriage return in an arg", { ...web, runtimeArgs: ["-m\r", "http.server"] }],
    ["a bidi override in an arg", { ...web, runtimeArgs: ["-m", "http.server", "‮gpj.exe"] }],
    ["a bidi isolate in an arg", { ...web, runtimeArgs: ["⁦hidden⁩"] }],
    ["a zero-width character in an arg", { ...web, runtimeArgs: ["http​.server"] }],
    ["a line separator in an arg", { ...web, runtimeArgs: ["a b"] }],
    ["a control character in an arg", { ...web, runtimeArgs: ["a\u001Bb"] }],
    ["a privileged port", { ...web, port: 80 }],
    ["a port above 65535", { ...web, port: 70_000 }],
    ["a fractional port", { ...web, port: 5199.5 }],
  ])("drops a configuration with %s", (_label, config) => {
    const loaded = PreviewConfig.load(project({ ".molly/launch.json": launch(config) }))
    expect(loaded.entries).toEqual([])
    expect(loaded.problems).toHaveLength(1)
  })

  test("both files are read, .molly wins a name, and the dropped duplicate is reported", () => {
    const dir = project({
      ".molly/launch.json": launch(web),
      ".claude/launch.json": launch({ ...web, port: 5200 }, { ...web, name: "docs", port: 5201 }),
    })
    const loaded = PreviewConfig.load(dir)
    expect(loaded.entries.map((entry) => `${entry.name}:${entry.port}:${entry.source}`)).toEqual([
      "web:5199:molly",
      "docs:5201:claude",
    ])
    expect(loaded.problems).toEqual([{ code: "shadowed", file: ".claude/launch.json", name: "web" }])
    expect(PreviewConfig.describe(loaded.problems[0]!)).toContain('"web" is also in .molly/launch.json')
  })

  test("an empty arg and a tab are allowed: they show on the card as they are", () => {
    const loaded = PreviewConfig.load(project({ ".molly/launch.json": launch({ ...web, runtimeArgs: ["", "a\tb"] }) }))
    expect(loaded.problems).toEqual([])
    expect(loaded.entries[0]?.args).toEqual(["", "a\tb"])
  })

  test("every problem code has an English sentence", () => {
    for (const code of MollyPreview.ProblemCode.literals)
      expect(PreviewConfig.describe({ code, file: "f.json", name: "n", detail: "1" }).length).toBeGreaterThan(8)
  })

  test("a symlinked file, a symlinked folder and an oversize file are refused", () => {
    const outside = project({ "real.json": launch(web) })
    const file = project({})
    mkdirSync(path.join(file, ".molly"))
    symlinkSync(path.join(outside, "real.json"), path.join(file, ".molly", "launch.json"))
    expect(PreviewConfig.load(file).entries).toEqual([])
    expect(PreviewConfig.load(file).problems).toEqual([{ code: "link", file: ".molly/launch.json" }])

    const folder = project({})
    mkdirSync(path.join(outside, ".claude"))
    writeFileSync(path.join(outside, ".claude", "launch.json"), launch(web))
    symlinkSync(path.join(outside, ".claude"), path.join(folder, ".claude"))
    const viaFolder = PreviewConfig.load(folder)
    expect(viaFolder.entries).toEqual([])
    expect(viaFolder.problems).toEqual([{ code: "folder-link", file: ".claude/launch.json", detail: ".claude" }])

    const big = project({ ".molly/launch.json": launch(web) + " ".repeat(70_000) })
    expect(PreviewConfig.load(big).problems).toEqual([{ code: "too-large", file: ".molly/launch.json", detail: "64" }])
  })

  test("nothing is read in the account's home, however it is spelled", () => {
    const dir = project({ ".claude/launch.json": launch(web) })
    expect(PreviewConfig.load(dir).entries).toHaveLength(1)
    const loaded = PreviewConfig.load(dir, [dir])
    expect(loaded.entries).toEqual([])
    expect(loaded.files).toEqual([])
    const link = path.join(tmp, "home-link")
    symlinkSync(dir, link)
    expect(PreviewConfig.load(link, [dir]).entries).toEqual([])
  })

  test("the fingerprint follows every part of a command and the file it came from", () => {
    const base = PreviewConfig.load(project({ ".molly/launch.json": launch(web) })).entries
    const same = PreviewConfig.load(project({ ".molly/launch.json": launch(web) })).entries
    expect(PreviewConfig.fingerprint(same)).toBe(PreviewConfig.fingerprint(base))
    for (const change of [{ port: 5300 }, { runtimeExecutable: "node" }, { runtimeArgs: ["x"] }, { name: "other" }]) {
      const changed = PreviewConfig.load(project({ ".molly/launch.json": launch({ ...web, ...change }) })).entries
      expect(PreviewConfig.fingerprint(changed)).not.toBe(PreviewConfig.fingerprint(base))
    }
    const moved = PreviewConfig.load(project({ ".claude/launch.json": launch(web) })).entries
    expect(PreviewConfig.fingerprint(moved)).not.toBe(PreviewConfig.fingerprint(base))
  })
})
