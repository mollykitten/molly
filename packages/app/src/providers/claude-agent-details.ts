// molly: what the server says about the Claude Agent integration in its `metadata` (see ClaudeIntegration.details in core).
// The UI makes a claim about who pays only when the server knows, and says so when it is not the subscription.

export const CLAUDE_AGENT_ID = "claude-agent"

export type ClaudeAgentDetails = {
  /** Who pays: absent until the server knows. */
  readonly billing?: "subscription" | "api"
  /** The one Claude account folder molly uses; absent for the default login. */
  readonly configDir?: string
  /** How many further `configDir` folders are listed and not used. */
  readonly ignoredConfigDirs: number
  /** Anthropic settings the shell sets (names only): the key, token, base URL and cloud switches. */
  readonly envNames: readonly string[]
  /** The option `useEnvironment` is on, so those settings are passed to Claude. */
  readonly envUsed: boolean
}

export function claudeAgentDetails(metadata: Record<string, unknown> | undefined): ClaudeAgentDetails {
  const billing = metadata?.billing
  const dir = metadata?.configDir
  const ignored = metadata?.ignoredConfigDirs
  const names = metadata?.envNames
  return {
    envNames: Array.isArray(names) ? names.filter((name): name is string => typeof name === "string" && name !== "") : [],
    envUsed: metadata?.envUsed === true,
    ...(billing === "subscription" || billing === "api" ? { billing } : {}),
    ...(typeof dir === "string" && dir !== "" ? { configDir: dir } : {}),
    ignoredConfigDirs: typeof ignored === "number" && Number.isFinite(ignored) && ignored > 0 ? Math.floor(ignored) : 0,
  }
}

/** The label for the row: the subscription claim only when it is true, the API warning when it is not, else nothing. */
export function claudeAgentBadgeKey(details: ClaudeAgentDetails) {
  if (details.billing === "subscription") return "dialog.provider.claudeAgent.subscription" as const
  if (details.billing === "api") return "dialog.provider.claudeAgent.apiKey" as const
  return undefined
}

/** The note about the single account, only when a list of folders was set and some are ignored. */
export function claudeAgentOneAccount(details: ClaudeAgentDetails) {
  if (details.ignoredConfigDirs === 0) return undefined
  return details.configDir
}

/**
 * The warning about the shell's Anthropic settings: the key (and what the text says) depends on whether they reach Claude.
 * Passed on, the chats are billed to that key or gateway; left out (the default), Molly says it ignored them.
 */
export function claudeAgentEnvWarning(details: ClaudeAgentDetails) {
  if (details.envNames.length === 0) return undefined

  const names = details.envNames.join(" / ")

  return details.envUsed
    ? ({ key: "dialog.provider.claudeAgent.envUsed", names } as const)
    : ({ key: "dialog.provider.claudeAgent.envIgnored", names } as const)
}
