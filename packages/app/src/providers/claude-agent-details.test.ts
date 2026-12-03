import { describe, expect, test } from "bun:test"
import { claudeAgentBadgeKey, claudeAgentDetails, claudeAgentOneAccount } from "./claude-agent-details"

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
    expect(claudeAgentDetails({ ignoredConfigDirs: "2", configDir: 3 })).toEqual({ ignoredConfigDirs: 0 })
  })
})
