import { describe, expect, test } from "bun:test"
import { ReportContract } from "./contract.js"
import { TeamRoles } from "./roles.js"

const writers = ["edit", "write", "patch"]

describe("TeamRoles", () => {
  test("ships the brain, the five roles and the advisor with unique ids", () => {
    expect(TeamRoles.all.map((role) => role.id)).toEqual([
      "molly",
      "scout",
      "researcher",
      "implementer",
      "verifier",
      "code-reviewer",
      "advisor",
    ])
    expect(new Set(TeamRoles.all.map((role) => role.id)).size).toBe(TeamRoles.all.length)
  })

  test("only the brain is primary; the team can be spawned as subagents", () => {
    expect(TeamRoles.all.filter((role) => role.mode === "primary").map((role) => role.id)).toEqual(["molly"])
    expect(TeamRoles.team).toEqual(["scout", "researcher", "implementer", "verifier", "code-reviewer", "advisor"])
  })

  test("every role has a description that says when to use it", () => {
    for (const role of TeamRoles.all) expect(role.description.length).toBeGreaterThan(60)
  })

  test("each role asks for the slot the brief gives it", () => {
    const slot = (id: string) => TeamRoles.byID(id)?.slot
    expect(slot("scout")).toBe("fast")
    expect(slot("researcher")).toBe("fast")
    expect(slot("implementer")).toBe("standard")
    expect(slot("verifier")).toBe("standard")
    expect(slot("code-reviewer")).toBe("standard")
    expect(slot("advisor")).toBe("advisor")
    expect(slot("molly")).toBeUndefined()
  })

  test("every subagent role carries the report contract; the brain explains it to roles", () => {
    for (const id of TeamRoles.team) expect(TeamRoles.byID(id)?.instructions).toContain(ReportContract.instructions)
    expect(TeamRoles.brain.instructions).toContain("<background-result>")
    expect(TeamRoles.brain.instructions).toContain("first line is the verdict")
  })

  test("read-only roles never allow an edit action, and the implementer is the only one that edits freely", () => {
    for (const role of TeamRoles.all.filter((item) => item.readOnly)) {
      const allowsWrite = role.permissions.some(
        (rule) => rule.effect === "allow" && (rule.action === "*" || writers.includes(rule.action)),
      )
      expect(`${role.id}:${allowsWrite}`).toBe(`${role.id}:false`)
    }
    const writes = TeamRoles.all.filter((role) => !role.readOnly).map((role) => role.id)
    expect(writes).toEqual(["molly", "implementer"])
  })

  test("only the brain may delegate or ask the user", () => {
    for (const role of TeamRoles.all.filter((item) => item.mode === "subagent")) {
      const last = (action: string) => role.permissions.findLast((rule) => rule.action === action || rule.action === "*")
      expect(`${role.id}:subagent:${last("subagent")?.effect}`).not.toBe(`${role.id}:subagent:allow`)
      expect(`${role.id}:question:${last("question")?.effect}`).not.toBe(`${role.id}:question:allow`)
    }
  })
})
