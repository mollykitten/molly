import type { Item, Report, Scan } from "./client"
import type { ClaudeImportDeps } from "./driver"
import type { Phase } from "./machine"
import { NOTHING, toggle, setAction, type Selection } from "./view"

// Sample content for Settings → Import from Claude Code: the Lab renders the real components on it and the tests read the
// same objects. Invented names and paths. A server's secrets are never in an item (only their names), and nothing here
// looks like a value.

const item = (input: Partial<Item> & Pick<Item, "key" | "kind" | "name" | "source">): Item => ({
  hash: `hash-${input.key}`,
  preview: "",
  size: 600,
  conflict: "none",
  notes: [],
  secrets: [],
  ...input,
})

const DAY = 24 * 60 * 60 * 1000

const AGO = Date.now() - 9 * DAY

export const instructions = item({
  key: "instructions",
  kind: "instructions",
  name: "CLAUDE.md",
  source: "~/.claude/CLAUDE.md",
  size: 2310,
  conflict: "changed",
  importedAt: AGO,
  preview: [
    "# How I work",
    "",
    "Answer in the language of the question. Keep replies short; show the diff, not the story.",
    "Run the formatter before you say a change is done. Never push to dev without being asked.",
    "When a test fails twice, stop and say what you tried.",
  ].join("\n"),
})

export const reviewer = item({
  key: "agent:reviewer.md",
  kind: "agent",
  name: "reviewer",
  source: "~/.claude/agents/reviewer.md",
  size: 1480,
  digest: "5d02b6a1e8c4",
  preview: "Review the diff against the project's rules. Report bugs and broken conventions with file and line; do not edit code.",
  model: { claude: "sonnet", mapped: "anthropic/claude-sonnet-5-5", note: "Sonnet is the Sonnet of your Anthropic provider." },
})

export const scout = item({
  key: "agent:scout.md",
  kind: "agent",
  name: "scout",
  source: "~/.claude/agents/scout.md",
  size: 920,
  conflict: "builtin",
  preview: "Find where things are in the repository and report file and line. Read only; draw no conclusions about design.",
  model: { claude: "haiku", mapped: "anthropic/claude-haiku-5-5", note: "Haiku is the Haiku of your Anthropic provider." },
  notes: ["Its tool list is applied as permission rules (what it leaves out is denied)."],
})

export const releaseNotes = item({
  key: "agent:release-notes.md",
  kind: "agent",
  name: "release-notes",
  source: "~/.claude/agents/release-notes.md",
  size: 2140,
  conflict: "exists",
  preview: "Write the changelog entry for the range between two tags. Group by what the user sees, not by commit.",
  model: { claude: "inherit", note: "It inherits the model of the session it runs in, as it does in Claude Code." },
})

export const triage = item({
  key: "agent:triage.md",
  kind: "agent",
  name: "triage",
  source: "~/.claude/agents/triage.md",
  size: 770,
  conflict: "same",
  preview: "Sort new reports by product and severity. Ask for the log when a report has none.",
  model: { claude: "sonnet", mapped: "anthropic/claude-sonnet-5-5", note: "Sonnet is the Sonnet of your Anthropic provider." },
})

export const commitStyle = item({
  key: "skill:user:commit-style",
  kind: "skill",
  name: "commit-style",
  source: "~/.claude/skills/commit-style",
  size: 3320,
  digest: "8c1e4a07b2d9",
  files: 2,
  preview: "How commit messages are written in these repositories: type and scope, a lowercase imperative summary, the why in the body.",
})

export const deploy = item({
  key: "skill:acme-kit-tools:deploy",
  kind: "skill",
  name: "deploy",
  source: "~/.claude/plugins/acme-kit-tools/skills/deploy",
  size: 9840,
  digest: "c7a40e19f3b2",
  files: 5,
  preview: "Ship the server: bump the version, build the image, roll it out one region at a time and watch the error rate.",
  notes: ["Two of its files are scripts. They are copied, and nothing runs them unless an agent chooses to."],
})

export const pdfNotes = item({
  key: "skill:user:pdf-notes",
  kind: "skill",
  name: "pdf-notes",
  source: "~/.claude/skills/pdf-notes",
  size: 1650,
  files: 1,
  conflict: "changed",
  importedAt: AGO,
  preview: "Turn a PDF into short notes with the page of every claim.",
})

export const filesystem = item({
  key: "mcp:claude-code:filesystem",
  kind: "mcp",
  name: "filesystem",
  source: "~/.claude.json",
  size: 180,
  digest: "41f09d6ab3e7",
  preview: "stdio\nnpx -y @modelcontextprotocol/server-filesystem ~/dev",
})

export const linear = item({
  key: "mcp:claude-code:tracker",
  kind: "mcp",
  name: "tracker",
  source: "~/.claude.json",
  size: 240,
  digest: "a2d7580c1e6f",
  preview: "http\nhttps://mcp.tracker.example/sse\nheader Authorization (hidden)",
  secrets: ["Authorization"],
})

export const postgres = item({
  key: "mcp:project:~/dev/acme-kit-server:postgres",
  kind: "mcp",
  name: "postgres",
  source: "~/.claude.json, project ~/dev/acme-kit-server",
  size: 260,
  preview: "stdio\nnpx -y @modelcontextprotocol/server-postgres\nenv DATABASE_URL, SSL_MODE (hidden)",
  secrets: ["DATABASE_URL", "SSL_MODE"],
  project: { directory: "~/dev/acme-kit-server", exists: true },
})

export const bridge = item({
  key: "mcp:project:~/dev/prototype-2023:legacy-bridge",
  kind: "mcp",
  name: "legacy-bridge",
  source: "~/.claude.json, project ~/dev/prototype-2023",
  size: 210,
  preview: "stdio\n~/dev/prototype-2023/bin/bridge --stdio",
  project: { directory: "~/dev/prototype-2023", exists: false },
  blocked: "It runs a program that lives in a folder this machine does not have.",
})

export const scan: Scan = {
  items: [instructions, reviewer, scout, releaseNotes, triage, commitStyle, deploy, pdfNotes, filesystem, linear, postgres, bridge],
  problems: [{ source: "~/.claude/settings.json", message: "It is not valid JSON, so the plugins it turns on were skipped." }],
  scanned: ["instructions", "agent", "skill", "mcp"],
}

export const emptyScan: Scan = { items: [], problems: [], scanned: ["instructions", "agent", "skill", "mcp"] }

/** What was ticked, as the person would have done it with the mouse: through the same functions the screen calls. */
export const ticked = (...picks: (Item | [Item, "replace" | "keep-both"])[]): Selection =>
  picks.reduce<Selection>((selection, pick) => {
    const [target, action] = Array.isArray(pick) ? pick : [pick, undefined]
    const next = toggle(selection, target)

    return action ? setAction(next, target, action) : next
  }, NOTHING)

export const ready = (selection: Selection = NOTHING, source: Scan = scan): Phase => ({
  type: "ready",
  attempt: 1,
  scan: source,
  selection,
})

export const report: Report = {
  imported: [
    { key: reviewer.key, kind: "agent", name: "reviewer", action: "import", into: "Agents, reviewer", notes: [] },
    {
      key: scout.key,
      kind: "agent",
      name: "scout",
      action: "keep-both",
      into: "Agents, scout-2 (the built-in scout is untouched)",
      notes: ["The tools list did not carry over: it gets the tools of its role."],
    },
    { key: deploy.key, kind: "skill", name: "deploy", action: "import", into: "Skills, deploy", notes: ["Two scripts were copied with it. Nothing runs them by itself."] },
    {
      key: linear.key,
      kind: "mcp",
      name: "tracker",
      action: "import",
      into: "Extensions, MCP servers, tracker",
      notes: ["The Authorization header was not copied. Add it in Extensions before the server can connect."],
    },
    { key: postgres.key, kind: "mcp", name: "postgres", action: "import", into: "Project ~/dev/acme-kit-server, MCP servers", notes: ["It runs only after you approve that project's servers."] },
  ],
  skipped: [
    {
      key: pdfNotes.key,
      kind: "skill",
      name: "pdf-notes",
      reason: "The file changed after the list was read. Scan again to see the new version.",
    },
  ],
}

/** The server on a memory: a scan that answers after a moment, an apply that copies what was ticked and says what it did. */
export function fakeDeps(over: Partial<ClaudeImportDeps> = {}): ClaudeImportDeps {
  const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 450))

  return {
    scan: async () => {
      await pause()

      return scan
    },
    apply: async (choices) => {
      await pause()

      const byKey = new Map(scan.items.map((entry) => [entry.key, entry] as const))

      const imported = choices.flatMap((choice) => {
        const entry = byKey.get(choice.key)

        return entry
          ? [{ key: entry.key, kind: entry.kind, name: entry.name, action: choice.action, into: `${entry.kind}, ${entry.name}`, notes: [...entry.notes] }]
          : []
      })

      return { imported, skipped: [] }
    },
    presets: async () => {
      await pause()

      return { presets: [], skipped: [] }
    },
    importPresets: async () => ({ imported: [], skipped: [] }),
    ...over,
  }
}
