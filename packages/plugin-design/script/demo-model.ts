/**
 * A scripted OpenAI-compatible model for looking at Molly Design in the desktop app, with an isolated home.
 *
 *   bun packages/plugin-design/script/demo-model.ts <home-dir> [port]
 *
 * It writes `<home>/config/opencode/opencode.json` (the provider points at this server), copies the demo board into
 * `<home>/project/.molly/design`, and answers like a model that designs: a request to design something gets `design_init`, a
 * write of the demo board and a closing message; a prompt that carries a canvas comment note gets `design_resolve`; a
 * request to export gets `design_export` of the Main artboard (a PDF when the prompt says PDF, else a PNG at 2×).
 * Then it prints the environment to start the app with and keeps serving until it is stopped.
 */
import { cp, mkdir } from "node:fs/promises"
import path from "node:path"

const home = path.resolve(process.argv[2] ?? "")
const port = Number(process.argv[3] ?? 14841)
if (!process.argv[2]) throw new Error("usage: demo-model.ts <home-dir> [port]")

const MODEL = "scripted"
const project = path.join(home, "project")
const canvas = path.join(project, ".molly", "design")
for (const dir of ["config/opencode", "data", "state", "cache", "userdata", "molly-home", "project"]) await mkdir(path.join(home, dir), { recursive: true })
await cp(new URL("../canvas/fixtures/spring-menu", import.meta.url), canvas, { recursive: true })
const fixture = await Bun.file(path.join(canvas, "Main.dc.html")).text()

const chunk = (delta: unknown, finish: string | null = null) =>
  `data: ${JSON.stringify({ id: "chatcmpl-demo", object: "chat.completion.chunk", created: 0, model: MODEL, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`

type Reply = { text: string } | { tool: string; input: unknown }

const decide = (messages: { role: string; content: unknown; tool_calls?: unknown }[]): Reply => {
  const flat = (content: unknown) => (typeof content === "string" ? content : JSON.stringify(content))
  // A tool result with media (design_export's PNG) comes back as a user message of images only; it is not the prompt.
  const media = (content: unknown) =>
    Array.isArray(content) && content.every((part: { type?: string; text?: string }) => part.type !== "text" || part.text?.startsWith("Attached media"))
  const lastUser = messages.findLastIndex((message) => message.role === "user" && !media(message.content))
  const prompt = lastUser >= 0 ? flat(messages[lastUser]!.content) : ""
  const calls = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length
  if (prompt.includes("The user made the following comment regarding")) {
    const block = /<canvas-comment>(.*?)<\/canvas-comment>/s.exec(prompt)
    const data = block ? JSON.parse(block[1]!) : []
    if (calls === 0 && data[1]?.id) return { tool: "design_resolve", input: { root: data[0].canvas.root, items: [{ id: data[1].id, reply: "Raised the contrast to 4.6:1." }] } }
    return { text: "Done. The comment is resolved." }
  }
  if (/\bexport\b/i.test(prompt)) {
    if (calls === 0) return { tool: "design_export", input: { board: "Main", format: /pdf/i.test(prompt) ? "pdf" : "png", scale: 2 } }
    return { text: "Exported the Main artboard." }
  }
  if (/design|poster|menu|hero/i.test(prompt)) {
    if (calls === 0) return { tool: "design_init", input: {} }
    if (calls === 1) return { tool: "write", input: { path: ".molly/design/Main.dc.html", content: fixture } }
    return { text: "I drew one artboard, Main. The checker passes." }
  }
  return { text: "I only work on the canvas. Switch to Molly for anything else." }
}

Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 120,
  async fetch(request) {
    const body = (await request.json()) as { messages?: { role: string; content: unknown }[] }
    const messages = body.messages ?? []
    const system = messages.filter((message) => message.role === "system").map((message) => String(message.content)).join("\n")
    const reply: Reply = system.includes("You name conversations") ? { text: "Landing hero" } : decide(messages)
    const parts: string[] = []
    if ("text" in reply) parts.push(chunk({ role: "assistant", content: reply.text }), chunk({}, "stop"))
    else {
      const id = `call_${Date.now()}`
      parts.push(chunk({ role: "assistant", tool_calls: [{ index: 0, id, type: "function", function: { name: reply.tool, arguments: JSON.stringify(reply.input) } }] }), chunk({}, "tool_calls"))
    }
    parts.push("data: [DONE]\n\n")
    return new Response(parts.join(""), { headers: { "content-type": "text/event-stream" } })
  },
})

await Bun.write(
  path.join(home, "config/opencode/opencode.json"),
  JSON.stringify({
    model: `mock/${MODEL}`,
    providers: {
      mock: {
        name: "Scripted",
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: `http://127.0.0.1:${port}/v1`, apiKey: "none" },
        models: { [MODEL]: { name: MODEL, package: "@opencode/ai/providers/openai-compatible", capabilities: { tools: true } } },
      },
    },
  }),
)

console.log(`project: ${project}`)
console.log(
  [
    `XDG_CONFIG_HOME=${home}/config`,
    `XDG_DATA_HOME=${home}/data`,
    `XDG_STATE_HOME=${home}/state`,
    `XDG_CACHE_HOME=${home}/cache`,
    `OPENCODE_CONFIG_DIR=${home}/config/opencode`,
    `MOLLY_HOME=${home}/molly-home`,
    `OPENCODE_DISABLE_AUTOUPDATE=1`,
    `OPENCODE_DESKTOP_USER_DATA=${home}/userdata`,
  ].join(" "),
)
console.log(`scripted model on http://127.0.0.1:${port}`)
