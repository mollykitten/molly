import type { MollyModels } from "@opencode/schema/molly-models"
import type { ClaudeAgent, ModelOption } from "../settings/models-view"
import type { QuietNav } from "../shell/model"

// Sample content for Settings → Models: the Lab renders the real components on it, and the view-model tests read the same
// objects. It shows the states the page has to get right: a role from the project's config, one from the user's, a
// default and an inherited model, the advisor with no model, a cap a project lowered, an unapproved profile file.

export const modelsNav: QuietNav = {
  type: "settings",
  items: [
    { key: "appearance", label: "Appearance", active: false },
    { key: "models", label: "Models", active: true },
    { key: "providers", label: "Providers", active: false },
    { key: "safety", label: "Safety", active: false },
    { key: "bench", label: "Developer", active: false },
    { key: "bench", label: "Bench", active: false, indent: true },
    { key: "back", label: "Back to the app", active: false, back: true },
  ],
}

export const connectedModels: readonly ModelOption[] = [
  { value: "anthropic/claude-opus-5-5", label: "anthropic/claude-opus-5-5" },
  { value: "anthropic/claude-sonnet-5-5", label: "anthropic/claude-sonnet-5-5" },
  { value: "anthropic/claude-haiku-5-5", label: "anthropic/claude-haiku-5-5" },
  { value: "claude-agent/haiku", label: "claude-agent/haiku" },
  { value: "claude-agent/sonnet", label: "claude-agent/sonnet" },
  { value: "claude-agent/opus", label: "claude-agent/opus" },
  { value: "openrouter/google/gemini-flash", label: "openrouter/google/gemini-flash" },
  { value: "openrouter/z-ai/glm-5.3", label: "openrouter/z-ai/glm-5.3" },
  { value: "openrouter/moonshotai/kimi-k3.1-pro", label: "openrouter/moonshotai/kimi-k3.1-pro" },
]

export const claudeSubscription: ClaudeAgent = { connected: true, signedIn: true, billing: "subscription" }

export const claudeApi: ClaudeAgent = { connected: true, signedIn: true, billing: "api" }

export const claudeSignedOut: ClaudeAgent = { connected: true, signedIn: false, billing: null }

export const claudeAbsent: ClaudeAgent = { connected: false, signedIn: false, billing: null }

const role = (
  id: string,
  kind: MollyModels.Role["kind"],
  slot: MollyModels.Role["slot"],
  rest: Partial<MollyModels.Role> = {},
): MollyModels.Role => ({
  id,
  kind,
  slot,
  model: null,
  source: "inherited",
  global: null,
  project: null,
  available: true,
  ...rest,
})

export const modelsView: MollyModels.View = {
  directory: "/Users/me/dev/sota-client",
  roles: [
    role("molly", "brain", null, { model: null, source: "inherited" }),
    role("scout", "role", "fast", { model: "claude-agent/haiku", source: "config", global: "claude-agent/haiku" }),
    role("researcher", "role", "fast", { model: "anthropic/claude-haiku-5-5", source: "default" }),
    role("implementer", "role", "standard", {
      model: "openrouter/z-ai/glm-5.3",
      source: "config",
      global: "anthropic/claude-sonnet-5-5",
      project: "openrouter/z-ai/glm-5.3",
    }),
    role("verifier", "role", "standard", { model: "anthropic/claude-sonnet-5-5", source: "default" }),
    role("code-reviewer", "role", "standard", { model: null, source: "inherited" }),
    role("advisor", "advisor", "advisor", {
      model: "openrouter/moonshotai/kimi-k3.1-pro",
      source: "default",
    }),
  ],
  slots: [
    {
      slot: "fast",
      defaults: ["anthropic/claude-haiku-5-5"],
      override: null,
      effective: "anthropic/claude-haiku-5-5",
    },
    {
      slot: "standard",
      defaults: ["anthropic/claude-sonnet-5-5"],
      override: "claude-agent/sonnet",
      effective: "claude-agent/sonnet",
    },
    {
      slot: "advisor",
      defaults: [
        "openrouter/moonshotai/kimi-k3.1-pro",
        "moonshotai/kimi-k3.1-pro",
        "lutheos/kimi-k3.1-pro-abliterated",
      ],
      override: null,
      effective: "openrouter/moonshotai/kimi-k3.1-pro",
    },
    // No role asks for it: the sandbox's reviewer in Auto mode uses it, and it follows the fast slot until a model is picked.
    {
      slot: "autoReviewer",
      defaults: ["anthropic/claude-haiku-5-5"],
      override: null,
      effective: "anthropic/claude-haiku-5-5",
    },
  ],
  routing: {
    cheap: "openrouter/google/gemini-flash",
    cheapEffective: "openrouter/google/gemini-flash",
    escalation: { model: "anthropic/claude-opus-5-5", judgeFailures: 2, toolFailures: 5, auto: false },
  },
  caps: [
    { scope: "session", global: 5, project: null, effective: 5, spent: null },
    { scope: "day", global: 20, project: 8, effective: 8, spent: 3.42 },
    { scope: "month", global: 150, project: null, effective: 150, spent: 61.9 },
  ],
  profiles: {
    enabled: true,
    rows: [
      {
        id: "glm",
        label: "GLM",
        source: "builtin",
        match: ["z-ai/glm-*", "*glm-5*"],
        temperature: 0.6,
        topP: null,
        topK: null,
        maxTokens: null,
        reasoningEffort: null,
        editFormat: "edit",
        hideTools: [],
        hasPrompt: true,
        repairRules: 1,
        guesses: ["options", "prompt"],
      },
      {
        id: "deepseek",
        label: "DeepSeek",
        source: "builtin",
        match: ["deepseek/*"],
        temperature: 0.3,
        topP: 0.95,
        topK: null,
        maxTokens: 8192,
        reasoningEffort: null,
        editFormat: "patch",
        hideTools: ["update_plan"],
        hasPrompt: true,
        repairRules: 2,
        guesses: ["options", "editFormat", "prompt"],
      },
      {
        id: "kimi",
        label: "Kimi",
        source: "user",
        match: ["moonshotai/kimi-*"],
        temperature: null,
        topP: null,
        topK: null,
        maxTokens: 16384,
        reasoningEffort: "high",
        editFormat: null,
        hideTools: [],
        hasPrompt: false,
        repairRules: 0,
        guesses: [],
      },
    ],
    projectTrust: "unapproved",
    projectCode: "9f3c1a07b2d4e865",
    warnings: [],
  },
  files: {
    home: "/Users/me",
    globalConfig: "/Users/me/.config/molly/opencode.jsonc",
    projectConfig: "/Users/me/dev/sota-client/opencode.jsonc",
    routing: "/Users/me/.molly/routing/settings.json",
    slots: "/Users/me/.molly/team/slots.json",
    profiles: "/Users/me/.molly/profiles.json",
    projectProfiles: "/Users/me/dev/sota-client/.molly/profiles.json",
  },
  setup: { provider: "openrouter", hint: null },
  warnings: [],
}

/** What the server sends while OpenRouter is not connected, by where the models come from instead. */
export const modelsViewSetup = (provider: "claude-agent" | "other" | "none"): MollyModels.View => ({
  ...modelsView,
  setup: { provider, hint: provider === "none" ? "Connect OpenRouter (or any provider) in Settings → Providers, and Molly picks its models." : null },
})

/** The same view with the Claude Agent provider not offered and the advisor without a model. */
export const modelsViewNoAdvisor: MollyModels.View = {
  ...modelsView,
  roles: modelsView.roles.map((item) =>
    item.id === "advisor" ? { ...item, model: null, source: "none", available: false } : item,
  ),
  slots: modelsView.slots.map((item) => {
    if (item.slot === "advisor") return { ...item, effective: null }

    if (item.slot === "standard") return { ...item, override: null, effective: "anthropic/claude-sonnet-5-5" }

    return item
  }),
}
