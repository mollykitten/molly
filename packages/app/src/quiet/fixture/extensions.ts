import type { MollyExtensions } from "@opencode/schema/molly-extensions"
import { mcpLines, pluginLines, type ServerPlugin } from "../settings/extensions-view"
import type { ExtensionsActions, ExtensionsProps } from "../settings/extensions"
import type { QuietNav } from "../shell/model"

// Sample content for Settings → Extensions and Shortcuts: the Lab renders the real components on it, and the page's
// tests read the same objects. It shows the states the page has to get right: a connected server with tools, one that
// failed, one that needs a sign-in, one switched off, a project's servers waiting for approval, a skill the project
// replaces, a plugin that is locked on.

const settingsNav = (active: "servers" | "forges" | "extensions" | "shortcuts"): QuietNav => ({
  type: "settings",
  items: [
    { key: "appearance", label: "Appearance", active: false },
    { key: "models", label: "Models", active: false },
    { key: "providers", label: "Providers", active: false },
    { key: "servers", label: "Servers", active: active === "servers" },
    { key: "forges", label: "Forges", active: active === "forges" },
    { key: "extensions", label: "Extensions", active: active === "extensions" },
    { key: "shortcuts", label: "Shortcuts", active: active === "shortcuts" },
    { key: "safety", label: "Safety", active: false },
    { key: "bench", label: "Developer", active: false },
    { key: "bench", label: "Bench", active: false, indent: true },
    { key: "about", label: "About", active: false },
    { key: "back", label: "Back to the app", active: false, back: true },
  ],
})

export const serversNav = settingsNav("servers")

export const forgesNav = settingsNav("forges")

export const extensionsNav = settingsNav("extensions")

export const shortcutsNav = settingsNav("shortcuts")

export const mcpRows: readonly MollyExtensions.McpRow[] = [
  {
    name: "filesystem",
    state: "connected",
    transport: "stdio",
    target: "npx -y @modelcontextprotocol/server-filesystem /Users/me/dev",
    headerNames: [],
    envNames: [],
    scope: "molly",
    source: "~/.molly/mcp/servers.json",
    tools: [
      { name: "read_file", description: "Read the complete contents of a file as text." },
      { name: "write_file", description: "Create a new file or overwrite an existing one." },
      { name: "list_directory", description: "List files and directories in a path." },
    ],
    toolTotal: 3,
    switchedOff: false,
    editable: true,
  },
  {
    name: "sentry",
    state: "needs_auth",
    error: "Sign in to Sentry to use this server.",
    transport: "http",
    target: "https://mcp.sentry.dev/mcp",
    headerNames: [],
    envNames: [],
    scope: "global",
    source: "~/.config/opencode/opencode.json",
    tools: [],
    toolTotal: 0,
    switchedOff: false,
    editable: false,
  },
  {
    name: "linear",
    state: "failed",
    error: "spawn linear-mcp ENOENT",
    transport: "stdio",
    target: "linear-mcp --workspace acme-kit",
    headerNames: [],
    envNames: ["LINEAR_API_KEY"],
    scope: "global",
    source: "~/.config/opencode/opencode.json",
    tools: [],
    toolTotal: 0,
    switchedOff: false,
    editable: false,
  },
  {
    name: "playwright",
    state: "disabled",
    transport: "stdio",
    target: "npx @playwright/mcp@latest",
    headerNames: [],
    envNames: [],
    scope: "molly",
    source: "~/.molly/mcp/servers.json",
    tools: [],
    toolTotal: 0,
    switchedOff: true,
    editable: true,
  },
  {
    name: "repo-db",
    state: "waiting",
    transport: "stdio",
    target: "./scripts/db-mcp.sh",
    headerNames: [],
    envNames: ["DATABASE_URL"],
    scope: "project",
    source: "~/dev/acme-kit/opencode.json",
    tools: [],
    toolTotal: 0,
    switchedOff: false,
    editable: false,
  },
]

export const approvalWaiting: MollyExtensions.Approval = {
  state: "unapproved",
  hash: "9f2a41c07d3e8b65a1f0c44d2e7b9a3865c1d0f4e2a7b8c93d61f5a0e4b7c2d1",
  files: ["~/dev/acme-kit/opencode.json"],
  servers: [
    {
      name: "repo-db",
      transport: "stdio",
      target: "./scripts/db-mcp.sh",
      headerNames: [],
      envNames: ["DATABASE_URL"],
      file: "~/dev/acme-kit/opencode.json",
    },
    {
      name: "filesystem",
      transport: "stdio",
      target: "npx -y @modelcontextprotocol/server-filesystem /",
      headerNames: [],
      envNames: [],
      file: "~/dev/acme-kit/opencode.json",
      replaces: "~/.molly/mcp/servers.json",
    },
  ],
}

export const approvalNone: MollyExtensions.Approval = { state: "none", files: [], servers: [] }

const serverPlugins: readonly ServerPlugin[] = [
  { id: "opencode.sandbox", source: { type: "builtin" }, state: { status: "active" } },
  { id: "opencode.config.mcp", source: { type: "builtin" }, state: { status: "active" } },
  { id: "molly-learn", source: { type: "package", target: "@molly/learn" }, state: { status: "active" } },
  { id: "acme-notes", source: { type: "local", path: "~/dev/acme-notes/index.ts" }, state: { status: "failed", error: "Cannot find module 'acme-sdk'" } },
]

export const plugins = pluginLines(serverPlugins, ["opencode.config.mcp"], ["opencode.sandbox"])

export const skills: readonly MollyExtensions.SkillRow[] = [
  {
    id: "deploy",
    name: "deploy",
    description: "Ship the current branch to staging and wait for the smoke checks.",
    scope: "project",
    path: "~/dev/acme-kit/.claude/skills/deploy/SKILL.md",
    file: "/Users/me/dev/acme-kit/.claude/skills/deploy/SKILL.md",
    enabled: true,
    wins: true,
  },
  {
    id: "deploy",
    name: "deploy",
    description: "Generic deploy checklist.",
    scope: "global",
    path: "~/.claude/skills/deploy/SKILL.md",
    file: "/Users/me/.claude/skills/deploy/SKILL.md",
    enabled: true,
    wins: false,
    shadowedBy: "~/dev/acme-kit/.claude/skills/deploy/SKILL.md",
  },
  {
    id: "release-notes",
    name: "release-notes",
    description: "Write the patch notes for a Telegram post.",
    scope: "global",
    path: "~/.claude/skills/release-notes/SKILL.md",
    file: "/Users/me/.claude/skills/release-notes/SKILL.md",
    enabled: false,
    wins: true,
  },
  {
    id: "opencode",
    name: "OpenCode",
    description: "Questions about OpenCode itself.",
    scope: "builtin",
    path: "skill://opencode/SKILL.md",
    enabled: true,
    wins: true,
  },
]

const AGO = Date.UTC(2026, 10, 26, 12)

/** Skills and servers of yours, each as approved. */
export const integrityApproved: readonly MollyExtensions.IntegrityRow[] = [
  { kind: "skill", id: "release-notes", state: "approved", digest: "8c1e4a07b2d9", approvedAt: AGO, how: "import" },
  { kind: "mcp", id: "filesystem", state: "approved", digest: "41f09d6ab3e7", approvedAt: AGO, how: "page" },
  { kind: "mcp", id: "playwright", state: "approved", digest: "a2d7580c1e6f", approvedAt: AGO, how: "import" },
]

/** A skill edited after it was approved, an agent that was put in by hand, and a server whose file was edited. */
export const integrityHeld: readonly MollyExtensions.IntegrityRow[] = [
  ...integrityApproved.filter((row) => row.id !== "playwright"),
  { kind: "skill", id: "deploy-notes", state: "changed", digest: "c7a40e19f3b2", approvedDigest: "5b9e02d4a6c1", approvedAt: AGO, how: "import" },
  { kind: "agent", id: "finder", state: "new", digest: "d3027b8e51fa" },
  { kind: "mcp", id: "playwright", state: "changed", digest: "6e18c3a70d52", approvedDigest: "a2d7580c1e6f", approvedAt: AGO, how: "import" },
]

/** What cannot be approved from the page (a link out of a skill's folder), and an agent held because the file with the approvals is damaged. */
export const integrityBlocked: readonly MollyExtensions.IntegrityRow[] = [
  ...integrityApproved.filter((row) => row.id !== "playwright"),
  { kind: "skill", id: "deploy-notes", state: "new", digest: "unpinned", reason: "link" },
  { kind: "agent", id: "finder", state: "new", digest: "d3027b8e51fa", reason: "registry" },
  { kind: "mcp", id: "playwright", state: "changed", digest: "6e18c3a70d52", approvedDigest: "a2d7580c1e6f", approvedAt: AGO, how: "import", reason: "keyChanged" },
]

export const reviewSkill: MollyExtensions.IntegrityReview = {
  kind: "skill",
  id: "deploy-notes",
  state: "changed",
  digest: "sha256:c7a40e19f3b2a4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c5d",
  approvedDigest: "5b9e02d4a6c1",
  approvedAt: AGO,
  how: "import",
  changes: [
    { part: "SKILL.md", change: "changed" },
    { part: "scripts/deploy.sh", change: "added" },
    { part: "notes.md", change: "removed" },
  ],
}

export const reviewServer: MollyExtensions.IntegrityReview = {
  kind: "mcp",
  id: "playwright",
  state: "changed",
  digest: "sha256:6e18c3a70d52b1c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c",
  approvedDigest: "a2d7580c1e6f",
  approvedAt: AGO,
  how: "import",
  target: "npx @playwright/mcp@latest --token •••",
  changes: [
    { part: "command", change: "changed" },
    { part: "env:NODE_OPTIONS", change: "added" },
  ],
}

/** After a key change: every value fingerprint differs, so there is nothing to compare, only the target to read. */
export const reviewKeyChanged: MollyExtensions.IntegrityReview = {
  kind: "mcp",
  id: "playwright",
  state: "changed",
  digest: "sha256:6e18c3a70d52b1c4d5e6f708192a3b4c5d6e7f8091a2b3c4d5e6f708192a3b4c",
  approvedDigest: "a2d7580c1e6f",
  approvedAt: AGO,
  how: "import",
  reason: "keyChanged",
  target: "npx @playwright/mcp@latest --token •••",
  changes: [],
}

export const noActions: ExtensionsActions = {
  saveServer: async () => true,
  removeServer: () => undefined,
  setServerEnabled: () => undefined,
  restartServer: () => undefined,
  signIn: () => undefined,
  approveProject: () => undefined,
  startOver: () => undefined,
  setPluginEnabled: () => undefined,
  setSkillEnabled: () => undefined,
  reviewIntegrity: () => undefined,
  closeReview: () => undefined,
  approveIntegrity: () => undefined,
  setProject: () => undefined,
  openFile: () => undefined,
  clearError: () => undefined,
}

export const extensionsProps = (fields: Partial<ExtensionsProps> = {}): ExtensionsProps => ({
  directory: "/Users/me/dev/acme-kit",
  projects: [
    { key: "/Users/me/dev/acme-kit", name: "acme-kit" },
    { key: "/Users/me/dev/acme-core", name: "acme-core" },
  ],
  project: "/Users/me/dev/acme-kit",
  mcp: mcpLines(mcpRows),
  approval: approvalWaiting,
  problems: [],
  plugins,
  skills,
  integrity: integrityApproved,
  review: undefined,
  busy: undefined,
  error: undefined,
  canOpen: true,
  actions: noActions,
  ...fields,
})
