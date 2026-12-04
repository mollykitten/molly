import type { QuietNav } from "../shell/model"
import type { Environment, List, Presets } from "./client"
import type { ModelChoice } from "./view"

// Sample content for Settings → Environments: the Lab renders the real components on it and the view-model tests read the
// same objects. Invented paths and names.

export const environment = (input: Partial<Environment> & Pick<Environment, "id" | "name">): Environment => ({
  createdAt: 1_700_000_000_000,
  lastUsedAt: 1_700_000_000_000,
  target: { kind: "local", cwd: "~/dev/sota-client", additionalFolders: [], folderSettings: {} },
  settings: { worktree: false },
  ...input,
})

export const sotaClient = environment({
  id: "env-sota",
  name: "Sota client",
  lastUsedAt: 1_700_000_900_000,
  target: {
    kind: "local",
    cwd: "~/dev/sota-client",
    additionalFolders: ["~/dev/kittencore", "~/dev/sing-box"],
    folderSettings: { "~/dev/kittencore": { worktree: true, branch: "main" } },
  },
  settings: { worktree: true, branch: "dev", model: { providerID: "anthropic", id: "claude-opus-5-5" }, variant: "high", agent: "molly" },
})

export const kittencore = environment({
  id: "env-kitten",
  name: "KittenCore",
  lastUsedAt: 1_700_000_500_000,
  target: { kind: "local", cwd: "~/dev/kittencore", additionalFolders: ["~/dev/sing-box"], folderSettings: {} },
})

export const docs = environment({
  id: "env-docs",
  name: "Docs",
  target: { kind: "local", cwd: "~/dev/molly-docs", additionalFolders: [], folderSettings: {} },
  settings: { worktree: true },
})

export const list: List = {
  environments: [sotaClient, kittencore, docs],
  local: { id: "local", name: "Local", settings: { worktree: false } },
  branchPrefix: "molly",
}

export const emptyList: List = { environments: [], local: list.local, branchPrefix: "molly" }

export const damagedList: List = {
  ...emptyList,
  error: "~/.molly/environments.json: Not valid JSON (Unexpected token } in JSON at position 214). Fix the file by hand first; nothing was changed.",
}

export const presets: Presets = {
  presets: [
    { key: "claude:work", name: "Work", cwd: "~/dev/sota-client", additionalFolders: ["~/dev/kittencore"], worktree: true, exists: true },
    { key: "claude:docs", name: "Docs site", cwd: "~/dev/molly-docs", additionalFolders: [], worktree: false, exists: true },
    {
      key: "claude:old",
      name: "Old prototype",
      cwd: "~/dev/prototype-2023",
      additionalFolders: [],
      worktree: false,
      exists: false,
      problem: "~/dev/prototype-2023 is not a folder on this machine.",
    },
  ],
  skipped: [{ name: "Cloud sandbox", reason: "Only presets that run on this machine can be imported." }],
}

export const models: readonly ModelChoice[] = [
  { value: "anthropic/claude-opus-5-5", label: "anthropic/claude-opus-5-5", variants: ["low", "high", "max"] },
  { value: "anthropic/claude-sonnet-5-5", label: "anthropic/claude-sonnet-5-5", variants: ["low", "high"] },
  { value: "claude-agent/sonnet", label: "claude-agent/sonnet", variants: [] },
  { value: "openrouter/z-ai/glm-5.3", label: "openrouter/z-ai/glm-5.3", variants: [] },
]

export const environmentsNav: QuietNav = {
  type: "settings",
  items: [
    { key: "appearance", label: "Appearance", active: false },
    { key: "models", label: "Models", active: false },
    { key: "environments", label: "Environments", active: true },
    { key: "providers", label: "Providers", active: false },
    { key: "safety", label: "Safety", active: false },
    { key: "bench", label: "Developer", active: false },
    { key: "bench", label: "Bench", active: false, indent: true },
    { key: "back", label: "Back to the app", active: false, back: true },
  ],
}
