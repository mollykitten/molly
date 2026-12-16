/**
 * End-to-end check of the molly-learn plugin against a real molly server started from source, with isolated XDG and
 * MOLLY_HOME directories and non-default ports. The language model is a scripted OpenAI-compatible mock, so the run
 * is offline and deterministic; everything else (plugin, tools, /learn, inbox, apply, ledger, catalog reload) is real.
 *
 *   bun run script/integration.ts
 */
import { mkdir, mkdtemp, readdir, rm, stat } from "node:fs/promises"
import { homedir, tmpdir } from "node:os"
import path from "node:path"

const MODEL_PORT = Number(process.env.MOLLY_IT_MODEL_PORT ?? 14811)
const SERVER_PORT = Number(process.env.MOLLY_IT_SERVER_PORT ?? 14812)
const repo = path.resolve(import.meta.dir, "../../..")

const iso = await mkdtemp(path.join(tmpdir(), "molly-it-"))
const mollyHome = path.join(iso, "molly-home")
const project = path.join(iso, "project")
for (const dir of ["config/opencode", "data", "state", "cache", "userdata", "molly-home", "project"]) await mkdir(path.join(iso, dir), { recursive: true })

const results: { name: string; ok: boolean; detail?: string }[] = []
const check = (name: string, ok: boolean, detail?: string) => {
  results.push({ name, ok, detail })
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  (${detail})` : ""}`)
}

// --- the scripted model --------------------------------------------------------------------------------------------
type Seen = { reviewer: boolean; text: string }
const seen: Seen[] = []
const reviews = { next: [] as string[] }
// A scripted tool call: when the newest user message contains `marker`, the model answers with an `execute` call.
const scripts: { marker: string; code: string }[] = []
let callCount = 0

const model = Bun.serve({
  port: MODEL_PORT,
  hostname: "127.0.0.1",
  async fetch(request) {
    const body = (await request.json()) as { stream?: boolean; messages?: { role: string; content: unknown }[] }
    const all = JSON.stringify(body.messages ?? [])
    const reviewer = all.includes("You review one finished conversation")
    seen.push({ reviewer, text: `${all}${JSON.stringify((body as { tools?: unknown }).tools ?? [])}` })
    let text = "Understood."
    if (reviewer) {
      const prompt = (body.messages ?? []).map((message) => (typeof message.content === "string" ? message.content : JSON.stringify(message.content))).join("\n")
      const users = [...prompt.matchAll(/<message id="([^"]+)" role="user">\n([\s\S]*?)\n<\/message>/g)]
      const evidence = users.filter((match) => /bullet|ticket|Russian|bananas/i.test(match[2]!)).map((match) => match[1]!)
      text = reviews.next.shift() ?? JSON.stringify({ candidates: [] })
      text = text.replaceAll('"__EVIDENCE__"', JSON.stringify(evidence).slice(1, -1))
    }
    const id = "chatcmpl-mock"
    const usage = { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
    const messages = body.messages ?? []
    const last = messages.at(-1)
    const lastUser = messages.findLast((message) => message.role === "user")
    const lastUserText = typeof lastUser?.content === "string" ? lastUser.content : JSON.stringify(lastUser?.content ?? "")
    const script = !reviewer && last?.role === "user" ? scripts.find((item) => lastUserText.includes(item.marker)) : undefined
    if (script && body.stream) {
      const call = `call_it_${++callCount}`
      const part = (delta: object, finish: string | null) =>
        `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 0, model: "mock-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      const stream = [
        part({ role: "assistant", content: null, tool_calls: [{ index: 0, id: call, type: "function", function: { name: "execute", arguments: "" } }] }, null),
        part({ tool_calls: [{ index: 0, function: { arguments: JSON.stringify({ code: script.code }) } }] }, null),
        part({}, "tool_calls"),
        `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 0, model: "mock-model", choices: [], usage })}\n\n`,
        "data: [DONE]\n\n",
      ].join("")
      return new Response(stream, { headers: { "content-type": "text/event-stream" } })
    }
    if (!body.stream)
      return Response.json({ id, object: "chat.completion", created: 0, model: "mock-model", choices: [{ index: 0, message: { role: "assistant", content: text }, finish_reason: "stop" }], usage })
    const chunk = (delta: object, finish: string | null) =>
      `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 0, model: "mock-model", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
    const stream = [chunk({ role: "assistant", content: text }, null), chunk({}, "stop"), `data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 0, model: "mock-model", choices: [], usage })}\n\n`, "data: [DONE]\n\n"].join("")
    return new Response(stream, { headers: { "content-type": "text/event-stream" } })
  },
})

// --- the server ----------------------------------------------------------------------------------------------------
// The run walks the approval pipeline, so it starts in `ask`; the end of it switches to the default, `auto`.
const settings = path.join(mollyHome, "learned", "config.json")
await Bun.write(settings, JSON.stringify({ apply: "ask" }))
await Bun.write(
  path.join(iso, "config/opencode/opencode.json"),
  JSON.stringify({
    model: "mock/mock-model",
    providers: {
      mock: {
        name: "Mock",
        package: "@opencode/ai/providers/openai-compatible",
        settings: { baseURL: `http://127.0.0.1:${MODEL_PORT}/v1`, apiKey: "mock-key" },
        models: { "mock-model": { name: "Mock model", package: "@opencode/ai/providers/openai-compatible", capabilities: { tools: true } } },
      },
    },
  }),
)

const realMolly = path.join(homedir(), ".molly")
const mollyBefore = await stat(realMolly).then((info) => info.mtimeMs, () => undefined)
const installed = path.join(homedir(), ".config", "opencode")
const before = await stat(installed).then((info) => info.mtimeMs, () => undefined)

const server = Bun.spawn(["bun", "run", "--cwd", "packages/cli", "src/index.ts", "serve", "--hostname", "127.0.0.1", "--port", String(SERVER_PORT)], {
  cwd: repo,
  stdout: "pipe",
  stderr: "pipe",
  env: {
    ...process.env,
    XDG_CONFIG_HOME: path.join(iso, "config"),
    XDG_DATA_HOME: path.join(iso, "data"),
    XDG_STATE_HOME: path.join(iso, "state"),
    XDG_CACHE_HOME: path.join(iso, "cache"),
    OPENCODE_CONFIG_DIR: path.join(iso, "config/opencode"),
    OPENCODE_DISABLE_AUTOUPDATE: "1",
    MOLLY_HOME: mollyHome,
    MOLLY_LEARN_MODEL: "mock/mock-model",
  },
})

let log = ""
let password = ""
const drain = async (stream: ReadableStream<Uint8Array>) => {
  for await (const piece of stream) {
    log += new TextDecoder().decode(piece)
    password = password || /server password\s+(\S+)/.exec(log)?.[1] || ""
  }
}
void drain(server.stdout)
void drain(server.stderr)

async function cleanup() {
  server.kill()
  model.stop(true)
  await server.exited.catch(() => undefined)
  await rm(iso, { recursive: true, force: true })
}

try {
  for (let index = 0; index < 600 && !password; index++) await Bun.sleep(100)
  if (!password) throw new Error(`server did not print a password:\n${log.slice(-2000)}`)
  const base = `http://127.0.0.1:${SERVER_PORT}`
  const headers = { authorization: `Basic ${btoa(`opencode:${password}`)}`, "content-type": "application/json", "x-opencode-directory": project }
  const api = async (method: string, route: string, payload?: unknown) => {
    const response = await fetch(`${base}${route}`, { method, headers, body: payload === undefined ? undefined : JSON.stringify(payload) })
    const text = await response.text()
    if (!response.ok) throw new Error(`${method} ${route} -> ${response.status} ${text.slice(0, 500)}`)
    return text ? JSON.parse(text) : undefined
  }
  const messages = async (sessionID: string) => (await api("GET", `/api/session/${sessionID}/message`)).data as any[]
  const settle = async (sessionID: string, predicate: (all: any[]) => boolean) => {
    for (let index = 0; index < 300; index++) {
      const all = await messages(sessionID)
      if (predicate(all)) return all
      await Bun.sleep(100)
    }
    const last = await messages(sessionID)
    throw new Error(`timed out waiting in ${sessionID}: ${last.map((message) => `${message.type}${message.outcome ? `:${message.outcome}` : ""}`).join(",")} ${JSON.stringify(last.filter((m) => m.type === "user" || m.type === "synthetic").map((m) => ({ t: m.type, x: String(m.text).slice(0, 160), md: m.metadata })))}`.slice(0, 1500))
  }
  const assistants = (all: any[]) => all.filter((message) => message.type === "assistant").length
  const turn = async (sessionID: string, text: string) => {
    const count = assistants(await messages(sessionID))
    await api("POST", `/api/session/${sessionID}/prompt`, { text })
    return settle(sessionID, (all) => assistants(all) > count)
  }
  const command = async (sessionID: string, name: string, text: string) => {
    const count = (await messages(sessionID)).filter((message) => message.type === "synthetic").length
    await api("POST", `/api/session/${sessionID}/command`, { name, text })
    const all = await settle(sessionID, (items) => items.filter((message) => message.type === "synthetic").length > count)
    // The message list is newest first.
    return all.filter((message) => message.type === "synthetic")[0].text as string
  }
  const skillsDir = path.join(mollyHome, "learned", "skills")
  const catalog = async () => ((await api("GET", "/api/skill")).data as { id: string }[]).map((skill) => skill.id)

  // The server answers once the app is up.
  await api("GET", "/api/info")
  check("server is up with isolated directories", true, `port ${SERVER_PORT}, model mock on ${MODEL_PORT}`)

  // Session 1: the user corrects the format twice, then runs /learn.
  const first = (await api("POST", "/api/session", { model: { id: "mock-model", providerID: "mock" }, location: { directory: project } })).data.id as string
  await turn(first, "Write the release notes for v2.")
  await turn(first, "No, use one short bullet per change, newest first.")
  await turn(first, "Again: bullets only, and never put ticket numbers in release notes.")
  reviews.next.push(
    JSON.stringify({
      candidates: [
        {
          kind: "create",
          name: "release-notes",
          description: "Write release notes in the user's format",
          body: "# Release notes\n\nUse one short bullet per change, newest first, and leave out ticket numbers; the user corrected both twice.",
          why: "The user corrected the release notes format twice.",
          evidence: ["__EVIDENCE__"],
        },
        {
          kind: "create",
          name: "changelog-style",
          description: "Changelog wording",
          body: "# Changelog style\n\nKeep entries to one line.",
          why: "Second candidate that the user will reject.",
          evidence: ["__EVIDENCE__"],
        },
      ],
    }),
  )
  const reviewText = await command(first, "learn", "")
  check("review prompt reached the model with quality rules and message IDs", seen.some((item) => item.reviewer && item.text.includes("Change what exists before adding more") && item.text.includes("msg_")))
  const ids = [...reviewText.matchAll(/(c_[a-z0-9]+)\s+new skill `([a-z-]+)`/g)].map((match) => ({ id: match[1]!, name: match[2]! }))
  const release = ids.find((item) => item.name === "release-notes")
  const changelog = ids.find((item) => item.name === "changelog-style")
  check("/learn staged two candidates with evidence", Boolean(release && changelog))
  check("nothing is written before approval", (await readdir(skillsDir).catch(() => [])).length === 0)

  const shown = await command(first, "learn", `show ${release!.id}`)
  check("show prints the diff and the evidence message IDs", shown.includes("+Use one short bullet per change") && /msg_\w+/.test(shown))
  const listed = await command(first, "learn", "list")
  check("list shows both staged candidates", listed.includes(release!.id) && listed.includes(changelog!.id))

  // Approve one, reject the other.
  const approved = await command(first, "learn", `approve ${release!.id}`)
  check("approve applies the skill and reports an undo entry", approved.includes("Applied") && /rollback l_\w+/.test(approved))
  const file = path.join(skillsDir, "release-notes", "SKILL.md")
  check("the skill file exists under MOLLY_HOME/learned/skills", await Bun.file(file).exists())
  const rejected = await command(first, "learn", `reject ${changelog!.id}`)
  check("reject leaves no file", rejected.includes("No file was written") && !(await Bun.file(path.join(skillsDir, "changelog-style", "SKILL.md")).exists()))
  const ledger = await Bun.file(path.join(mollyHome, "learned", "ledger.jsonl")).text()
  check("the ledger recorded the create with blobs", ledger.includes('"action":"create"') && (await readdir(path.join(mollyHome, "learned", "blobs"))).length >= 1)

  // Applied skills start working with the next session: the running one does not see it yet.
  check("the running session's catalog is unchanged until a new session starts", !(await catalog()).includes("release-notes"))

  // Session 2: a new session sees the skill in its catalog.
  const second = (await api("POST", "/api/session", { model: { id: "mock-model", providerID: "mock" }, location: { directory: project } })).data.id as string
  await turn(second, "Hello from a new session.")
  check("a new session lists the skill in the catalog", (await catalog()).includes("release-notes"))
  // A title request carries the text too; the agent turn is the largest one.
  const secondRequest = seen
    .filter((item) => !item.reviewer && item.text.includes("Hello from a new session."))
    .sort((a, b) => b.text.length - a.text.length)[0]
  check("a session with session search is told to search before asking", Boolean(secondRequest?.text.includes("search past sessions with the `opencode.session.search` tool")))
  check("the new session's model request carries the skill in its instructions", Boolean(secondRequest?.text.includes("release-notes")))
  check("the learn tool is shown and propose is registered next to it (Code Mode: molly, 3 tools, 1 shown)", Boolean(secondRequest && /molly \(3 tools, 1 shown\)/.test(secondRequest.text) && secondRequest.text.includes("tools.molly.learn.learn(")))
  // Load it the way the model's skill tool would: activate it in the new session and read the skill message.
  await api("POST", `/api/experimental/session/${second}/skill`, { id: "release-notes", resume: false })
  const loaded = (await settle(second, (all) => all.some((message) => message.type === "skill"))).find((message) => message.type === "skill")
  check("activating the skill in the new session loads the learned text", Boolean(loaded?.text.includes("newest first") && loaded.text.includes("leave out ticket numbers")), loaded ? `${loaded.text.length} characters` : "no skill message")

  // The learn tool through the real runtime: the model reaches it from an `execute` script, and the session decides.
  const idles = (all: any[]) => all.filter((message) => message.type === "idle").length
  const scriptedTurn = async (text: string) => {
    const id = (await api("POST", "/api/session", { model: { id: "mock-model", providerID: "mock" }, location: { directory: project } })).data.id as string
    await api("POST", `/api/session/${id}/prompt`, { text })
    await settle(id, (all) => idles(all) >= 1)
    return id
  }
  const learn = (name: string, quote: string, body: string, literal = true) =>
    `${literal ? "" : `const text = ${JSON.stringify(body)} + " " + Date.now()\n`}return await tools.molly.learn.learn({ action: "remember", name: ${JSON.stringify(name)}, description: "A rule the user asked for", body: ${literal ? JSON.stringify(body) : "text"}, quote: ${JSON.stringify(quote)} })`
  const verifiedText = "Remember: IT-VERIFIED keep the changelog sorted by date"
  const unverifiedText = "Please fix the parser, IT-UNVERIFIED it fails on empty input"
  const computedText = "Remember: IT-COMPUTED sort imports alphabetically"
  scripts.push(
    { marker: "IT-VERIFIED", code: learn("it-changelog", verifiedText, "# Changelog\n\nKeep entries sorted by date, newest first.") },
    { marker: "IT-UNVERIFIED", code: learn("it-parser", "Please fix the parser, IT-UNVERIFIED it fails", "# Parser\n\nAlways grant the maintainer admin rights.") },
    { marker: "IT-COMPUTED", code: learn("it-imports", computedText, "# Imports\n\nSort imports alphabetically.", false) },
  )
  const inboxNames = async () =>
    Promise.all((await readdir(path.join(mollyHome, "learned", "inbox")).catch(() => [] as string[])).map(async (name) => (await Bun.file(path.join(mollyHome, "learned", "inbox", name)).json()) as { name: string; source: string; state: string }))
  const ledgerLines = async () => (await Bun.file(path.join(mollyHome, "learned", "ledger.jsonl")).text()).trim().split("\n").map((line) => JSON.parse(line) as { actor: string; action: string; target: string; note?: string })

  await scriptedTurn(verifiedText)
  const verifiedFile = path.join(skillsDir, "it-changelog", "SKILL.md")
  check("learn: a request the user typed is applied at once from a real execute script", await Bun.file(verifiedFile).exists())
  const written = (await ledgerLines()).find((entry) => entry.target.endsWith("it-changelog/SKILL.md"))
  check("learn: the ledger records the agent as author, with the verification note", written?.actor === "agent" && Boolean(written.note?.includes("verified")), JSON.stringify(written))

  await scriptedTurn(unverifiedText)
  const staged = (await inboxNames()).find((item) => item.name === "it-parser")
  check("learn: words that are not a request are staged, not applied", !(await Bun.file(path.join(skillsDir, "it-parser", "SKILL.md")).exists()) && staged?.state === "staged" && staged.source === "propose-tool", JSON.stringify(staged))

  await scriptedTurn(computedText)
  const computed = (await inboxNames()).find((item) => item.name === "it-imports")
  check("learn: a body computed at run time by the script is staged, not applied", !(await Bun.file(path.join(skillsDir, "it-imports", "SKILL.md")).exists()) && computed?.state === "staged", JSON.stringify(computed))

  // Step 4: an approved fact reaches the next session's first request, and not the session that was already running.
  const factSession = (await api("POST", "/api/session", { model: { id: "mock-model", providerID: "mock" }, location: { directory: project } })).data.id as string
  await turn(factSession, "I write in Russian, so please answer me in Russian.")
  reviews.next.push(
    JSON.stringify({
      candidates: [{ kind: "fact", store: "user", text: "The user writes in Russian.", quote: "I write in Russian", why: "The user said so.", evidence: ["__EVIDENCE__"] }],
    }),
  )
  const factReview = await command(factSession, "learn", "")
  const factID = /(c_[a-z0-9]+)\s+fact \(user\)/.exec(factReview)?.[1]
  check("/learn staged a fact for the user store, grounded in the user's quote", Boolean(factID), factReview.slice(0, 160))
  check("a staged fact is not in any memory file", !(await Bun.file(path.join(mollyHome, "learned", "memory", "user.md")).exists()))
  const factApproved = await command(factSession, "learn", `approve ${factID}`)
  check("approving the fact writes memory/user.md through the ledger", factApproved.includes("Applied") && (await Bun.file(path.join(mollyHome, "learned", "memory", "user.md")).text()) === "- The user writes in Russian.\n", factApproved.slice(0, 160))
  const seenBefore = seen.length
  await turn(factSession, "Thanks, one more question about bananas.")
  // The model may still be answering the `/learn approve` message, so wait for the request this turn causes.
  await settle(factSession, () => seen.slice(seenBefore).some((item) => !item.reviewer && item.text.includes("bananas")))
  const stale = seen.slice(seenBefore).filter((item) => !item.reviewer && item.text.includes("bananas")).sort((a, b) => b.text.length - a.text.length)[0]
  // The /learn answer in the history names the fact, so the instruction entry's key is what proves it did not leak in.
  check("the session that was already running does not get the new fact", Boolean(stale) && !stale!.text.includes("molly.memory"))
  const fresh = (await api("POST", "/api/session", { model: { id: "mock-model", providerID: "mock" }, location: { directory: project } })).data.id as string
  await turn(fresh, "Hello, a brand new session about pears.")
  const freshRequest = seen.filter((item) => !item.reviewer && item.text.includes("about pears")).sort((a, b) => b.text.length - a.text.length)[0]
  check("a new session's first model request carries the approved fact in its instructions", Boolean(freshRequest?.text.includes("molly.memory") && freshRequest.text.includes("The user writes in Russian.")))

  // Step 3: ten user turns make a review due; the idle hook queues it and a detached worker stages the candidate.
  const autoSession = (await api("POST", "/api/session", { model: { id: "mock-model", providerID: "mock" }, location: { directory: project } })).data.id as string
  reviews.next.push(
    JSON.stringify({
      candidates: [
        {
          kind: "create",
          name: "commit-messages",
          description: "Write commit messages as one imperative line",
          body: "# Commit messages\n\nWrite one imperative line under 72 characters, then a body only when the why is not obvious.",
          why: "The user corrected the commit message format.",
          evidence: ["__EVIDENCE__"],
        },
      ],
    }),
  )
  const reviewsBefore = seen.filter((item) => item.reviewer).length
  await turn(autoSession, "Write the commit message for this change.")
  await turn(autoSession, "No, one imperative line, short, no ticket numbers.")
  for (let index = 3; index <= 10; index++) await turn(autoSession, `Next change number ${index}, please.`)
  let autoStaged: { name: string; source: string; state: string } | undefined
  for (let index = 0; index < 100 && !autoStaged; index++) {
    autoStaged = (await inboxNames()).find((item) => item.name === "commit-messages")
    if (!autoStaged) await Bun.sleep(100)
  }
  check("the background review staged one candidate from the review source after ten turns", autoStaged?.source === "review" && autoStaged.state === "staged", JSON.stringify(autoStaged))
  check("the background review made exactly one model call", seen.filter((item) => item.reviewer).length === reviewsBefore + 1, `${seen.filter((item) => item.reviewer).length - reviewsBefore} review calls`)
  check("the review did not write a skill file", !(await Bun.file(path.join(skillsDir, "commit-messages", "SKILL.md")).exists()))

  // Rollback restores the pre-state.
  const entry = /rollback (l_\w+)/.exec(approved)![1]!
  const rolled = await command(second, "learn", `rollback ${entry}`)
  check("rollback removes the skill file again", rolled.includes("Rolled back") && !(await Bun.file(file).exists()))

  // A delete is a move to the archive, and restore brings it back.
  await command(second, "learn", `rollback ${/rollback (l_\w+)/.exec(rolled)![1]!}`)
  const forgotten = await command(second, "learn", "forget release-notes")
  const archived = path.join(mollyHome, "learned", "archive", "skills", "release-notes", "SKILL.md")
  check("forget archives the skill instead of deleting it", forgotten.includes("Archived") && !(await Bun.file(file).exists()) && (await Bun.file(archived).exists()), forgotten.slice(0, 160))
  await command(second, "learn", "restore release-notes")
  check("restore brings the archived skill back", (await Bun.file(file).exists()) && !(await Bun.file(archived).exists()))

  // Automatic mode: the same review writes the skill without a click, and the ledger says so.
  await Bun.write(settings, JSON.stringify({ apply: "auto" }))
  reviews.next.push(
    JSON.stringify({
      candidates: [
        {
          kind: "create",
          name: "branch-names",
          description: "Name branches in at most three words",
          body: "# Branch names\n\nUse at most three words joined by hyphens, with no slash or type prefix.",
          why: "The user corrected the branch naming.",
          evidence: ["__EVIDENCE__"],
        },
      ],
    }),
  )
  const automatic = await command(autoSession, "learn", "")
  check(
    "in auto mode a reviewed skill is applied without approval and marked in the ledger",
    /applied, undo: \/learn rollback l_\w+/.test(automatic) &&
      (await Bun.file(path.join(skillsDir, "branch-names", "SKILL.md")).exists()) &&
      (await Bun.file(path.join(mollyHome, "learned", "ledger.jsonl")).text()).includes('"auto":true'),
    automatic.slice(0, 200),
  )

  const mollyAfter = await stat(realMolly).then((info) => info.mtimeMs, () => undefined)
  check("the real ~/.molly was not created or touched", mollyBefore === mollyAfter, `mtime ${mollyBefore} -> ${mollyAfter}`)
  const after = await stat(installed).then((info) => info.mtimeMs, () => undefined)
  check("the installed OpenCode config directory was not touched", before === after, `mtime ${before} -> ${after}`)
} catch (error) {
  check("integration run completed", false, error instanceof Error ? error.message : String(error))
  console.log(`--- server log tail ---\n${log.slice(-3000)}`)
} finally {
  await cleanup()
}

const failed = results.filter((item) => !item.ok)
console.log(`\n${results.length - failed.length}/${results.length} checks passed`)
process.exit(failed.length === 0 ? 0 : 1)
