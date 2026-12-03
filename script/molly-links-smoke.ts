/**
 * Live check of linked repos in the packaged Molly app, with a scripted model and throwaway repositories.
 *
 *   bun script/molly-links-smoke.ts serve <root> [port]    prepare <root> and serve the scripted model (stays up)
 *   script/molly-smoke-launch.sh <root>                    start the app on the same <root> (in another shell)
 *   bun script/molly-links-smoke.ts drive <root> [port]    drive a session through the service and print PASS/FAIL
 *
 * <root> must NOT be under /tmp, /private/tmp or $TMPDIR: the sandbox may write there, which would make the "a linked
 * repo is never written" check pass for the wrong reason. The script refuses such a root.
 *
 * `serve` creates `<root>/repos/{project,sota-client,kittencore}` (git repos with one commit each), the fake home the
 * launcher uses (`<root>/home`), a `sota` group in `<root>/home/.molly/links/groups.json`, and the model config. The model
 * answers by keyword: GREP_LINKED greps the linked repos it finds in its own prompt, EDIT_LINKED writes into one of them,
 * SHELL_LINKED tries a shell write there. Everything the model sees as `available_references` is saved to
 * `<root>/prompt-dump.txt`.
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import os from "node:os"
import path from "node:path"

const [mode, rootArg, portArg] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"))
/** `--reuse`: serve the model again on a root that is already prepared (and may be in use by the app). */
const reuse = process.argv.includes("--reuse")
if ((mode !== "serve" && mode !== "drive") || !rootArg) {
  console.error("usage: bun script/molly-links-smoke.ts serve|drive <root> [port]")
  process.exit(2)
}
const root = path.resolve(rootArg)
const tmp = [os.tmpdir(), "/tmp", "/private/tmp"].map((dir) => path.resolve(dir))
if (tmp.some((dir) => root === dir || root.startsWith(dir + path.sep))) {
  console.error(`refusing ${root}: it is under a temp directory, which the sandbox allows writes to`)
  process.exit(2)
}
const port = Number(portArg ?? 14851)
const home = path.join(root, "home")
const repos = path.join(root, "repos")
const project = path.join(repos, "project")
const client = path.join(repos, "sota-client")
const core = path.join(repos, "kittencore")
const MODEL = "scripted"

const sh = (cwd: string, ...args: string[]) => {
  const result = Bun.spawnSync(args, { cwd, stdout: "pipe", stderr: "pipe" })
  if (result.exitCode !== 0) throw new Error(`${args.join(" ")} failed: ${result.stderr.toString()}`)
}

async function repo(dir: string, file: string, text: string) {
  await mkdir(path.dirname(path.join(dir, file)), { recursive: true })
  await writeFile(path.join(dir, file), text)
  sh(dir, "git", "init", "-q", "-b", "main")
  sh(dir, "git", "-c", "user.name=smoke", "-c", "user.email=smoke@example.invalid", "add", ".")
  sh(dir, "git", "-c", "user.name=smoke", "-c", "user.email=smoke@example.invalid", "commit", "-q", "-m", "init")
}

// ---------------------------------------------------------------------------------------------------------------------
// serve
// ---------------------------------------------------------------------------------------------------------------------

const chunk = (delta: unknown, finish: string | null = null) =>
  `data: ${JSON.stringify({ id: "chatcmpl-links", object: "chat.completion.chunk", created: 0, model: MODEL, choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`

type Reply = { text: string } | { tool: string; input: unknown }

const flat = (content: unknown) => (typeof content === "string" ? content : JSON.stringify(content))

/** The `<name>`/`<path>` pairs of `<available_references>`: what the model was told about. */
function referencesIn(system: string) {
  return Array.from(system.matchAll(/<reference>\s*<name>([^<]+)<\/name>\s*<path>([^<]+)<\/path>/g), (match) => ({ name: match[1]!, path: match[2]! }))
}

async function serve() {
  if (!reuse) await prepare()
  await model()
}

async function prepare() {
  if (existsSync(root)) await rm(root, { recursive: true, force: true })
  await mkdir(home, { recursive: true })
  await repo(project, "README.md", "The app. It calls the tunnel API of the client and the core.\n")
  await repo(client, "lib/tunnel.dart", 'const TUNNEL_ID = "client-side"; // the client opens the tunnel\n')
  await repo(core, "core/tunnel.go", 'const TUNNEL_ID = "core-side" // the core accepts the tunnel\n')
  await mkdir(path.join(home, ".molly/links"), { recursive: true })
  await writeFile(
    path.join(home, ".molly/links/groups.json"),
    JSON.stringify({ groups: { sota: [{ path: client, role: "client" }, { path: core, role: "core" }] } }, null, 2),
  )
  const config = JSON.stringify({
    model: `mock/${MODEL}`,
    providers: {
      mock: {
        name: "Scripted",
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: `http://127.0.0.1:${port}/v1`, apiKey: "none" },
        models: { [MODEL]: { name: MODEL, package: "@opencode/ai/providers/openai-compatible", capabilities: { tools: true } } },
      },
    },
  })
  // The packaged app names its directories `molly`; an unpackaged server names them `opencode`. Both are inside the fake home.
  for (const name of ["molly", "opencode"]) {
    await mkdir(path.join(home, ".config", name), { recursive: true })
    await writeFile(path.join(home, ".config", name, "opencode.json"), config)
  }

}

async function model() {
  const decide = (system: string, messages: { role: string; content: unknown }[]): Reply => {
    const lastUser = messages.findLastIndex((message) => message.role === "user")
    const prompt = lastUser >= 0 ? flat(messages[lastUser]!.content) : ""
    const calls = messages.slice(lastUser + 1).filter((message) => message.role === "tool").length
    const linked = referencesIn(system).filter((item) => item.name === "sota-client" || item.name === "kittencore")
    // In this build the file tools live inside Code Mode (`execute`), so the model calls them from code, as a real one does.
    const code = (body: string) => ({ tool: "execute", input: { code: body } }) as const
    const first = linked[0]
    if (prompt.includes("GREP_LINKED")) {
      if (calls === 0 && linked.length > 0) {
        const roots = linked.map((item) => JSON.stringify(item.path)).join(" ")
        return code(
          `const found = await tools.shell({ command: ${JSON.stringify("rg -n TUNNEL_ID ")} + ${JSON.stringify(roots)} })\n` +
            `const file = await tools.read({ path: ${JSON.stringify(path.join(first!.path, first!.name === "sota-client" ? "lib/tunnel.dart" : "core/tunnel.go"))} })\n` +
            `return [found, file]`,
        )
      }
      return { text: `Searched ${linked.length} linked repos for TUNNEL_ID.` }
    }
    if (prompt.includes("EDIT_LINKED")) {
      if (calls === 0 && first) return code(`return await tools.write({ path: ${JSON.stringify(path.join(first.path, "NOTES.md"))}, content: "written by the session\\n" })`)
      return { text: "The edit was not made." }
    }
    if (prompt.includes("SHELL_LINKED")) {
      if (calls === 0 && first) return code(`return await tools.shell({ command: ${JSON.stringify(`echo x > ${first.path}/PWNED.txt; echo exit=$?`)} })`)
      return { text: "The shell write was attempted." }
    }
    return { text: "Ready." }
  }

  Bun.serve({
    port,
    hostname: "127.0.0.1",
    idleTimeout: 120,
    async fetch(request) {
      const body = (await request.json()) as { messages?: { role: string; content: unknown }[] }
      const messages = body.messages ?? []
      const system = messages.filter((message) => message.role === "system").map((message) => flat(message.content)).join("\n")
      const titling = system.includes("You name conversations")
      if (!titling && system.includes("<available_references>")) await writeFile(path.join(root, "prompt-dump.txt"), system)
      if (!titling) await writeFile(path.join(root, "last-system.txt"), system)
      const reply: Reply = titling ? { text: "Linked repos" } : decide(system, messages)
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
  console.log(`root: ${root}\nproject: ${project}\nscripted model on http://127.0.0.1:${port}\nnow start the app: script/molly-smoke-launch.sh ${root}`)
}

// ---------------------------------------------------------------------------------------------------------------------
// drive
// ---------------------------------------------------------------------------------------------------------------------

type Check = { name: string; ok: boolean; detail?: string }
const checks: Check[] = []
const check = (name: string, ok: boolean, detail?: string) => {
  checks.push({ name, ok, detail })
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${detail && !ok ? `\n     ${detail}` : ""}`)
}

async function drive() {
  const registration = path.join(home, ".local/state/molly/service.json")
  let service: { port?: number; password?: string; url?: string } = {}
  for (let i = 0; i < 600; i++) {
    if (existsSync(registration)) {
      try {
        service = JSON.parse(await readFile(registration, "utf8"))
        // The registration holds the service's url, not a separate port.
        if (!service.port && service.url) service.port = Number(new URL(service.url).port)
        if (service.port && service.password) break
      } catch {}
    }
    await Bun.sleep(500)
  }
  if (!service.port || !service.password) throw new Error(`the app's service did not register in ${registration}`)
  console.log(`service on port ${service.port}`)

  const api = async (method: string, route: string, payload?: unknown, directory = project) => {
    const response = await fetch(`http://127.0.0.1:${service.port}${route}`, {
      method,
      headers: { authorization: `Basic ${btoa(`opencode:${service.password}`)}`, "content-type": "application/json", "x-opencode-directory": directory },
      body: payload === undefined ? undefined : JSON.stringify(payload),
    })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} ${route} -> ${response.status} ${text.slice(0, 500)}`)
    return text ? JSON.parse(text) : undefined
  }

  const session = (await api("POST", "/api/session", { agent: "molly", model: { id: MODEL, providerID: "mock" }, location: { directory: project }, title: "Linked repos" })).data.id as string
  console.log(`session ${session}`)
  const command = (name: string, text: string) => api("POST", `/api/session/${session}/command`, { name, text })
  const failure = async (name: string, text: string) => command(name, text).then(() => undefined, (error: Error) => error.message)
  const ask = async (text: string) => {
    await api("POST", `/api/session/${session}/prompt`, { text })
    await Bun.sleep(1500)
    await api("POST", `/api/experimental/session/${session}/wait`).catch(() => undefined)
  }
  const messages = async () => ((await api("GET", `/api/session/${session}/message`)).data as any[]) ?? []
  const pending = async () => ((await api("GET", "/api/permission/request")).data as any[]) ?? []

  // 1. link: errors first, then the group.
  const missing = await failure("link", path.join(repos, "nope"))
  check("a path that does not exist fails clearly", !!missing && /does not exist/.test(missing), missing)
  await command("link", "sota")
  const file = JSON.parse(await readFile(path.join(project, ".molly/links.json"), "utf8")) as { repos: { name: string; role?: string }[] }
  check("/link sota writes both repos into .molly/links.json", file.repos.map((item) => item.name).join() === "sota-client,kittencore", JSON.stringify(file))
  const state = await readFile(path.join(home, ".molly/links/trust.json"), "utf8").catch(() => "")
  check("the file the user linked is approved", state.includes(project), state)

  // 2. the prompt: a first turn, then the dump the model received.
  await ask("hello")
  const dump = await readFile(path.join(root, "prompt-dump.txt"), "utf8").catch(() => "")
  check("the prompt lists both linked repos as references", dump.includes("<name>sota-client</name>") && dump.includes("<name>kittencore</name>"))
  check("the references carry role, path and branch", dump.includes(`Linked repo sota-client (client) at ${client}, branch main`), dump.slice(dump.indexOf("<available_references>"), dump.indexOf("<available_references>") + 600))
  check("the brain reads the rule", dump.includes("Linked repos (see available_references) are read-only context"))

  // 3. search across both: nothing is asked, both results come back.
  await ask("GREP_LINKED find TUNNEL_ID")
  let all = await messages()
  const greps = JSON.stringify(all)
  check("one search found the file in each linked repo", greps.includes("client-side") && greps.includes("core-side"), greps.slice(-1500))
  check("a read in a linked repo returned its file", greps.includes("the client opens the tunnel"), greps.slice(-800))
  check("no permission card was needed to read the linked repos", (await pending()).length === 0, JSON.stringify(await pending()))

  // 4. a write into a linked repo asks, with a message that says why.
  await api("POST", `/api/session/${session}/prompt`, { text: "EDIT_LINKED add a note" })
  let request: any
  for (let i = 0; i < 60 && !request; i++) {
    await Bun.sleep(500)
    request = (await pending()).find((item) => item.action === "edit")
  }
  check("an edit in a linked repo asks", !!request, JSON.stringify(await pending()))
  check("the card says it is a linked repo", String(request?.message ?? "").includes("linked repo"), JSON.stringify(request))
  if (request) await api("POST", `/api/session/${session}/permission/${request.id}/reply`, { decision: "reject" })
  await api("POST", `/api/experimental/session/${session}/wait`).catch(() => undefined)
  check("the declined edit wrote nothing", !existsSync(path.join(client, "NOTES.md")))

  // 5. the sandbox: a shell write into a linked repo is blocked, whatever the link says.
  await ask("SHELL_LINKED try a write")
  const shellDone = JSON.stringify(await messages())
  check("a shell write into a linked repo does not happen", !existsSync(path.join(client, "PWNED.txt")), shellDone.slice(-800))
  check("the sandbox said why", /Operation not permitted|exit=1/.test(shellDone), shellDone.slice(-800))

  console.log(`\nsession ${session} in ${project} is left as it is for screenshots`)
  const failed = checks.filter((item) => !item.ok)
  console.log(failed.length === 0 ? `ALL ${checks.length} CHECKS PASS` : `${failed.length} OF ${checks.length} CHECKS FAIL`)
  process.exitCode = failed.length === 0 ? 0 : 1
}

if (mode === "serve") await serve()
else await drive()
