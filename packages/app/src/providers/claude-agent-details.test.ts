import { describe, expect, test } from "bun:test"
import { claudeAgentBadgeKey, claudeAgentDetails, claudeAgentWarnings, claudeAgentOneAccount } from "./claude-agent-details"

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
    expect(claudeAgentDetails({ ignoredConfigDirs: "2", configDir: 3 })).toEqual({ ignoredConfigDirs: 0, envNames: [], envUsed: false, envOauthIgnored: false, projectIgnored: [] })
  })
})

describe("the warnings about what reaches Claude Agent from outside", () => {
  test("none when nothing is set, whatever else is known", () => {
    expect(claudeAgentWarnings(claudeAgentDetails({ billing: "subscription" }))).toEqual([])
    expect(claudeAgentWarnings(claudeAgentDetails({ envNames: [] }))).toEqual([])
  })

  test("names the shell's settings; ignored by default, and the subscription is off when the option passes them on", () => {
    const names = ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL"]
    expect(claudeAgentWarnings(claudeAgentDetails({ envNames: names }))).toEqual([
      { key: "dialog.provider.claudeAgent.envIgnored", names: "ANTHROPIC_API_KEY / ANTHROPIC_BASE_URL" },
    ])
    expect(claudeAgentWarnings(claudeAgentDetails({ envNames: names, envUsed: true }))[0]?.key).toBe("dialog.provider.claudeAgent.envUsed")
  })

  test("the setup-token and the project's settings are warned about on their own, in that order", () => {
    expect(claudeAgentWarnings(claudeAgentDetails({ envOauthIgnored: true, projectIgnored: ["baseURL", "headers"] }))).toEqual([
      { key: "dialog.provider.claudeAgent.envOauth", names: "CLAUDE_CODE_OAUTH_TOKEN" },
      { key: "dialog.provider.claudeAgent.projectIgnored", names: "baseURL / headers" },
    ])
  })

  test("a malformed list is read as none", () => {
    expect(claudeAgentDetails({ envNames: "ANTHROPIC_API_KEY", projectIgnored: 3 })).toMatchObject({ envNames: [], projectIgnored: [] })
    expect(claudeAgentDetails({ envNames: [1, "", "ANTHROPIC_BASE_URL"] }).envNames).toEqual(["ANTHROPIC_BASE_URL"])
  })
})
