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
}

export function claudeAgentDetails(metadata: Record<string, unknown> | undefined): ClaudeAgentDetails {
  const billing = metadata?.billing
  const dir = metadata?.configDir
  const ignored = metadata?.ignoredConfigDirs
  return {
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
