import { describe, expect, test } from "bun:test"
import { TeamGuard } from "./guard.js"
import type { Rule } from "./roles.js"
import { TeamRoles } from "./roles.js"

const rule = (action: string, effect: Rule["effect"], resource = "*"): Rule => ({ action, resource, effect })

const scout = TeamRoles.scout.permissions

describe("TeamGuard.harden", () => {
  test("puts the role's rules back after a global allow", () => {
    const global = [rule("*", "allow"), rule("shell", "allow")]
    const result = TeamGuard.harden({ role: scout, current: [...scout, ...global], global })
    expect(result.permissions.slice(-scout.length - 0)).toEqual([...scout])
    expect(result.explicit).toEqual([])
  })

  test("keeps the user's global deny rules effective after the role's rules", () => {
    const global = [rule("read", "deny", "*.secret"), rule("*", "allow")]
    const result = TeamGuard.harden({ role: scout, current: [...scout, ...global], global })
    expect(result.permissions.at(-1)).toEqual(rule("read", "deny", "*.secret"))
  })

  test("an agent's own rules stay last and are reported as explicit", () => {
    const global = [rule("*", "allow")]
    const own = [rule("edit", "allow", "notes/*")]
    const result = TeamGuard.harden({ role: scout, current: [...scout, ...global, ...own], global })
    expect(result.explicit).toEqual(own)
    expect(result.permissions.at(-1)).toEqual(own[0])
  })

  test("when the role's rules were changed before config, everything counts as global", () => {
    const changed = [...scout.slice(1)]
    const result = TeamGuard.harden({ role: scout, current: [...changed, rule("*", "allow")], global: [] })
    expect(result.explicit).toEqual([])
    expect(result.permissions.slice(-scout.length)).toEqual([...scout])
  })
})

describe("TeamGuard.inherited", () => {
  test("keeps only deny rules of a parent's session permissions", () => {
    expect(
      TeamGuard.inherited([rule("shell", "allow"), rule("edit", "ask"), rule("read", "deny", "*.secret")]),
    ).toEqual([rule("read", "deny", "*.secret")])
  })
})
