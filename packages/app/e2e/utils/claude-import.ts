import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { ClaudeModels } from "../../../core/src/plugin/molly/claude-import-models.ts"
import { ClaudeStore } from "../../../core/src/plugin/molly/claude-import-store.ts"
import type { MollyClaudeImport } from "@opencode/schema/molly-claude-import"
import { ExtensionsStore } from "../../../core/src/plugin/molly/extensions-store.ts"
import type { ExtensionsState } from "./extensions"

// A stand-in for the server's `molly.onboarding` and `molly.claude-import` RPCs that runs the REAL core code (the readers,
// the plan, the writes: `claude-import-store.ts`) on a made-up home and a temporary `$MOLLY_HOME`. So what a spec imports is
// what the server would import from the same files; only the registries (live agents, skills and servers) are not there.
// (The core files are imported by path: the app package does not depend on core, and this is test code.)
// The real server end to end is `quiet-fidelity/real-onboarding.mjs`.

/** The agents Molly ships; an import of the same name is a conflict. */
export const BUILT_IN_AGENTS = ["molly", "scout", "researcher", "implementer", "verifier", "code-reviewer", "advisor", "design"]

const write = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}

/** A made-up home with a Claude Code setup in it: CLAUDE.md, two agents, a skill with a note, and servers. */
export function claudeFixture() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-e2e-onboarding-")))
  const home = path.join(root, "home")
  const mollyHome = path.join(root, "molly-home")
  const claude = (name: string) => path.join(home, ".claude", name)
  write(claude("CLAUDE.md"), "# My rules\nBe brief. Answer in the language of the question.\n")
  write(claude("agents/finder.md"), "---\nname: finder\ndescription: Finds where things are.\ntools: Read, Grep\nmodel: haiku\n---\nFind things and report file and line.\n")
  write(claude("agents/checker.md"), "---\nname: checker\ndescription: Checks a change.\nmodel: sonnet\n---\nCheck the change against the rules.\n")
  write(claude("agents/scout.md"), "---\nname: scout\ndescription: My own scout.\nmodel: haiku\n---\nLook around.\n")
  write(claude("skills/deploy/SKILL.md"), "---\nname: deploy\ndescription: Ship a build to testers.\n---\nBuild, then share the link.\n")
  write(claude("skills/deploy/notes.md"), "Testers get the link for seven days.\n")
  write(
    path.join(home, ".claude.json"),
    JSON.stringify({
      oauthAccount: { emailAddress: "someone@example.com", accessToken: "E2E-OAUTH-SECRET" },
      mcpServers: { files: { command: "npx", args: ["-y", "files-mcp"], env: { API_KEY: "E2E-ENV-SECRET" } } },
    }),
  )
  return { root, home, mollyHome, secrets: ["E2E-OAUTH-SECRET", "E2E-ENV-SECRET", "someone@example.com"] }
}

export type ClaudeFixture = ReturnType<typeof claudeFixture>

export function fakeClaudeImport(fixture: Pick<ClaudeFixture, "home" | "mollyHome">, options: { done?: boolean; existing?: boolean; models?: ClaudeModels.Context } = {}) {
  // The store reads `$MOLLY_HOME` from the environment on every call.
  process.env.MOLLY_HOME = fixture.mollyHome
  const models = options.models ?? { available: new Set<string>(), slots: {} }
  const calls: { method: string; input: unknown }[] = []
  const state = { done: options.done ?? false, at: undefined as number | undefined }

  const planAll = (only: ReadonlySet<MollyClaudeImport.Kind>) => {
    const read = ClaudeStore.readCandidates(only, fixture.home)
    const existing = ClaudeStore.readExisting({ agents: BUILT_IN_AGENTS, skills: [], servers: [] })
    return { planned: ClaudeStore.plan(read.found, existing, models), problems: read.problems }
  }

  const rpc = ({ rpcID, method, input }: { rpcID: string; method: string; input: unknown }) => {
    if (rpcID === "molly.onboarding") {
      calls.push({ method: `onboarding.${method}`, input })
      if (method === "get") return state.done ? { done: true, at: state.at } : options.existing ? { done: false, existing: true } : { done: false }
      if (method === "finish") {
        state.done = true
        state.at = Date.now()
        return { done: true, at: state.at }
      }
      if (method === "reset") {
        state.done = false
        return { done: false }
      }
      return undefined
    }
    if (rpcID !== "molly.claude-import") return undefined
    calls.push({ method, input })

    if (method === "scan") {
      const only = (input as { only?: MollyClaudeImport.Kind[] }).only
      const wanted = new Set<MollyClaudeImport.Kind>(only ?? ClaudeStore.ALL_KINDS)
      const { planned, problems } = planAll(wanted)
      return { items: planned.map((entry) => entry.item), problems, scanned: [...wanted] }
    }

    if (method === "apply") {
      const choices = (input as { choices: Parameters<typeof ClaudeStore.applyChoice>[1][] }).choices
      const { planned } = planAll(new Set(ClaudeStore.ALL_KINDS))
      const byKey = new Map(planned.map((entry) => [entry.item.key, entry] as const))
      const record = { ...ClaudeStore.readRecord() }
      const imported: unknown[] = []
      const skipped: unknown[] = []
      for (const choice of choices) {
        const result = ClaudeStore.applyChoice(byKey, choice, record, Date.now())
        if ("done" in result) imported.push(result.done)
        else skipped.push(result.left)
      }
      if (imported.length > 0) ClaudeStore.writeRecord(record)
      return { imported, skipped }
    }
    return undefined
  }

  /** The skills and servers now in `$MOLLY_HOME`, put into the Extensions stand-in so the page lists them like the server would. */
  const syncExtensions = (extensions: ExtensionsState) => {
    const store = ExtensionsStore.readMcp()
    for (const [name, server] of Object.entries(store.servers)) {
      if (extensions.servers.some((row) => row.name === name)) continue
      const local = server.type === "local"
      extensions.servers.push({
        name,
        state: "pending",
        transport: local ? "stdio" : "http",
        target: ExtensionsStore.target(server),
        headerNames: server.type === "remote" ? Object.keys(server.headers ?? {}) : [],
        envNames: server.type === "local" ? Object.keys(server.environment ?? {}) : [],
        scope: "molly",
        source: ExtensionsStore.serversFile(),
        tools: [],
        toolTotal: 0,
        switchedOff: false,
        editable: true,
      })
    }
    const skillsDir = path.join(fixture.mollyHome, "skills")
    let ids: string[] = []
    try {
      ids = readdirSync(skillsDir)
    } catch {
      ids = []
    }
    for (const id of ids) {
      if (extensions.skills.some((skill) => skill.id === id)) continue
      const text = readFileSync(path.join(skillsDir, id, "SKILL.md"), "utf8")
      const description = /^description:\s*(.*)$/m.exec(text)?.[1]
      extensions.skills.push({ id, name: id, ...(description ? { description } : {}), scope: "global", path: path.join(skillsDir, id, "SKILL.md"), enabled: true, wins: true })
    }
  }

  return { rpc, calls, state, syncExtensions }
}
