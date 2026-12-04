// A minimal MCP server over stdio, for tests: newline-delimited JSON-RPC, two tools, and a clean "method not found" for
// anything else (the core probes for newer protocol revisions first and falls back when it gets that error).
import { createInterface } from "node:readline"

const tools = [
  { name: "echo", description: "Returns what it was given.", inputSchema: { type: "object", properties: { text: { type: "string" } } } },
  { name: "now", description: "The current time.", inputSchema: { type: "object", properties: {} } },
]

const send = (message) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`)

createInterface({ input: process.stdin }).on("line", (line) => {
  let request
  try {
    request = JSON.parse(line)
  } catch {
    return
  }

  if (request.id === undefined) return

  if (request.method === "initialize")
    return send({
      id: request.id,
      result: { protocolVersion: request.params?.protocolVersion ?? "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake-mcp", version: "0.0.1" } },
    })

  if (request.method === "tools/list") return send({ id: request.id, result: { tools } })

  send({ id: request.id, error: { code: -32601, message: `Method not found: ${request.method}` } })
})
