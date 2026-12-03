import { describe, expect, test } from "bun:test"
import { ClaudeBilling } from "@opencode/core/plugin/provider/claude-agent/claude/billing"
import { ClaudeQueryOptions } from "@opencode/core/plugin/provider/claude-agent/claude/query-options"
import path from "node:path"

const login = { apiProvider: "firstParty", tokenSource: "claude.ai", subscriptionType: "max" } as const

describe("Claude billing", () => {
  test("Anthropic's own login with no key is the subscription", () => {
    expect(ClaudeBilling.of({ connection: {}, env: {}, account: login })).toBe("subscription")
  })

  test("is not known before the first login check, unless something already says API", () => {
    expect(ClaudeBilling.of({ connection: {}, env: {} })).toBeUndefined()
    expect(ClaudeBilling.of({ connection: {}, env: { ANTHROPIC_API_KEY: "k" } })).toBe("api")
  })

  test("a key, token or base URL in the shell or in the settings means an API account", () => {
    for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL"]) {
      expect(ClaudeBilling.of({ connection: {}, env: { [name]: "x" }, account: login }), `env ${name}`).toBe("api")
      expect(ClaudeBilling.of({ connection: { [name]: "x" }, env: {}, account: login }), `settings ${name}`).toBe("api")
    }
    // An empty variable is not set.
    expect(ClaudeBilling.of({ connection: {}, env: { ANTHROPIC_API_KEY: "" }, account: login })).toBe("subscription")
  })

  test("the login check can say API on its own: a key source, a cloud or gateway backend, a token from the shell", () => {
    expect(ClaudeBilling.of({ connection: {}, env: {}, account: { ...login, apiKeySource: "ANTHROPIC_API_KEY" } })).toBe(
      "api",
    )
    expect(ClaudeBilling.of({ connection: {}, env: {}, account: { apiProvider: "bedrock" } })).toBe("api")
    expect(ClaudeBilling.of({ connection: {}, env: {}, account: { apiProvider: "gateway" } })).toBe("api")
    expect(
      ClaudeBilling.of({ connection: {}, env: {}, account: { apiProvider: "firstParty", tokenSource: "ANTHROPIC_AUTH_TOKEN" } }),
    ).toBe("api")
  })
})

describe("molly's one account", () => {
  test("ignoredDirs lists what accountDirs leaves out", () => {
    const a = path.resolve("/accounts/a")
    const b = path.resolve("/accounts/b")
    const c = path.resolve("/accounts/c")
    expect(ClaudeQueryOptions.accountDirs([a, b, c])).toEqual([a])
    expect(ClaudeQueryOptions.ignoredDirs([a, b, c])).toEqual([b, c])
    expect(ClaudeQueryOptions.ignoredDirs(a)).toEqual([])
    expect(ClaudeQueryOptions.ignoredDirs(undefined)).toEqual([])
  })
})
