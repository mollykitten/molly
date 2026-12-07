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

  test("the brain's team block is built from the roles, so every role is in it once", () => {
    const instructions = TeamRoles.brain.instructions
    expect(instructions).not.toContain("{{team}}")
    for (const id of TeamRoles.team) {
      const role = TeamRoles.byID(id)!
      expect(instructions).toContain(`- ${id}: ${role.summary}`)
      expect(instructions.split(`\n- ${id}: `).length, id).toBe(2)
    }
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
    // How a result arrives (<background-result>) is said once, in the subagent tool's description, not here.
    expect(TeamRoles.brain.instructions).toContain("the first line is the verdict")
    expect(TeamRoles.brain.instructions).toContain("first line is the verdict")
  })

  test("read-only roles never allow an edit action, and the implementer is the only one that edits freely", () => {
    for (const role of TeamRoles.all.filter((item) => item.readOnly)) {
      const allowsWrite = role.permissions.some(
        (rule) => rule.effect === "allow" && (rule.action === "*" || writers.includes(rule.action)),
      )
      expect(`${role.id}:${allowsWrite}`).toBe(`${role.id}:false`)
    }
    // The verifier has an unrestricted shell, so it is not promised read-only.
    const writes = TeamRoles.all.filter((role) => !role.readOnly).map((role) => role.id)
    expect(writes).toEqual(["molly", "implementer", "verifier"])
  })

  test("the shell guards come last in every read-only role, so nothing before them can reopen a write", () => {
    for (const role of TeamRoles.all.filter((item) => item.readOnly)) {
      const tail = role.permissions.slice(-11)
      expect(`${role.id}:${tail.every((rule) => rule.action === "shell" && rule.effect === "deny")}`).toBe(
        `${role.id}:true`,
      )
      expect(tail.some((rule) => rule.resource === "*>*")).toBe(true)
    }
  })

  test("a read-only role may call molly_settings but its proposal is denied, not put on a card", () => {
    // The last matching rule decides, as in the permission service; `*` matches every action.
    const last = (role: TeamRoles.Role, action: string) =>
      role.permissions.findLast((rule) => rule.action === action || rule.action === "*")?.effect
    for (const role of TeamRoles.all.filter((item) => item.readOnly)) {
      expect(`${role.id}:${last(role, "molly_settings")}`).toBe(`${role.id}:allow`)
      expect(`${role.id}:${last(role, "molly.settings")}`).toBe(`${role.id}:deny`)
    }
    // The roles that change things get the card (an allow or an ask; core turns either into a question to the person).
    for (const role of TeamRoles.all.filter((item) => !item.readOnly))
      expect(`${role.id}:${last(role, "molly.settings")}`).not.toBe(`${role.id}:deny`)
  })

  test("every team role asks before reading outside the project, except the implementer", () => {
    for (const role of TeamRoles.all.filter((item) => item.mode === "subagent" && item.id !== "implementer")) {
      const last = role.permissions.findLast((rule) => rule.action === "external_directory")
      expect(`${role.id}:${last?.effect}`).toBe(`${role.id}:ask`)
    }
    expect(TeamRoles.implementer.permissions.some((rule) => rule.action === "external_directory")).toBe(false)
  })

  test("only the brain may delegate or ask the user", () => {
    for (const role of TeamRoles.all.filter((item) => item.mode === "subagent")) {
      const last = (action: string) =>
        role.permissions.findLast((rule) => rule.action === action || rule.action === "*")
      expect(`${role.id}:subagent:${last("subagent")?.effect}`).not.toBe(`${role.id}:subagent:allow`)
      expect(`${role.id}:question:${last("question")?.effect}`).not.toBe(`${role.id}:question:allow`)
    }
  })
})
