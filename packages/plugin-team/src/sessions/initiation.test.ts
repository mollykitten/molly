import { describe, expect, test } from "bun:test"
import { TeamRoles } from "../roles.js"
import { description } from "./plugin.js"

// A standing instruction may make a session `user_asked`, but only one the user wrote themselves: the
// `<user_instructions>` block, never a project's AGENTS.md, which anyone with write access to the repository can edit.
describe("what counts as the user asking for a session", () => {
  for (const [where, text] of [
    ["session_start", description.start],
    ["the brain prompt", TeamRoles.brain.instructions],
  ] as const)
    test(`${where} ties a standing instruction to <user_instructions> and rules out the project's AGENTS.md`, () => {
      expect(text).toContain("<user_instructions>")
      expect(text).toMatch(/AGENTS\.md[^.]*does not count/)
    })
})
