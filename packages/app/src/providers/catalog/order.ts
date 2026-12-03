// One order for every list that ranks providers: the Popular sections in Settings and the connect dialog, and
// the model pickers.
// molly: OpenCode's own hosted service (Zen), its paid plan (Go) and the Console providers are not offered for connecting.
// One already connected is still listed, so it can be disconnected.
export const offeredProvider = (id: string) => id !== "opencode" && id !== "opencode-go" && !id.startsWith("console")

export const popularProviders = [
  "opencode-go",
  "opencode",
  "google-ai-plan",
  "openai",
  "anthropic",
  "claude-agent",
  "github-copilot",
  "google",
  "openrouter",
  "vercel",
]
