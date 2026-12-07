// One order for every list that ranks providers: the Popular sections in Settings and the connect dialog, and
// the model pickers.
// molly: OpenCode's own hosted service (Zen), its paid plan (Go) and the Console providers are not offered for connecting.
// One already connected is still listed, so it can be disconnected.
export const offeredProvider = (id: string) => id !== "opencode" && id !== "opencode-go" && !id.startsWith("console")

// OpenRouter is first: it is what Molly's built-in model defaults run on (`TeamModels.defaults`). Claude Agent, the Claude
// subscription, is an option a person connects, so it comes next, not first.
export const popularProviders = [
  "openrouter",
  "claude-agent",
  "opencode-go",
  "opencode",
  "google-ai-plan",
  "openai",
  "anthropic",
  "github-copilot",
  "google",
  "vercel",
  // molly: the hosted providers Molly ships (see `MollyHostedProviders` in core), after the defaults.
  "lutheos",
  "subq",
]

/** A short line about a provider Molly ships, under its name where a provider is connected. */
export const providerNoteKey = (id: string) => {
  if (id === "lutheos") return "dialog.provider.lutheos.note" as const

  if (id === "subq") return "dialog.provider.subq.note" as const
}
