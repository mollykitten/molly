import { describe, expect, test } from "bun:test"
import { MollyProjects } from "../src/molly-projects.js"

const { checkBranchName } = MollyProjects

describe("checkBranchName", () => {
  test("accepts ordinary names, with slashes and dots inside", () => {
    expect(checkBranchName("feat/vpn-timeout")).toEqual({ ok: true, name: "feat/vpn-timeout" })
    expect(checkBranchName("  release-1.2  ")).toEqual({ ok: true, name: "release-1.2" })
  })

  test.each([
    ["", "empty"],
    ["   ", "empty"],
    ["two words", "space"],
    ["-x", "start"],
    [".hidden", "start"],
    ["/abs", "start"],
    ["trail/", "end"],
    ["trail.", "end"],
    ["x.lock", "end"],
    ["a/b.lock/c", "end"],
    ["a/.b", "end"],
    ["a..b", "dots"],
    ["a@{1}", "dots"],
    ["a//b", "slashes"],
    ["a~1", "characters"],
    ["a^b", "characters"],
    ["a:b", "characters"],
    ["a?b", "characters"],
    ["a*b", "characters"],
    ["a[b", "characters"],
    ["a\\b", "characters"],
    ["a\x07b", "characters"],
    ["@", "reserved"],
    ["HEAD", "reserved"],
  ] as const)("refuses %j as %s", (name, reason) => {
    expect(checkBranchName(name)).toEqual({ ok: false, reason })
  })
})

describe("molly.projects definition", () => {
  test("declares the methods and the changed event", () => {
    expect(MollyProjects.Definition.id).toBe("molly.projects")
    expect(Object.keys(MollyProjects.Definition.methods).toSorted()).toEqual(
      ["ackMigration", "bind", "folders", "import", "list", "presets", "reset", "save", "setDefaults"],
    )
    expect(Object.keys(MollyProjects.Definition.events)).toEqual(["changed"])
  })
})
