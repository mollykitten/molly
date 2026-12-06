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
  /** `CLAUDE_CODE_OAUTH_TOKEN` is set in the shell and is not used. */
  readonly envOauthIgnored: boolean
  /** Names a project's own config set for Claude Agent that the server did not read. */
  readonly projectIgnored: readonly string[]
}

export function claudeAgentDetails(metadata: Record<string, unknown> | undefined): ClaudeAgentDetails {
  const billing = metadata?.billing
  const dir = metadata?.configDir
  const ignored = metadata?.ignoredConfigDirs
  const names = metadata?.envNames
  const project = metadata?.projectIgnored
  return {
    envNames: Array.isArray(names) ? names.filter((name): name is string => typeof name === "string" && name !== "") : [],
    envUsed: metadata?.envUsed === true,
    envOauthIgnored: metadata?.envOauthIgnored === true,
    projectIgnored: Array.isArray(project) ? project.filter((name): name is string => typeof name === "string" && name !== "") : [],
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

export type ClaudeAgentWarning = {
  readonly key:
    | "dialog.provider.claudeAgent.envUsed"
    | "dialog.provider.claudeAgent.envIgnored"
    | "dialog.provider.claudeAgent.envOauth"
    | "dialog.provider.claudeAgent.projectIgnored"
  readonly names: string
}

/**
 * The warnings about what reaches Claude Agent from outside Molly's own settings, in the order they are shown: the shell's
 * Anthropic settings (passed on or not, which decides the text), a setup-token in the shell (never used), and settings a
 * project's config tried to set (never read). Names only, never values.
 */
export function claudeAgentWarnings(details: ClaudeAgentDetails): readonly ClaudeAgentWarning[] {
  const warnings: ClaudeAgentWarning[] = []

  if (details.envNames.length > 0) {
    warnings.push({
      key: details.envUsed ? "dialog.provider.claudeAgent.envUsed" : "dialog.provider.claudeAgent.envIgnored",
      names: details.envNames.join(" / "),
    })
  }

  if (details.envOauthIgnored) warnings.push({ key: "dialog.provider.claudeAgent.envOauth", names: "CLAUDE_CODE_OAUTH_TOKEN" })

  if (details.projectIgnored.length > 0) {
    warnings.push({ key: "dialog.provider.claudeAgent.projectIgnored", names: details.projectIgnored.join(" / ") })
  }

  return warnings
}
