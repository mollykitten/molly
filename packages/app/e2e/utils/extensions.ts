import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process"
import { fileURLToPath } from "node:url"
import { createInterface } from "node:readline"

// A stateful stand-in for the server's `molly.extensions` RPC, so a spec can add and remove an MCP server, switch a skill
// off and approve a project's servers, and see the page follow. The server it adds is real: the test starts the fake MCP
// script (`fake-mcp-server.mjs`) and asks it for its tools, as the core does, so "Connected, 2 tools" is what the script
// said. What the core does with the same calls is covered by its own tests (`test/mcp/molly-gate.test.ts`).

export const FAKE_MCP = fileURLToPath(new URL("./fake-mcp-server.mjs", import.meta.url))

type Row = {
  name: string
  state: string
  transport: "stdio" | "http"
  target: string
  headerNames: string[]
  envNames: string[]
  scope: string
  source?: string
  tools: { name: string; description?: string }[]
  toolTotal: number
  switchedOff: boolean
  editable: boolean
}

type Skill = {
  id: string
  name: string
  description?: string
  scope: string
  path: string
  file?: string
  enabled: boolean
  wins: boolean
}

type Integrity = {
  kind: "skill" | "agent" | "mcp"
  id: string
  state: "approved" | "changed" | "new"
  digest: string
  approvedDigest?: string
  approvedAt?: number
  how?: "import" | "page" | "review" | "adopted"
  reason?: "registry" | "link" | "path" | "keyUnavailable" | "keyChanged"
}

type IntegrityReview = Integrity & { changes: { part: string; change: "added" | "removed" | "changed" }[]; target?: string }

export type ExtensionsState = {
  home: string
  directory: string
  servers: Row[]
  approval: {
    state: "none" | "unapproved" | "changed" | "trusted"
    hash?: string
    files: string[]
    servers: { name: string; transport: "stdio" | "http"; target: string; headerNames: string[]; envNames: string[]; file?: string; replaces?: string }[]
  }
  problems: { file: "servers" | "disabled"; message: string; damaged: boolean }[]
  pluginsOff: string[]
  skills: Skill[]
  /** Each skill, agent and server against what was approved. */
  integrity: Integrity[]
  /** What "Review and approve" shows for a held one, by `<kind>:<id>`; the digest in it is the full one the approval must send back. */
  reviews: Record<string, IntegrityReview>
}

type McpParams = { protocolVersion?: string; capabilities?: Record<string, never>; clientInfo?: { name: string; version: string } }

/** Asks a stdio MCP server for its tools: initialize, initialized, tools/list. */
export async function listTools(child: ChildProcessWithoutNullStreams) {
  const lines = createInterface({ input: child.stdout })
  const pending = new Map<number, (message: { result?: { tools?: { name: string; description?: string }[] } }) => void>()
  lines.on("line", (line) => {
    // SAFETY: the fake MCP server writes JSON-RPC lines; only `id` and `result.tools` are read, and a reply without them is ignored.
    const message = JSON.parse(line) as { id?: number; result?: never }

    if (message.id !== undefined) pending.get(message.id)?.(message)
  })

  const call = (id: number, method: string, params: McpParams) =>
    new Promise<{ result?: { tools?: { name: string; description?: string }[] } }>((resolve) => {
      pending.set(id, resolve)
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`)
    })

  await call(1, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "e2e", version: "0" } })
  child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`)

  return (await call(2, "tools/list", {})).result?.tools ?? []
}

export function fakeExtensions(initial: Partial<ExtensionsState> = {}) {
  const state: ExtensionsState = {
    home: "/Users/me/.molly",
    directory: "C:/OpenCode/QuietSettings",
    servers: [],
    approval: { state: "none", files: [], servers: [] },
    problems: [],
    pluginsOff: [],
    skills: [],
    integrity: [],
    reviews: {},
    ...initial,
  }

  const children = new Map<string, ChildProcessWithoutNullStreams>()
  /** What the page sent, in order, so a spec can look at it. Secret values are in here: this is the test's own record. */
  const calls: { method: string; input: unknown }[] = []

  const overview = () => ({
    directory: state.directory,
    mcp: state.servers,
    approval: state.approval,
    pluginsOff: state.pluginsOff,
    pluginsLocked: ["opencode.sandbox"],
    skills: state.skills,
    integrity: state.integrity,
    problems: state.problems,
    home: state.home,
  })

  const connect = async (name: string, command: string, args: string[]) => {
    const child = spawn(command, args, { stdio: ["pipe", "pipe", "pipe"] })
    children.set(name, child)
    const tools = await listTools(child)
    const row = state.servers.find((server) => server.name === name)

    if (row) {
      row.state = "connected"
      row.tools = tools
      row.toolTotal = tools.length
    }
  }

  // oxlint-disable-next-line anti-slop/no-unknown-parameters -- the hook of the mock server: each method below names what its input is
  const rpc = ({ rpcID, method, input }: { rpcID: string; method: string; input: unknown }) => {
    if (rpcID !== "molly.extensions") return undefined
    calls.push({ method, input })

    if (method === "overview") return overview()

    if (method === "mcpSave") {
      // SAFETY: the page sends this method's input in the shape the schema declares (`MollyExtensions.Definition`).
      const { name, server } = input as {
        name: string
        server: { type: "stdio"; command: string; args: string[]; env: Record<string, string> } | { type: "http"; url: string; headers: Record<string, string> }
      }

      state.servers = state.servers.filter((row) => row.name !== name)
      state.servers.push({
        name,
        state: "pending",
        transport: server.type,
        target: server.type === "stdio" ? [server.command, ...server.args].join(" ") : server.url,
        headerNames: server.type === "http" ? Object.keys(server.headers) : [],
        envNames: server.type === "stdio" ? Object.keys(server.env) : [],
        scope: "molly",
        source: "~/.molly/mcp/servers.json",
        tools: [],
        toolTotal: 0,
        switchedOff: false,
        editable: true,
      })

      if (server.type === "stdio") void connect(name, server.command, server.args)
    }

    if (method === "mcpRemove") {
      // SAFETY: the page sends this method's input in the shape the schema declares (`MollyExtensions.Definition`).
      const { name } = input as { name: string }
      children.get(name)?.kill()
      children.delete(name)
      state.servers = state.servers.filter((row) => row.name !== name)
    }

    if (method === "mcpSetEnabled") {
      // SAFETY: the page sends this method's input in the shape the schema declares (`MollyExtensions.Definition`).
      const { name, enabled } = input as { name: string; enabled: boolean }
      const row = state.servers.find((item) => item.name === name)

      if (row) {
        row.switchedOff = !enabled
        row.state = enabled ? "connected" : "disabled"
      }
    }

    if (method === "repairStore") {
      state.problems = []
    }

    if (method === "skillSetEnabled") {
      // SAFETY: the page sends this method's input in the shape the schema declares (`MollyExtensions.Definition`).
      const { id, enabled } = input as { id: string; enabled: boolean }
      state.skills.filter((skill) => skill.id === id).forEach((skill) => (skill.enabled = enabled))
    }

    if (method === "pluginSetEnabled") {
      // SAFETY: the page sends this method's input in the shape the schema declares (`MollyExtensions.Definition`).
      const { id, enabled } = input as { id: string; enabled: boolean }
      state.pluginsOff = enabled ? state.pluginsOff.filter((item) => item !== id) : [...state.pluginsOff, id]
    }

    if (method === "integrityReview") {
      // SAFETY: the page sends this method's input in the shape the schema declares (`MollyExtensions.Definition`).
      const { kind, id } = input as { kind: string; id: string }

      return state.reviews[`${kind}:${id}`]
    }

    if (method === "integrityApprove") {
      // SAFETY: the page sends this method's input in the shape the schema declares (`MollyExtensions.Definition`).
      const { kind, id, digest } = input as { kind: string; id: string; digest: string }
      const review = state.reviews[`${kind}:${id}`]
      const held = state.integrity.find((row) => row.kind === kind && row.id === id)

      // The spec checks the digest the page sent against the card's; the core's own `stale` answer is covered in its tests.
      if (!review || !held || review.digest !== digest) return overview()
      held.state = "approved"
      delete held.approvedDigest
      held.how = "review"
      state.servers.filter((row) => row.name === id && row.state === "waiting").forEach((row) => (row.state = "connected"))
    }

    if (method === "approveProject") {
      state.approval = { ...state.approval, state: "trusted" }
      state.servers.forEach((row) => row.state === "waiting" && (row.state = "connected"))
    }

    return overview()
  }

  return { state, rpc, calls, close: () => children.forEach((child) => child.kill()) }
}
