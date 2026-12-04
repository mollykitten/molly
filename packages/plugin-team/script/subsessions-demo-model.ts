/**
 * A scripted OpenAI-compatible model for trying sub-sessions in the real desktop app, with an isolated home.
 *
 *   bun packages/plugin-team/script/subsessions-demo-model.ts <home-dir> [port]
 *
 * It makes `<home>/project` a git repository with one commit (so a worktree can be made), writes
 * `<home>/config/opencode/opencode.json` (the provider points at this server, and `molly` is the default agent) and answers
 * like a brain that delegates:
 *
 * - "start a worker" (the user's message): `session_start` for a sub-session named `notes` (with its own worktree when
 *   `WORKTREE=1`), then a closing message.
 * - the sub-session, whose brief says "You are the sub-session": a report line.
 * - the report note coming back to the brain: one line that names it.
 *
 * Then it prints the environment to start the app with and keeps serving until it is stopped.
 */
import { mkdir } from "node:fs/promises"
import path from "node:path"

const home = path.resolve(process.argv[2] ?? "")
const port = Number(process.argv[3] ?? 14851)
if (!process.argv[2]) throw new Error("usage: subsessions-demo-model.ts <home-dir> [port]")

const MODEL = "scripted"
const project = path.join(home, "project")
for (const dir of ["config/opencode", "data", "state", "cache", "userdata", "molly-home", "project"]) await mkdir(path.join(home, dir), { recursive: true })

const git = async (...args: string[]) => {
  const proc = Bun.spawn(["git", "-c", "user.email=demo@example.com", "-c", "user.name=demo", ...args], { cwd: project, stdout: "ignore", stderr: "ignore" })
  await proc.exited
}
await Bun.write(path.join(project, "README.md"), "# Demo project\n")
await git("init", "-q", "-b", "main")
await git("add", ".")
await git("commit", "-q", "-m", "init")

const chunk = (delta: unknown, finish: string | null = null) =>
  `data: ${JSON.stringify({ id: "chatcmpl-demo", object: "chat.completion.chunk", created: 0, model: MODEL, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`

type Reply = { text: string } | { tool: string; input: unknown }
type Message = { role: string; content: unknown }

const flat = (content: unknown) => (typeof content === "string" ? content : JSON.stringify(content))

const decide = (messages: Message[]): Reply => {
  const everything = messages.map((message) => flat(message.content)).join("\n")
  // The sub-session: its first message is the brief.
  if (everything.includes("You are the sub-session")) return { text: "done: wrote the notes to NOTES.md. See https://github.com/mollykitten/molly/pull/42" }
  const lastUser = messages.findLastIndex((message) => message.role === "user")
  const prompt = lastUser >= 0 ? flat(messages[lastUser]!.content) : ""
  const calls = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length
  if (prompt.includes("<session-report")) return { text: "The worker reported back: the notes are written." }
  if (/start a worker/i.test(prompt)) {
    if (calls === 0)
      return {
        tool: "session_start",
        input: {
          title: "Write the notes",
          name: "notes",
          prompt: "Write the release notes into NOTES.md.",
          initiation: "user_asked",
          // A worktree needs the folder to be a git repository: WORKTREE=1 when the app opens `<home>/project`.
          use_worktree: process.env.WORKTREE === "1",
        },
      }
    return { text: "I started a worker for the notes. It will report back." }
  }
  return { text: "Tell me to start a worker." }
}

Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 120,
  async fetch(request) {
    const body = (await request.json()) as { messages?: Message[] }
    const messages = body.messages ?? []
    const system = messages.filter((message) => message.role === "system").map((message) => String(message.content)).join("\n")
    const reply: Reply = system.includes("You name conversations") ? { text: "Release notes" } : decide(messages)
    const parts: string[] = []
    if ("text" in reply) parts.push(chunk({ role: "assistant", content: reply.text }), chunk({}, "stop"))
    else {
      const id = `call_${Date.now()}`
      parts.push(
        chunk({ role: "assistant", tool_calls: [{ index: 0, id, type: "function", function: { name: reply.tool, arguments: JSON.stringify(reply.input) } }] }),
        chunk({}, "tool_calls"),
      )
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
