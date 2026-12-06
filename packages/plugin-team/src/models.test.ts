import { describe, expect, test } from "bun:test"
import { TeamModels } from "./models.js"

const all = new Set([...TeamModels.defaults.fast, ...TeamModels.defaults.standard, ...TeamModels.defaults.advisor])

describe("TeamModels.pick", () => {
  test("takes the first available default of the slot", () => {
    expect(TeamModels.pick("fast", all)).toBe(TeamModels.defaults.fast[0])
    expect(TeamModels.pick("advisor", new Set([TeamModels.defaults.advisor[1]!]))).toBe(TeamModels.defaults.advisor[1])
  })

  test("returns undefined when no default is available, so the role inherits the parent's model", () => {
    expect(TeamModels.pick("standard", new Set(["other/model"]))).toBeUndefined()
    expect(TeamModels.pick("advisor", new Set())).toBeUndefined()
  })

  test("the brain has no slot", () => {
    expect(TeamModels.pick(undefined, all)).toBeUndefined()
  })
})

describe("TeamModels.spawnModel", () => {
  const base = { slot: "fast", explicit: false, configured: false, available: all } as const

  test("supplies the slot default for a role with no model of its own", () => {
    expect(TeamModels.spawnModel(base)).toBe(TeamModels.defaults.fast[0])
  })

  test("leaves a caller's explicit model or an existing child alone", () => {
    expect(TeamModels.spawnModel({ ...base, explicit: true })).toBeUndefined()
  })

  test("leaves a model the user configured alone", () => {
    expect(TeamModels.spawnModel({ ...base, configured: true })).toBeUndefined()
  })

  test("falls back to inheriting when the default is unavailable", () => {
    expect(TeamModels.spawnModel({ ...base, available: new Set() })).toBeUndefined()
  })
})

describe("TeamModels.unavailable", () => {
  const base = { slot: "advisor", explicit: false, configured: false, available: new Set<string>() } as const

  test("the advisor with no default available and no model of its own is unavailable", () => {
    expect(TeamModels.unavailable(base)).toBe(true)
  })

  test("a connected default, a configured model, or an explicit model or follow-up makes it available", () => {
    expect(TeamModels.unavailable({ ...base, available: new Set([TeamModels.defaults.advisor[2]!]) })).toBe(false)
    expect(TeamModels.unavailable({ ...base, configured: true })).toBe(false)
    expect(TeamModels.unavailable({ ...base, explicit: true })).toBe(false)
  })

  test("no other role is ever unavailable: they inherit the parent's model", () => {
    expect(TeamModels.unavailable({ ...base, slot: "fast" })).toBe(false)
    expect(TeamModels.unavailable({ ...base, slot: undefined })).toBe(false)
  })

  test("the advisor is another vendor than the brain's first default", () => {
    const vendor = (ref: string) => ref.split("/")[1]
    expect(vendor(TeamModels.defaults.advisor[0]!)).not.toBe(vendor(TeamModels.brain[0]!))
  })
})

const everything = Object.values(TeamModels.defaults).flat()
const openrouter = new Set(everything)
const claudeAgent = new Set(["claude-agent/haiku", "claude-agent/sonnet", "claude-agent/opus"])

describe("what a fresh install gets", () => {
  test("only OpenRouter connected: every slot, the reviewer and the brain have a model", () => {
    for (const slot of ["fast", "autoReviewer", "standard", "advisor"] as const) {
      expect(TeamModels.pick(slot, openrouter)).toBe(TeamModels.defaults[slot][0])
    }
    expect(TeamModels.brain[0]).toStartWith("openrouter/")
    expect(TeamModels.unavailable({ slot: "advisor", explicit: false, configured: false, available: openrouter })).toBe(false)
  })

  test("a model that left the catalog hands over to the next default", () => {
    expect(TeamModels.pick("fast", new Set(TeamModels.defaults.fast.slice(1)))).toBe(TeamModels.defaults.fast[1])
    expect(TeamModels.pick("advisor", new Set(TeamModels.defaults.advisor.slice(2)))).toBe(TeamModels.defaults.advisor[2])
  })

  test("only Claude Agent connected: slots map to its Haiku, Sonnet and Opus, which is not an app default", () => {
    expect(TeamModels.pick("fast", claudeAgent)).toBe("claude-agent/haiku")
    expect(TeamModels.pick("autoReviewer", claudeAgent)).toBe("claude-agent/haiku")
    expect(TeamModels.pick("standard", claudeAgent)).toBe("claude-agent/sonnet")
    expect(TeamModels.pick("advisor", claudeAgent)).toBe("claude-agent/opus")
  })

  test("both connected: OpenRouter's defaults win over Claude Agent", () => {
    const both = new Set([...openrouter, ...claudeAgent])
    expect(TeamModels.pick("fast", both)).toBe(TeamModels.defaults.fast[0])
    expect(TeamModels.pick("standard", both)).toBe(TeamModels.defaults.standard[0])
  })

  test("nothing connected: no model for a role, the advisor is refused, and the hint says what to connect", () => {
    const none = new Set<string>()
    for (const slot of ["fast", "autoReviewer", "standard", "advisor"] as const) expect(TeamModels.pick(slot, none)).toBeUndefined()
    expect(TeamModels.setup(none)).toBe("none")
    expect(TeamModels.CONNECT_HINT).toContain("Connect OpenRouter")
  })

  test("the user's own choice is not replaced by a default, even when a default is connected", () => {
    const available = new Set([...openrouter, "openai/gpt-x"])
    for (const slot of ["fast", "autoReviewer", "standard", "advisor"] as const) {
      expect(TeamModels.pick(slot, available, "openai/gpt-x")).toBe("openai/gpt-x")
      expect(TeamModels.spawnModel({ slot, explicit: false, configured: false, available, choice: "openai/gpt-x" })).toBe("openai/gpt-x")
    }
  })

  test("no default of the app is a Claude model", () => {
    expect(everything.length).toBeGreaterThan(0)
    for (const ref of [...everything, ...TeamModels.brain]) expect(ref).not.toMatch(/claude|anthropic|haiku|sonnet|opus|fable/i)
    for (const ref of everything) expect(ref).toStartWith(`${TeamModels.OPENROUTER}/`)
  })

  test("setup tells which provider the models come from", () => {
    expect(TeamModels.setup(openrouter)).toBe("openrouter")
    expect(TeamModels.setup(claudeAgent)).toBe("claude-agent")
    expect(TeamModels.setup(new Set(["openai/gpt-x"]))).toBe("other")
    expect(TeamModels.setup(new Set([...claudeAgent, ...openrouter]))).toBe("openrouter")
  })

  test("idOf strips the provider", () => {
    expect(TeamModels.idOf("openrouter", "openrouter/z-ai/glm-5.4")).toBe("z-ai/glm-5.4")
    expect(TeamModels.idOf("openrouter", "openai/gpt")).toBeUndefined()
  })

  test("the advisor's built-in defaults skip the model of the session that asks, the user's own choice does not", () => {
    const withGpt = new Set(TeamModels.defaults.advisor)
    const brain = TeamModels.defaults.advisor[0]!
    expect(TeamModels.pick("advisor", withGpt, undefined, brain)).toBe(TeamModels.defaults.advisor[1])
    expect(TeamModels.pick("advisor", withGpt, brain, brain)).toBe(brain)
    // A Claude-only person whose brain is Opus has no second opinion to ask.
    const claude = new Set(["claude-agent/opus", "claude-agent/sonnet"])
    expect(TeamModels.unavailable({ slot: "advisor", explicit: false, configured: false, available: claude })).toBe(false)
    expect(TeamModels.unavailable({ slot: "advisor", explicit: false, configured: false, available: claude, exclude: "claude-agent/opus" })).toBe(true)
    expect(TeamModels.spawnModel({ slot: "advisor", explicit: false, configured: false, available: withGpt, exclude: brain })).toBe(
      TeamModels.defaults.advisor[1],
    )
  })
})
