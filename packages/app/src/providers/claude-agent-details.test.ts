import { describe, expect, test } from "bun:test"
import { claudeAgentBadgeKey, claudeAgentDetails, claudeAgentEnvWarning, claudeAgentOneAccount } from "./claude-agent-details"

describe("Claude Agent row details", () => {
  test("claims the subscription only when the server says so", () => {
    expect(claudeAgentBadgeKey(claudeAgentDetails({ billing: "subscription" }))).toBe(
      "dialog.provider.claudeAgent.subscription",
    )
    expect(claudeAgentBadgeKey(claudeAgentDetails({ billing: "api" }))).toBe("dialog.provider.claudeAgent.apiKey")
  })

  test("says nothing about who pays while it is not known", () => {
    expect(claudeAgentBadgeKey(claudeAgentDetails(undefined))).toBeUndefined()
    expect(claudeAgentBadgeKey(claudeAgentDetails({}))).toBeUndefined()
    expect(claudeAgentBadgeKey(claudeAgentDetails({ billing: "free" }))).toBeUndefined()
  })

  test("the one-account note needs ignored folders and names the folder in use", () => {
    expect(claudeAgentOneAccount(claudeAgentDetails({ configDir: "/a", ignoredConfigDirs: 1 }))).toBe("/a")
    expect(claudeAgentOneAccount(claudeAgentDetails({ configDir: "/a" }))).toBeUndefined()
    expect(claudeAgentOneAccount(claudeAgentDetails({ ignoredConfigDirs: 2 }))).toBeUndefined()
    expect(claudeAgentDetails({ ignoredConfigDirs: "2", configDir: 3 })).toEqual({ ignoredConfigDirs: 0, envNames: [], envUsed: false })
  })
})

describe("the warning about the shell's Anthropic settings", () => {
  test("none when the shell sets none, whatever else is known", () => {
    expect(claudeAgentEnvWarning(claudeAgentDetails({ billing: "subscription" }))).toBeUndefined()
    expect(claudeAgentEnvWarning(claudeAgentDetails({ envNames: [] }))).toBeUndefined()
  })

  test("names them; says they are not used by default, and that the subscription is off when the option passes them on", () => {
    const names = ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"]
    expect(claudeAgentEnvWarning(claudeAgentDetails({ envNames: names }))).toEqual({
      key: "dialog.provider.claudeAgent.envIgnored",
      names: "ANTHROPIC_API_KEY / ANTHROPIC_BASE_URL",
    })
    expect(claudeAgentEnvWarning(claudeAgentDetails({ envNames: names, envUsed: true }))?.key).toBe("dialog.provider.claudeAgent.envUsed")
  })

  test("a malformed list is read as none", () => {
    expect(claudeAgentDetails({ envNames: "ANTHROPIC_API_KEY" }).envNames).toEqual([])
    expect(claudeAgentDetails({ envNames: [1, "", "ANTHROPIC_BASE_URL"] }).envNames).toEqual(["ANTHROPIC_BASE_URL"])
  })
})
