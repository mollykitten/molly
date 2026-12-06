import { describe, expect, test } from "bun:test"
import { TeamModels } from "@opencode/plugin-team/models"
import { ModelProfile, ProfileDefaults } from "@opencode/plugin-team/profiles"
import { CLAUDE_AGENT_FAST, DEFAULT_FAST } from "../../../../plugins/molly-sandbox/src/auto-model.js"

// The out-of-the-box models are OpenRouter's, with no Claude model anywhere. `docs/molly/models-settings.md` has the table.

const CLAUDE = /claude|anthropic|haiku|sonnet|opus|fable/i

describe("the built-in model defaults", () => {
  test("none is a Claude model, and every one is served by OpenRouter", () => {
    const all = [...Object.values(TeamModels.defaults).flat(), ...TeamModels.brain, ...DEFAULT_FAST]
    expect(all.length).toBeGreaterThan(0)
    for (const ref of all) {
      expect(ref, ref).not.toMatch(CLAUDE)
      expect(ref.startsWith(`${TeamModels.OPENROUTER}/`), ref).toBe(true)
    }
  })

  test("the Auto reviewer's copy in the sandbox package matches the team's lists", () => {
    expect([...DEFAULT_FAST]).toEqual([...TeamModels.defaults.autoReviewer])
    expect([...CLAUDE_AGENT_FAST]).toEqual([...TeamModels.viaClaudeAgent.autoReviewer])
    expect([...TeamModels.defaults.autoReviewer]).toEqual([...TeamModels.defaults.fast])
  })

  test("Claude appears only as the mapping for someone who connected Claude Agent", () => {
    for (const slot of ["fast", "autoReviewer", "standard", "advisor"] as const) {
      for (const ref of TeamModels.viaClaudeAgent[slot]) expect(ref.startsWith(`${TeamModels.CLAUDE_AGENT}/`)).toBe(true)
    }
  })

  test("the advisor differs from the brain's model, so the second opinion is a second opinion", () => {
    expect(TeamModels.defaults.advisor[0]).not.toBe(TeamModels.brain[0])
  })

  test("each default model has a profile of its own, not the empty fallback", () => {
    const profiles = ModelProfile.fold([{ layer: "builtin", overlays: ProfileDefaults.builtin }])
    for (const ref of [...Object.values(TeamModels.defaults).flat(), ...TeamModels.brain]) {
      const resolved = ModelProfile.resolve(profiles, { providerID: "openrouter", id: ref.slice("openrouter/".length) })
      expect(resolved?.id, ref).not.toBe(ModelProfile.FALLBACK_ID)
    }
  })
})
