/**
 * The demo behind the README screenshots: a made-up home with an `acme-api` project and a scripted OpenAI-compatible
 * model that works through a few fixed scenarios, so the shots show a real Molly window doing real tool calls without a
 * paid model and without anyone's own files.
 *
 *   bun script/molly-readme-demo.ts <root> [model-port] [service-port]
 *
 * `<root>` is the root `script/molly-smoke-launch.sh` gets (the fake home is `<root>/home`). The script seeds that home:
 * the service port (never 47474, the installed Molly's), the first-run setup marked done, the provider config pointing
 * at this server, and `~/acme-api` as a git repository with a local author. Then it keeps serving until it is stopped.
 * Start the app with the launcher on the same root, then drive it with `script/molly-readme-shots.ts capture`.
 *
 * Scenarios, chosen by the user's message:
 * - "rate limiting": the hero session. It reads, writes a middleware and a test, edits the route, runs the
 *   tests with the real shell and sums up.
 * - "release": a brain that starts two sub-sessions (`changelog`, `docs`) and notes their reports.
 * - anything else: one short line.
 */
import { mkdir, rm } from "node:fs/promises"
import path from "node:path"

const root = path.resolve(process.argv[2] ?? "")
if (!process.argv[2]) throw new Error("usage: molly-readme-demo.ts <root> [model-port] [service-port]")
const port = Number(process.argv[3] ?? 14852)
const servicePort = Number(process.argv[4] ?? 47611)
if (servicePort === 47474) throw new Error("47474 is the installed Molly's service port: pick another")

const home = path.join(root, "home")
const project = path.join(home, "acme-api")
const MODEL = "demo"

// ---------------------------------------------------------------------------------------------------------------------
// The fake home.

await rm(project, { recursive: true, force: true })
for (const dir of [".config/molly", ".molly", "acme-api/src/routes", "acme-api/src/middleware", "acme-api/test"])
  await mkdir(path.join(home, dir), { recursive: true })

await Bun.write(path.join(home, ".config/molly/service.json"), JSON.stringify({ port: servicePort }))
await Bun.write(path.join(home, ".molly/onboarding.json"), JSON.stringify({ version: 1, done: true }))
await Bun.write(
  path.join(home, ".config/molly/opencode.json"),
  JSON.stringify(
    {
      model: `demo/${MODEL}`,
      providers: {
        demo: {
          name: "Demo",
          package: "@opencode/ai/providers/openai-compatible",
          settings: { baseURL: `http://127.0.0.1:${port}/v1`, apiKey: "none" },
          models: {
            [MODEL]: {
              name: "Demo model",
              package: "@opencode/ai/providers/openai-compatible",
              capabilities: { tools: true },
              cost: { input: 3, output: 15 },
            },
          },
        },
      },
    },
    null,
    2,
  ),
)

const files: Record<string, string> = {
  "package.json":
    JSON.stringify({ name: "acme-api", private: true, type: "module", scripts: { test: "bun test" } }, null, 2) + "\n",
  "README.md": "# acme-api\n\nThe HTTP API behind Acme's web app.\n",
  "CHANGELOG.md": "# Changelog\n\n## 2.3.0\n\n- Sessions expire after 30 days of inactivity.\n",
  "src/server.ts": [
    'import { login } from "./routes/login"',
    "",
    "export function route(request: Request): Promise<Response> | Response {",
    "  const url = new URL(request.url)",
    '  if (request.method === "POST" && url.pathname === "/login") return login(request)',
    '  return new Response("Not found", { status: 404 })',
    "}",
    "",
  ].join("\n"),
  "src/routes/login.ts": [
    'import { verify } from "../auth"',
    "",
    "export async function login(request: Request): Promise<Response> {",
    "  const { email, password } = await request.json()",
    "  const user = await verify(email, password)",
    '  if (!user) return Response.json({ error: "invalid_credentials" }, { status: 401 })',
    "  return Response.json({ token: user.token })",
    "}",
    "",
  ].join("\n"),
  "src/auth.ts": [
    "export async function verify(email: string, password: string) {",
    '  if (email === "dev@acme.test" && password === "correct horse") return { token: "demo" }',
    "  return undefined",
    "}",
    "",
  ].join("\n"),
}
for (const [file, text] of Object.entries(files)) await Bun.write(path.join(project, file), text)

// Git without the global and system config: a signing key, a hooks path or an `includeIf` there would make the demo
// commit fail or wait on a pinentry prompt.
const git = async (...args: string[]) => {
  const proc = Bun.spawn(["git", "-c", "commit.gpgsign=false", ...args], {
    cwd: project,
    env: { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" },
    stdout: "ignore",
    stderr: "pipe",
  })
  if ((await proc.exited) !== 0)
    throw new Error(`git ${args.join(" ")} failed: ${(await new Response(proc.stderr).text()).trim()}`)
}
await git("init", "-q", "-b", "main")
await git("config", "user.name", "Acme Dev")
await git("config", "user.email", "dev@acme.test")
await git("add", ".")
await git("commit", "-q", "-m", "feat: login route")

// ---------------------------------------------------------------------------------------------------------------------
// The scenarios.

const RATE_LIMIT = [
  "type Window = { start: number; count: number }",
  "",
  "/** A fixed window per key: `limit` attempts per `windowMs`, then `429` until the window ends. */",
  "export function rateLimit(options: { limit: number; windowMs: number; now?: () => number }) {",
  "  const windows = new Map<string, Window>()",
  "  const now = options.now ?? Date.now",
  "  return (key: string): Response | undefined => {",
  "    const time = now()",
  "    const current = windows.get(key)",
  "    if (!current || time - current.start >= options.windowMs) {",
  "      windows.set(key, { start: time, count: 1 })",
  "      return undefined",
  "    }",
  "    current.count++",
  "    if (current.count <= options.limit) return undefined",
  "    const retry = Math.ceil((current.start + options.windowMs - time) / 1000)",
  '    return Response.json({ error: "too_many_attempts" }, { status: 429, headers: { "Retry-After": String(retry) } })',
  "  }",
  "}",
  "",
].join("\n")

const RATE_LIMIT_TEST = [
  'import { expect, test } from "bun:test"',
  'import { rateLimit } from "../src/middleware/rate-limit"',
  "",
  "const setup = () => {",
  "  let time = 0",
  "  const limit = rateLimit({ limit: 5, windowMs: 60_000, now: () => time })",
  "  return { limit, advance: (ms: number) => (time += ms) }",
  "}",
  "",
  'test("allows five attempts a minute", () => {',
  "  const { limit } = setup()",
  '  for (let i = 0; i < 5; i++) expect(limit("203.0.113.7")).toBeUndefined()',
  "})",
  "",
  'test("answers the sixth with 429 and Retry-After", () => {',
  "  const { limit } = setup()",
  '  for (let i = 0; i < 5; i++) limit("203.0.113.7")',
  '  const response = limit("203.0.113.7")',
  "  expect(response?.status).toBe(429)",
  '  expect(response?.headers.get("Retry-After")).toBe("60")',
  "})",
  "",
  'test("starts over when the window ends", () => {',
  "  const { limit, advance } = setup()",
  '  for (let i = 0; i < 6; i++) limit("203.0.113.7")',
  "  advance(60_000)",
  '  expect(limit("203.0.113.7")).toBeUndefined()',
  "})",
  "",
].join("\n")

type Step = { text?: string; tool?: string; input?: unknown }

const HERO: Step[] = [
  { text: "I'll find where `/login` is handled first.", tool: "read", input: { path: "src/server.ts" } },
  { tool: "read", input: { path: "src/routes/login.ts" } },
  {
    text: "The route has no limit yet. I'll add a small fixed-window limiter keyed by client IP and run it before the password check.",
    tool: "write",
    input: { path: "src/middleware/rate-limit.ts", content: RATE_LIMIT },
  },
  {
    tool: "edit",
    input: {
      path: "src/routes/login.ts",
      oldString:
        'import { verify } from "../auth"\n\nexport async function login(request: Request): Promise<Response> {\n',
      newString:
        'import { verify } from "../auth"\nimport { rateLimit } from "../middleware/rate-limit"\n\nconst limit = rateLimit({ limit: 5, windowMs: 60_000 })\n\nexport async function login(request: Request): Promise<Response> {\n  const blocked = limit(request.headers.get("x-forwarded-for") ?? "local")\n  if (blocked) return blocked\n',
    },
  },
  { tool: "write", input: { path: "test/rate-limit.test.ts", content: RATE_LIMIT_TEST } },
  { tool: "shell", input: { command: "bun test", description: "Run the test suite" } },
  {
    text: [
      "Rate limiting is on for `POST /login`.",
      "",
      "- `src/middleware/rate-limit.ts`: 5 attempts per minute per client IP. The sixth gets `429` with a `Retry-After` header.",
      "- `src/routes/login.ts`: the limiter runs before the password check, so a blocked client never reaches `verify`.",
      "- `test/rate-limit.test.ts`: 3 tests, all pass.",
      "",
      "The counters live in memory: they reset on restart and are kept per instance. If acme-api runs on more than one instance, a shared store such as Redis is the next step.",
    ].join("\n"),
  },
]

const RELEASE: Step[] = [
  {
    text: "Two independent pieces, so I'll give each its own session and keep this one free.",
    tool: "session_start",
    input: {
      title: "Update the changelog for 2.4",
      name: "changelog",
      prompt: "Add a 2.4.0 section to CHANGELOG.md for the rate limit on POST /login.",
      initiation: "user_asked",
      use_worktree: false,
    },
  },
  {
    tool: "session_start",
    input: {
      title: "Check the API docs",
      name: "docs",
      prompt: "Check README.md against the routes in src/ and list what is out of date.",
      initiation: "user_asked",
      use_worktree: false,
    },
  },
  { text: "`changelog` and `docs` are working. I'll pick up their reports here when they finish." },
]

const flat = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .map((part) =>
            typeof part === "object" && part && "text" in part ? String(part.text) : JSON.stringify(part),
          )
          .join("\n")
      : JSON.stringify(content)

type Message = { role: string; content: unknown }

const decide = (messages: Message[]): Step => {
  const lastUser = messages.findLastIndex((message) => message.role === "user")
  const prompt = lastUser >= 0 ? flat(messages[lastUser]!.content) : ""
  const first = flat(messages.find((message) => message.role === "user")?.content ?? "")
  const calls = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length
  if (prompt.includes("<session-report")) {
    // The second report closes the round with a summary of both.
    const reports = messages.filter(
      (message) => message.role === "user" && flat(message.content).includes("<session-report"),
    )
    if (reports.length >= 2)
      return {
        text: [
          "Both are back, so 2.4 is ready for your review:",
          "",
          "- `CHANGELOG.md` has a 2.4.0 section with the rate limit on `POST /login`.",
          "- `README.md` misses the `429` answer of `/login`. I'll add it under *Errors* in this session.",
          "",
          "Tag `v2.4.0` once you've read the changelog.",
        ].join("\n"),
      }
    const name = /name="docs"/.test(prompt) ? "docs" : "changelog"
    return { text: `\`${name}\` is back. I'll sum up when the other one reports.` }
  }
  // A sub-session: its first message is the brief the brain wrote.
  if (first.includes("Add a 2.4.0 section to CHANGELOG.md"))
    return { text: "Added a 2.4.0 section to CHANGELOG.md with the login rate limit." }
  if (first.includes("Check README.md against the routes"))
    return { text: "README.md does not mention the 429 answer of POST /login. Everything else matches." }
  const script = /rate limit/i.test(prompt) ? HERO : /release/i.test(prompt) ? RELEASE : undefined
  if (!script) return { text: "Ready when you are." }
  return script[Math.min(calls, script.length - 1)]!
}

const title = (messages: Message[]) => {
  const text = messages.map((message) => flat(message.content)).join("\n")
  if (/rate limit/i.test(text)) return "Rate limit the login route"
  if (/release/i.test(text)) return "Prepare the 2.4 release"
  if (/CHANGELOG/.test(text)) return "Update the changelog for 2.4"
  if (/README/.test(text)) return "Check the API docs"
  return "New session"
}

const chunk = (delta: unknown, finish: string | null = null) =>
  `data: ${JSON.stringify({ id: "chatcmpl-demo", object: "chat.completion.chunk", created: 0, model: MODEL, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
const usage = (prompt: number, completion: number) =>
  `data: ${JSON.stringify({ id: "chatcmpl-demo", object: "chat.completion.chunk", created: 0, model: MODEL, choices: [], usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion } })}\n\n`

let logged = false
Bun.serve({
  port,
  hostname: "127.0.0.1",
  idleTimeout: 120,
  async fetch(request) {
    const body = (await request.json()) as { messages?: Message[]; tools?: { function?: { name?: string } }[] }
    const messages = body.messages ?? []
    const offered = (body.tools ?? []).map((tool) => tool.function?.name).filter(Boolean) as string[]
    if (!logged && offered.length > 0) {
      logged = true
      console.log(`tools offered: ${offered.join(", ")}`)
    }
    const system = messages
      .filter((message) => message.role === "system")
      .map((message) => flat(message.content))
      .join("\n")
    const naming =
      system.includes("You name conversations") || /only the title/i.test(flat(messages.at(-1)?.content ?? ""))
    const step: Step = naming ? { text: title(messages) } : decide(messages)
    if (step.tool && !offered.includes(step.tool)) console.log(`warning: ${step.tool} is not offered`)
    const parts = [chunk({ role: "assistant", content: "" })]
    // The text streams in a few pieces, like a model's.
    if (step.text) for (const piece of step.text.match(/[\s\S]{1,48}/g) ?? []) parts.push(chunk({ content: piece }))
    if (step.tool) {
      const id = `call_${crypto.randomUUID().slice(0, 8)}`
      parts.push(
        chunk({
          tool_calls: [
            { index: 0, id, type: "function", function: { name: step.tool, arguments: JSON.stringify(step.input) } },
          ],
        }),
      )
      parts.push(chunk({}, "tool_calls"))
    } else parts.push(chunk({}, "stop"))
    parts.push(naming ? usage(120, 8) : usage(14_000 + messages.length * 900, 260), "data: [DONE]\n\n")
    console.log(
      `${naming ? "[title]" : step.tool ? `[${step.tool}]` : "[text]"} ${flat(messages.at(-1)?.content ?? "").slice(0, 80)}`,
    )
    return new Response(parts.join(""), { headers: { "content-type": "text/event-stream" } })
  },
})

console.log(`home: ${home}`)
console.log(`project: ${project}`)
console.log(`scripted model on http://127.0.0.1:${port}/v1, service port ${servicePort}`)
