import { describe, expect, test } from "bun:test"
import { Docs } from "./docs.js"
import { DesignTools } from "./tools.js"
import { DesignSkill } from "./skill.js"

describe("design_reference", () => {
  test("every listed document reads", () => {
    for (const name of Docs.names) expect(Docs.read(name).length).toBeGreaterThan(200)
  })

  test("an unknown name is an error that lists the names", () => {
    const text = Docs.read("format")
    expect(text).toContain("ERROR")
    expect(text).toContain("taste")
  })

  test("the skill names only documents that exist", () => {
    const named = [...DesignSkill.content.matchAll(/`(taste|canvas-index|examples|example-[a-z-]+)`/g)].map((match) => match[1])
    expect(named.length).toBeGreaterThan(0)
    for (const name of named) expect(Docs.names as readonly string[]).toContain(name)
  })

  test("the skill body carries no frontmatter", () => {
    expect(DesignSkill.content.startsWith("# Molly Design")).toBe(true)
  })

  test("no maintainer note reaches the model", () => {
    for (const text of [DesignSkill.content, ...Docs.names.map((name) => Docs.read(name))]) {
      expect(text).not.toContain("<!--")
      expect(text).not.toMatch(/TODO|clean-room rewrite/)
    }
  })

  test("the skill does not point at the reference pages that are not bundled", () => {
    expect(DesignSkill.content).not.toMatch(/references\/(format|craft|print|diagrams|view-state|questions|shaders|brand-)/)
    expect(DesignSkill.content).not.toMatch(/canvas_(init|check|publish)/)
  })
})

describe("tools", () => {
  test("names are design_* and unique", () => {
    const names = DesignTools.list.map((tool) => tool.name)
    expect(new Set(names).size).toBe(names.length)
    for (const name of names) expect(name).toMatch(/^design_[a-z]+$/)
  })

  test("the tools the skill calls are registered", () => {
    const names = new Set(DesignTools.list.map((tool) => tool.name))
    for (const [, name] of DesignSkill.content.matchAll(/`(design_[a-z]+)`/g)) expect(names.has(name!)).toBe(true)
  })
})
