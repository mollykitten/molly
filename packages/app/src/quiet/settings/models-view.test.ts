import { describe, expect, test } from "bun:test"
import { dict as en } from "@/runtime/i18n/en"
import { dict as ru } from "@/runtime/i18n/ru"
import {
  claudeAbsent,
  claudeApi,
  claudeSignedOut,
  claudeSubscription,
  connectedModels,
  modelsView,
  modelsViewNoAdvisor,
  modelsViewSetup,
} from "../fixture/models"
import {
  billingNote,
  claudeFromIntegration,
  capLines,
  money,
  parseCap,
  profileLines,
  profileSets,
  roleLines,
  setupHint,
  slotLines,
  slotOptions,
  trustLine,
} from "./models-view"

describe("roleLines", () => {
  const lines = roleLines(modelsView.roles)
  const line = (id: string) => lines.find((item) => item.id === id)!

  test("lists the brain first, then the roles, the advisor last", () => {
    expect(lines.map((item) => item.name)).toEqual([
      "brain",
      "scout",
      "researcher",
      "implementer",
      "verifier",
      "code-reviewer",
      "advisor",
    ])
  })

  test("the project's config decides over the user's", () => {
    expect(line("implementer")).toMatchObject({ layer: "project", global: "anthropic/claude-sonnet-5-5", overridden: false })
    expect(line("scout")).toMatchObject({ layer: "global", project: null })
    expect(line("verifier").layer).toBeNull()
  })

  test("a config model that is not the one the role runs on is marked as overridden", () => {
    const roles = modelsView.roles.map((item) => (item.id === "scout" ? { ...item, model: "openai/other" } : item))

    expect(roleLines(roles).find((item) => item.id === "scout")?.overridden).toBe(true)
  })

  test("the brain never reads as overridden: its model is the session's", () => {
    const roles = modelsView.roles.map((item) => (item.id === "molly" ? { ...item, global: "x/y", model: "a/b" } : item))

    expect(roleLines(roles)[0]!.overridden).toBe(false)
  })

  test("keeps where each model comes from", () => {
    expect(line("molly").source).toBe("inherited")
    expect(line("researcher").source).toBe("default")
    expect(line("implementer").source).toBe("config")
    expect(roleLines(modelsViewNoAdvisor.roles).find((item) => item.id === "advisor")).toMatchObject({
      source: "none",
      available: false,
    })
  })
})

describe("setupHint", () => {
  test("shows a line while OpenRouter, where the defaults run, is not connected, by where the models come from", () => {
    expect(setupHint(modelsViewSetup("none"))).toBe("none")
    expect(setupHint(modelsViewSetup("claude-agent"))).toBe("claude")
    expect(setupHint(modelsViewSetup("other"))).toBe("other")
  })

  test("shows nothing once OpenRouter is connected, or from a server that does not say", () => {
    expect(setupHint(modelsView)).toBeUndefined()

    const { setup: _setup, ...silent } = modelsView

    expect(setupHint(silent)).toBeUndefined()
  })
})

// The out-of-the-box path is OpenRouter. A Claude model is an option a person connects, so the copy that leads a new person
// through connecting models never names one (the subscription block says "Claude", the product, not a model).
describe("the first-run and setup copy", () => {
  const keys = (dict: Record<string, string>) =>
    Object.keys(dict).filter((key) => key.startsWith("quiet.models.setup.") || key.startsWith("quiet.onboarding.models.openrouter.") || key.startsWith("quiet.onboarding.models.keys."))

  test("is there, in both languages, and names no Claude model", () => {
    expect(keys(en).length).toBeGreaterThanOrEqual(10)
    expect(keys(ru)).toEqual(keys(en))

    const dicts: Record<string, string>[] = [en, ru]

    for (const dict of dicts) for (const key of keys(dict)) expect(dict[key]).not.toMatch(/opus|sonnet|haiku|claude-/i)
  })

  test("the hint on the Models page says OpenRouter, in both languages", () => {
    expect(en["quiet.models.setup.title"]).toBe("Connect OpenRouter")
    expect(ru["quiet.models.setup.title"]).toContain("OpenRouter")
  })
})

describe("billing note", () => {
  test("claims the subscription only when the server said so", () => {
    expect(billingNote(claudeSubscription)).toBe("subscription")
    expect(billingNote(claudeApi)).toBe("api")
    expect(billingNote({ connected: true, signedIn: true, billing: null })).toBeUndefined()
  })

  test("says nothing while Claude is signed out or not connected", () => {
    expect(billingNote(claudeSignedOut)).toBeUndefined()
    expect(billingNote(claudeAbsent)).toBeUndefined()
    expect(billingNote(undefined)).toBeUndefined()
  })
})

describe("claudeFromIntegration", () => {
  const account = { type: "credential" }

  test("connected and signed in, with the server's billing claim", () => {
    expect(claudeFromIntegration({ metadata: { billing: "subscription" }, connections: [account] })).toEqual({
      connected: true,
      signedIn: true,
      billing: "subscription",
    })
    expect(claudeFromIntegration({ metadata: { billing: "api" }, connections: [account] }).billing).toBe("api")
  })

  test("a connection with a problem is connected but not signed in", () => {
    expect(claudeFromIntegration({ connections: [{ type: "credential", status: { message: "not logged in" } }] })).toEqual({
      connected: true,
      signedIn: false,
      billing: null,
    })
  })

  test("makes no billing claim the server did not make", () => {
    expect(claudeFromIntegration({ metadata: { billing: "free" }, connections: [account] }).billing).toBeNull()
    expect(claudeFromIntegration({ metadata: {}, connections: [account] }).billing).toBeNull()
  })

  test("no integration, or no account, is not connected", () => {
    expect(claudeFromIntegration(undefined)).toEqual({ connected: false, signedIn: false, billing: null })
    expect(claudeFromIntegration({ connections: [] }).connected).toBe(false)
  })
})

describe("slotOptions", () => {
  const values = (slot: "fast" | "standard" | "advisor", claude = claudeSubscription) =>
    slotOptions(slot, connectedModels, claude).map((item) => item.value)

  test("offers claude-agent haiku for fast and sonnet for standard, first, once each", () => {
    expect(values("fast")[0]).toBe("claude-agent/haiku")
    expect(values("fast").filter((value) => value === "claude-agent/haiku")).toHaveLength(1)
    expect(values("standard")[0]).toBe("claude-agent/sonnet")
  })

  test("adds no Claude Agent offer for the advisor", () => {
    expect(slotOptions("advisor", [], claudeSubscription)).toEqual([])
  })

  test("labels the offers with the billing note, and only that", () => {
    expect(slotOptions("fast", [], claudeSubscription)).toEqual([
      { value: "claude-agent/haiku", label: "claude-agent/haiku", note: "subscription" },
    ])
    expect(slotOptions("fast", [], claudeApi)[0]?.note).toBe("api")
    expect(slotOptions("fast", [], { connected: true, signedIn: true, billing: null })[0]).toEqual({
      value: "claude-agent/haiku",
      label: "claude-agent/haiku",
    })
  })

  test("withholds Claude Agent models while signed out or not connected", () => {
    for (const claude of [claudeSignedOut, claudeAbsent, undefined]) {
      const offered = slotOptions("fast", connectedModels, claude).map((item) => item.value)

      expect(offered.some((value) => value.startsWith("claude-agent/"))).toBe(false)
      expect(offered).toContain("anthropic/claude-haiku-5-5")
    }
  })
})

describe("slotLines", () => {
  const roles = roleLines(modelsView.roles)
  const lines = slotLines(modelsView.slots, roles, connectedModels, claudeSubscription)

  test("names the roles each slot serves", () => {
    expect(lines.find((item) => item.slot === "fast")?.roles).toEqual(["scout", "researcher"])
    expect(lines.find((item) => item.slot === "standard")?.roles).toEqual(["implementer", "verifier", "code-reviewer"])
    expect(lines.find((item) => item.slot === "advisor")?.roles).toEqual(["advisor"])
  })

  test("lists the Auto reviewer, which no role asks for and which has the fast slot's default", () => {
    const line = lines.find((item) => item.slot === "autoReviewer")

    expect(line).toMatchObject({ roles: [], override: null, effective: "anthropic/claude-haiku-5-5" })
    expect(line?.defaults).toEqual(lines.find((item) => item.slot === "fast")?.defaults)
    expect(slotOptions("autoReviewer", [], claudeSubscription)).toEqual([])
    expect(slotOptions("autoReviewer", connectedModels, claudeSubscription).map((item) => item.value)).toContain(
      "anthropic/claude-haiku-5-5",
    )
  })

  test("shows the billing note when the slot's model is a Claude Agent one", () => {
    expect(lines.find((item) => item.slot === "standard")?.note).toBe("subscription")
    expect(lines.find((item) => item.slot === "fast")?.note).toBeUndefined()
  })
})

describe("caps", () => {
  const lines = capLines(modelsView.caps)

  test("orders session, day, month", () => {
    expect(lines.map((item) => item.scope)).toEqual(["session", "day", "month"])
  })

  test("marks a cap the project lowered", () => {
    expect(lines.find((item) => item.scope === "day")).toMatchObject({ lowered: true, effective: 8, ceiling: 20 })
    expect(lines.find((item) => item.scope === "month")?.lowered).toBe(false)
  })

  test("a project cap above the user's does not count as lowered", () => {
    const widened = capLines([{ scope: "day", global: 20, project: 30, effective: 20, spent: 0 }])

    expect(widened[0]).toMatchObject({ lowered: false, effective: 20 })
  })
})

describe("parseCap", () => {
  test("empty clears the cap", () => {
    expect(parseCap("  ", "global", null)).toEqual({ ok: true, amount: null })
    expect(parseCap("", "project", 20)).toEqual({ ok: true, amount: null })
  })

  test("reads dollars with a sign or a comma, to the cent", () => {
    expect(parseCap("$12.5", "global", null)).toEqual({ ok: true, amount: 12.5 })
    expect(parseCap("0,5", "global", null)).toEqual({ ok: true, amount: 0.5 })
    expect(parseCap("1.999", "global", null)).toEqual({ ok: true, amount: 2 })
  })

  test("refuses what is not a positive amount", () => {
    for (const text of ["abc", "0", "-3", "1e999", "NaN"]) expect(parseCap(text, "global", null)).toEqual({ ok: false, reason: "number" })
  })

  test("a project can lower the user's cap, keep it, or add one where the user has none", () => {
    expect(parseCap("8", "project", 20)).toEqual({ ok: true, amount: 8 })
    expect(parseCap("20", "project", 20)).toEqual({ ok: true, amount: 20 })
    expect(parseCap("3", "project", null)).toEqual({ ok: true, amount: 3 })
  })

  test("a project can never widen the user's cap", () => {
    expect(parseCap("20.01", "project", 20)).toEqual({ ok: false, reason: "widen" })
    expect(parseCap("500", "project", 20)).toEqual({ ok: false, reason: "widen" })
  })

  test("the user's own cap has no ceiling", () => {
    expect(parseCap("500", "global", 20)).toEqual({ ok: true, amount: 500 })
  })
})

describe("money", () => {
  test("drops the cents of a whole amount", () => {
    expect(money(2)).toBe("$2")
    expect(money(0.5)).toBe("$0.50")
    expect(money(61.9)).toBe("$61.90")
  })
})

describe("profiles", () => {
  const lines = profileLines(modelsView.profiles)

  test("one line per profile with its patterns and its source", () => {
    expect(lines.map((item) => [item.id, item.source])).toEqual([
      ["glm", "builtin"],
      ["deepseek", "builtin"],
      ["kimi", "user"],
    ])
    expect(lines[0]!.matches).toBe("z-ai/glm-*, *glm-5*")
  })

  test("says what a profile sets and marks the guessed fields", () => {
    const glm = profileSets(modelsView.profiles.rows[0]!)

    expect(glm.find((item) => item.key === "temperature")).toEqual({ key: "temperature", value: "0.6", guess: true })
    expect(glm.find((item) => item.key === "editFormat")).toEqual({ key: "editFormat", value: "edit", guess: false })
    expect(glm.find((item) => item.key === "prompt")?.guess).toBe(true)
    expect(glm.find((item) => item.key === "repair")).toEqual({ key: "repair", value: "1", guess: false })
  })

  test("a profile of the user's own has no guesses", () => {
    const kimi = profileSets(modelsView.profiles.rows[2]!)

    expect(kimi.map((item) => item.key)).toEqual(["maxTokens", "reasoningEffort"])
    expect(kimi.every((item) => !item.guess)).toBe(true)
  })

  test("a file that waits for approval comes with the command the user types, never one the page runs", () => {
    expect(trustLine(modelsView.profiles)).toEqual({ state: "unapproved", command: "/profiles trust 9f3c1a07b2d4e865" })
    expect(trustLine({ ...modelsView.profiles, projectTrust: "changed" }).command).toBe("/profiles trust 9f3c1a07b2d4e865")
  })

  test("an approved or absent file needs no command", () => {
    expect(trustLine({ ...modelsView.profiles, projectTrust: "trusted" }).command).toBeNull()
    expect(trustLine({ ...modelsView.profiles, projectTrust: "absent", projectCode: null }).command).toBeNull()
  })

  test("a file with no code to give has no command", () => {
    expect(trustLine({ ...modelsView.profiles, projectCode: null }).command).toBeNull()
  })
})
