import { describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { agent, agentGuard } from "./index.js"
import { DesignAgent } from "./agent.js"
import { DesignSkill } from "./skill.js"

/** A stub of the agent editor: agents by id, created on first `update` like the real one. */
function editor() {
  const agents = new Map<string, any>()
  const api = {
    get: (id: string) => agents.get(id),
    remove: (id: string) => void agents.delete(id),
    update: (id: string, change: (item: any) => void) => {
      const item = agents.get(id) ?? { id, permissions: [], mode: "primary" }
      change(item)
      agents.set(id, item)
    },
  }
  const transform = (callback: (editor: typeof api) => void) => Effect.sync(() => (callback(api), { dispose: Effect.void }))
  return { agents, run: (plugin: typeof agent) => Effect.runPromise(Effect.scoped(plugin.effect({ agent: { transform } } as any) as any)) }
}

describe("the design agent", () => {
  test("is a primary agent called Design with additive instructions, never a system prompt", async () => {
    const e = editor()
    await e.run(agent)
    const design = e.agents.get("design")
    expect(design).toMatchObject({ name: "Design", mode: "primary", description: DesignAgent.description })
    expect(design.system).toBeUndefined()
    expect(design.instructions).toBe(DesignAgent.instructions)
    expect(design.permissions).toEqual([...DesignAgent.permissions])
    expect(e.agents.get(DesignAgent.PROBE)).toMatchObject({ hidden: true, mode: "subagent" })
  })

  test("the instructions load the skill and send out-of-scope requests to Molly", () => {
    expect(DesignAgent.instructions).toContain(`\`${DesignSkill.id}\``)
    expect(DesignAgent.instructions).toContain("switching to Molly")
    expect(DesignAgent.instructions).toContain(".molly/design/")
    expect(DesignAgent.instructions).toContain("design_resolve")
  })

  test("the guard puts the agent's rules back after a global allow and removes the probe", async () => {
    const e = editor()
    await e.run(agent)
    const global = [{ action: "*", resource: "*", effect: "allow" }]
    e.agents.get("design").permissions.push(...global)
    e.agents.get(DesignAgent.PROBE).permissions.push(...global)
    await e.run(agentGuard)
    expect(e.agents.has(DesignAgent.PROBE)).toBe(false)
    expect(e.agents.get("design").permissions.slice(-DesignAgent.permissions.length)).toEqual([...DesignAgent.permissions])
  })

  test("a user's explicit agents.design permissions stay last, and so does a global deny", () => {
    const own = [{ action: "edit", resource: "notes/*", effect: "allow" as const }]
    const global = [{ action: "read", resource: "*.secret", effect: "deny" as const }, { action: "*", resource: "*", effect: "allow" as const }]
    const result = DesignAgent.harden({ role: DesignAgent.permissions, current: [...DesignAgent.permissions, ...global, ...own], global })
    expect(result.explicit).toEqual(own)
    expect(result.permissions.at(-1)).toEqual(own[0])
    expect(result.permissions).toContainEqual(global[0])
  })
})
