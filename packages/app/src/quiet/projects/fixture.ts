import type { QuietNav } from "../shell/model"
import type { Entry, List, Presets } from "./client"
import type { KnownProject, ModelChoice } from "./view"

// Sample content for Settings → Projects: the Lab renders the real components on it and the view-model tests read the same
// objects. Invented paths and names.

export const entry = (input: Partial<Entry> & Pick<Entry, "projectID" | "directory">): Entry => ({
  settings: { additionalFolders: [], folderSettings: {}, worktree: false },
  ...input,
})

export const acmeKit = entry({
  projectID: "prj-acme-kit",
  directory: "~/dev/acme-kit",
  name: "Acme kit",
  settings: {
    additionalFolders: ["~/dev/acme-core", "~/dev/acme-proxy"],
    folderSettings: { "~/dev/acme-core": { worktree: true, branch: "main" } },
    worktree: true,
    branch: "dev",
    model: { providerID: "anthropic", id: "claude-opus-5-5" },
    variant: "high",
  },
})

export const docs = entry({
  projectID: "prj-docs",
  directory: "~/dev/molly-docs",
  settings: { additionalFolders: [], folderSettings: {}, worktree: true },
})

export const list: List = {
  projects: [acmeKit, docs],
  defaults: { worktree: false },
  branchPrefix: "molly",
}

export const emptyList: List = { projects: [], defaults: { worktree: false }, branchPrefix: "molly" }

export const damagedList: List = {
  ...emptyList,
  error: "~/.molly/projects.json: Not valid JSON (Unexpected token } in JSON at position 214). Fix the file by hand first; nothing was changed.",
}

/** The projects the server knows, with settings or without. */
export const known: readonly KnownProject[] = [
  { projectID: "prj-acme-kit", directory: "~/dev/acme-kit", name: "Acme kit" },
  { projectID: "prj-docs", directory: "~/dev/molly-docs" },
  { projectID: "prj-notes", directory: "~/Documents/Notes" },
]

export const presets: Presets = {
  presets: [
    { key: "claude:work", name: "Work", cwd: "~/dev/acme-kit", additionalFolders: ["~/dev/acme-core"], worktree: true, exists: true, replaces: true },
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

export const projectsNav: QuietNav = {
  type: "settings",
  items: [
    { key: "appearance", label: "Appearance", active: false },
    { key: "models", label: "Models", active: false },
    { key: "projects", label: "Projects", active: true },
    { key: "providers", label: "Providers", active: false },
    { key: "safety", label: "Safety", active: false },
    { key: "bench", label: "Developer", active: false },
    { key: "bench", label: "Bench", active: false, indent: true },
    { key: "back", label: "Back to the app", active: false, back: true },
  ],
}