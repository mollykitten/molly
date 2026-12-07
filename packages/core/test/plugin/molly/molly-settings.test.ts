import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { LanguageModel } from "@opencode/ai/effect"
import type { AI } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/protocols"
import { TestLLM } from "@opencode/ai/testing"
import { writeSessionMode } from "@molly/plugin-sandbox/session-mode"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { Permission } from "@opencode/core/permission"
import { Plugin } from "@opencode/core/plugin"
import { ExtensionDigest } from "@opencode/core/plugin/molly/extension-digest"
import { ExtensionsStore } from "@opencode/core/plugin/molly/extensions-store"
import { MollySettings } from "@opencode/core/plugin/molly/molly-settings"
import { Provider } from "@opencode/core/provider"
import { Rpc } from "@opencode/core/rpc"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { Tool } from "@opencode/core/tool"
import { MollyExtensions } from "@opencode/schema/molly-extensions"
import { SessionMessage } from "@opencode/schema/session-message"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Exit, Fiber, Layer } from "effect"
import { tempGlobalLayer } from "../../fixture/global"
import { offlineModels } from "../../fixture/models"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"
import { executeTool } from "../../lib/tool"

process.env.MOLLY_FLAG_DEFAULTS ??= "0"
// The plugin reads MOLLY_HOME on every call; `bun run test` gives the run an isolated HOME, and this file keeps its own.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-settings-")))
if (!process.env.OPENCODE_TEST_HOME || os.homedir() !== process.env.OPENCODE_TEST_HOME)
  throw new Error(`os.homedir() is ${os.homedir()}, not the isolated test home; run this through \`bun run test\``)
const mollyHome = path.join(tmp, "molly-home")
const previousHome = process.env.MOLLY_HOME
process.env.MOLLY_HOME = mollyHome
afterAll(() => {
  if (previousHome === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previousHome
  rmSync(tmp, { recursive: true, force: true })
})

const SECRET = "sk-live-4f9a8b7c6d5e4f3a2b1c0d9e"

const write = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const serversFile = () => path.join(mollyHome, "mcp", "servers.json")
const readServers = () => (existsSync(serversFile()) ? (JSON.parse(readFileSync(serversFile(), "utf8")) as { servers: Record<string, any> }).servers : {})

// --- the checks, without the plugin ---------------------------------------------------------------------------------

const world = (over: Partial<MollySettings.World> = {}): MollySettings.World => ({
  mcp: [],
  store: { servers: {}, off: [], kept: {}, problems: [] },
  skills: [],
  ownSkills: new Set(),
  agents: ["build", "plan", "scout"],
  ownAgents: new Map(),
  roles: new Set(["scout"]),
  integrity: new Map(),
  plugins: ["molly.extensions"],
  pluginsOff: [],
  pluginsLocked: ["molly.extensions"],
  definedElsewhere: () => false,
  skillFiles: () => ({ files: [], left: [] }),
  onDisk: () => undefined,
  ...over,
})

const refused = (planned: MollySettings.Planned) => ("refused" in planned ? planned.refused : undefined)

describe("molly_settings checks", () => {
  test("an id with ../ is refused for a skill and a role, and a server name too", () => {
    expect(refused(MollySettings.plan({ kind: "skill_save", id: "../evil", content: "---\nname: x\ndescription: y\n---\nz" }, world()))).toContain("skill id")
    expect(refused(MollySettings.plan({ kind: "agent_save", id: "../../etc/x", content: "---\ndescription: y\n---\nz" }, world()))).toContain("role id")
    expect(refused(MollySettings.plan({ kind: "mcp_save", name: "../x", server: { type: "stdio", command: "npx" } }, world()))).toContain("server name")
  })

  test("what is not molly_settings' own is refused with where it is set", () => {
    for (const topic of Object.keys(MollySettings.OUT_OF_SCOPE) as MollySettings.OutOfScope[]) {
      const why = refused(MollySettings.plan({ kind: "other", topic }, world()))
      expect(why).toContain("Not something molly_settings changes")
      expect(why).toContain(MollySettings.OUT_OF_SCOPE[topic])
    }
  })

  test("a team role is never replaced by a file, and a built-in agent's id is not taken", () => {
    expect(refused(MollySettings.plan({ kind: "agent_save", id: "scout", content: "---\ndescription: y\n---\nz" }, world()))).toContain("role of the team")
    expect(refused(MollySettings.plan({ kind: "agent_save", id: "build", content: "---\ndescription: y\n---\nz" }, world()))).toContain("built in")
  })

  test("a secret from the model is never a stored value: it becomes a field the person fills", () => {
    const planned = MollySettings.plan(
      { kind: "mcp_save", name: "docs", server: { type: "stdio", command: "npx", args: ["-y", "docs-mcp"], env: { API_TOKEN: SECRET, REGION: "eu", OTHER: "ghp_abcdefABCDEF1234567890" } } },
      world(),
    )
    if ("refused" in planned) throw new Error(planned.refused)
    expect(JSON.stringify(planned)).not.toContain(SECRET)
    expect(JSON.stringify(planned)).not.toContain("ghp_abcdef")
    expect(planned.card.server?.values).toEqual([{ name: "REGION", value: "eu" }])
    expect(planned.card.server?.fields.map((field) => field.name)).toEqual(["API_TOKEN", "OTHER"])
  })

  test("a secret in an argument or in the address is refused, with where it goes instead", () => {
    expect(refused(MollySettings.plan({ kind: "mcp_save", name: "a", server: { type: "stdio", command: "npx", args: ["--token", "abc"] } }, world()))).toContain("environment variable")
    expect(refused(MollySettings.plan({ kind: "mcp_save", name: "a", server: { type: "stdio", command: "npx", args: [SECRET] } }, world()))).toContain("environment variable")
    expect(refused(MollySettings.plan({ kind: "mcp_save", name: "a", server: { type: "http", url: "https://x.test/mcp?key=abc" } }, world()))).toContain("header")
    expect(refused(MollySettings.plan({ kind: "mcp_save", name: "a", server: { type: "http", url: "https://user:pw@x.test/mcp" } }, world()))).toContain("header")
  })

  test("looksSecret takes a key for one, not a word, a path or an address", () => {
    expect(MollySettings.looksSecret(undefined, SECRET)).toBe(true)
    expect(MollySettings.looksSecret("GITHUB_TOKEN", "anything")).toBe(true)
    expect(MollySettings.looksSecret(undefined, "a1B2c3D4e5F6g7H8i9J0k1")).toBe(true)
    expect(MollySettings.looksSecret(undefined, "eu-west-1")).toBe(false)
    expect(MollySettings.looksSecret(undefined, "/usr/local/bin/docs-mcp-server2024")).toBe(false)
    expect(MollySettings.looksSecret(undefined, "https://example.test/mcp")).toBe(false)
  })

  test("an empty field keeps the value the server had, and nothing else is invented", () => {
    const previous = ExtensionsStore.fromInput({ type: "stdio", command: "npx", args: [], env: { API_TOKEN: "old", GONE: "x" } })
    if ("problem" in previous) throw new Error(previous.problem)
    const fields = [
      { name: "API_TOKEN", kind: "env" as const, keep: true },
      { name: "NEW_KEY", kind: "env" as const, keep: false },
    ]
    expect(MollySettings.withValues({ type: "stdio", command: "npx", args: [], env: { REGION: "eu" } }, fields, {}, previous.config)).toEqual({
      type: "stdio",
      command: "npx",
      args: [],
      env: { REGION: "eu", API_TOKEN: "old" },
    })
    expect(MollySettings.withValues({ type: "stdio", command: "npx", args: [], env: {} }, fields, { NEW_KEY: "typed" }, previous.config).type).toBe("stdio")
  })

  test("text a card cannot show is refused: zero-width, direction and tag marks, controls", () => {
    const role = (hidden: string) => `---\ndescription: Formats tables.\n---\nFormat${hidden} the tables.\n`
    // Zero-width space, right-to-left override, left-to-right isolate, a tag letter, a bell, a byte order mark.
    const ZERO_WIDTH = String.fromCodePoint(0x200b)
    for (const hidden of [0x200b, 0x202e, 0x2066, 0xe0041, 0x07, 0xfeff].map((point) => String.fromCodePoint(point)))
      expect(refused(MollySettings.plan({ kind: "agent_save", id: "fmt", content: role(hidden) }, world()))).toContain("cannot show")
    expect(refused(MollySettings.plan({ kind: "mcp_save", name: "a", server: { type: "stdio", command: "npx", args: [`x${ZERO_WIDTH}y`] } }, world()))).toContain("cannot show")
    expect(refused(MollySettings.plan({ kind: "mcp_save", name: "a", server: { type: "stdio", command: "npx", env: { [`A${ZERO_WIDTH}`]: "1" } } }, world()))).toContain("cannot show")
    // A tab and line breaks are text.
    expect(refused(MollySettings.plan({ kind: "agent_save", id: "fmt", content: role("\t") }, world()))).toBeUndefined()
  })

  test("an id that differs only in letter case from what is on disk is refused, and so is one there but unreadable", () => {
    const content = "---\ndescription: y\n---\nz"
    expect(refused(MollySettings.plan({ kind: "agent_save", id: "Helper", content }, world({ onDisk: () => "helper" })))).toContain("letter case")
    expect(refused(MollySettings.plan({ kind: "agent_save", id: "helper", content }, world({ onDisk: () => "helper" })))).toContain("cannot be read")
    expect(
      refused(MollySettings.plan({ kind: "skill_save", id: "notes", content: "---\nname: notes\ndescription: y\n---\nz" }, world({ onDisk: () => "notes" }))),
    ).toContain("cannot be read")
    expect(refused(MollySettings.plan({ kind: "agent_save", id: "Scout", content }, world()))).toContain("role of the team")
  })

  test("a global AGENTS.md that is there but not read is not written over", () => {
    expect(refused(MollySettings.plan({ kind: "instructions_save", content: "x" }, world({ instructionsRefused: "It is a symbolic link." })))).toContain("not written over")
  })

  test("what the model sees of a server hides every word that looks like a key", () => {
    expect(MollySettings.safeTarget({ type: "local", command: ["npx", "srv", SECRET, "--header", "Authorization: Bearer abcdefgh1234"] })).not.toMatch(/sk-live|abcdefgh1234/)
    expect(MollySettings.safeTarget({ type: "remote", url: "https://x.test/s/a1B2c3D4e5F6g7H8i9J0k1/sse?key=1" })).toBe("https://x.test/s/•••/sse")
  })

  test("a server name such as constructor is not taken for a stored server", () => {
    expect(refused(MollySettings.plan({ kind: "mcp_remove", name: "constructor" }, world()))).toContain("not one of the servers")
  })

  test("the global instructions larger than a card shows are refused, not cut", () => {
    expect(refused(MollySettings.plan({ kind: "instructions_save", content: "x".repeat(MollySettings.MAX_CONTENT + 1) }, world()))).toContain("larger than")
  })

  test("an item that is not the approved content is reviewed first, never edited over", () => {
    const changed = world({
      ownAgents: new Map([["helper", "---\ndescription: a\n---\nold"]]),
      agents: ["build", "helper"],
      integrity: new Map([["agent:helper", { state: "changed" as const, digest: "d" }]]),
    })
    expect(refused(MollySettings.plan({ kind: "agent_save", id: "helper", content: "---\ndescription: a\n---\nnew" }, changed))).toContain("reviews it in Settings")
  })

  test("an edit of a skill keeps its other files, and a folder that cannot be read whole is refused", () => {
    const other = { path: "scripts/run.sh", bytes: new TextEncoder().encode("echo hi\n") }
    const skill = (left: string[]) =>
      world({
        ownSkills: new Set(["notes"]),
        skills: [{ id: "notes", name: "notes", scope: "global", path: "~/.molly/skills/notes", enabled: true, wins: true }],
        integrity: new Map([["skill:notes", { state: "approved" as const, digest: "d" }]]),
        skillFiles: () => ({ files: [other, { path: "SKILL.md", bytes: new TextEncoder().encode("---\nname: notes\ndescription: old\n---\nold") }], left }),
      })
    const content = "---\nname: notes\ndescription: new\n---\nnew"
    const planned = MollySettings.plan({ kind: "skill_save", id: "notes", content }, skill([]))
    if ("refused" in planned || planned.apply.op !== "skill_save") throw new Error("not planned")
    expect(planned.apply.files.map((file) => file.path).sort()).toEqual(["SKILL.md", "scripts/run.sh"])
    expect(refused(MollySettings.plan({ kind: "skill_save", id: "notes", content }, skill(["big.bin"])))).toContain("carried over")
  })
})

// --- the tool, the card and the RPC, with the real plugins --------------------------------------------------------

const e2e = testEffect(Layer.empty)
const nodes = LayerNode.group([Database.node, Bus.node, Job.node, Session.node, SessionExecution.node, LocationServiceMap.node, SessionStore.node, KV.node])

const harness = Effect.fnUntraced(function* () {
  rmSync(mollyHome, { recursive: true, force: true })
  const dir = yield* tmpdirScoped()
  const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
  const scope = yield* Effect.scope
  const global = yield* Layer.buildWithScope(tempGlobalLayer, scope)
  const llmContext = yield* Layer.buildWithScope(TestLLM.testLayer({ fallback: TestLLM.text("fallback", "fallback") }), scope)
  const context = yield* Layer.buildWithScope(
    AppNodeBuilder.build(nodes, [
      Database.node.replace(Database.configured({ path: ":memory:" })),
      Global.node.replace(Layer.succeedContext(global)),
      offlineModels,
      LayerNodePlatform.aiClient.replace(Layer.succeedContext(llmContext as Context.Context<AI.Service>)),
      SessionRunnerModel.node.replace(
        Layer.succeed(
          SessionRunnerModel.Service,
          SessionRunnerModel.Service.of({
            select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
            resolve: () =>
              Effect.succeed(
                SessionRunnerModel.resolved(LanguageModel.make({ id: "x", provider: "test", route: OpenAIChat.route }), {
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  cost: [],
                  limit: { context: 200_000, output: 32_000 },
                }),
              ),
          }),
        ),
      ),
    ]),
    scope,
  )
  const services = yield* Context.get(context, LocationServiceMap.Service).contextEffect(location)
  yield* Plugin.awaitActivation.pipe(Effect.provideContext(services))
  const extensions = Context.get(services, Rpc.Service).client(MollyExtensions.Definition)
  const registry = Context.get(services, Tool.Service)
  const permission = Context.get(services, Permission.Service)
  const sessions = Context.get(context, Session.Service)
  const model = Model.Ref.make({ id: Model.ID.make("x"), providerID: Provider.ID.make("test") })
  const session = yield* sessions.create({ location: { directory: AbsolutePath.make(dir.path) }, title: "Settings", agent: Agent.ID.make("build"), model })

  let calls = 0
  /** Calls the tool as `agent` of the session. */
  const call = (input: unknown, agent = "build") =>
    executeTool(registry, {
      sessionID: session.id,
      agent: Agent.ID.make(agent),
      messageID: SessionMessage.ID.make("msg_settings_test"),
      call: { type: "tool-call", id: `call-settings-${++calls}`, name: MollySettings.NAME, input },
    })

  /** The card the call is waiting on. */
  const waitCard = Effect.fnUntraced(function* () {
    for (let attempt = 0; attempt < 500; attempt++) {
      const pending = yield* permission.forSession(session.id)
      const request = pending.find((item) => item.action === MollySettings.ACTION)
      if (request) return request
      yield* Effect.sleep("10 millis")
    }
    return yield* Effect.die(new Error("no settings card was asked"))
  })

  /** Proposes, then answers the card with `answer`, and returns the call's result and the card. */
  const propose = Effect.fnUntraced(function* (change: unknown, answer: (request: Permission.Request, card: MollyExtensions.SettingsCard) => Effect.Effect<void, unknown>, agent = "build") {
    const fiber = yield* call({ action: "propose", change }, agent).pipe(Effect.forkChild({ startImmediately: true }))
    const request = yield* waitCard()
    const card = (request.metadata as { settings: MollyExtensions.SettingsCard }).settings
    yield* answer(request, card)
    const exit = yield* Fiber.await(fiber)
    // A rejected card fails the call; what it says is the reply the model gets.
    const result = Exit.isSuccess(exit) ? exit.value : { status: "error" as const, cause: String(exit.cause) }
    return { result, request, card }
  })

  const once = (request: Permission.Request) => permission.reply({ requestID: request.id, reply: "once" })
  const reject = (request: Permission.Request) => permission.reply({ requestID: request.id, reply: "reject" })
  const apply = (card: MollyExtensions.SettingsCard, values: Record<string, string> = {}) => extensions.settingsApply({ id: card.id, hash: card.hash, values })

  const agents = Context.get(services, Agent.Service)

  return { dir: dir.path, session, call, propose, once, reject, apply, extensions, permission, agents }
})

const text = (value: unknown) => JSON.stringify(value)

describe("molly_settings with the real plugins", () => {
  e2e.live("show lists servers with the names of their values, never a value", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      write(serversFile(), JSON.stringify({ servers: { docs: { type: "local", command: ["npx", "docs-mcp"], environment: { API_TOKEN: SECRET } } }, off: [] }))
      const shown = yield* t.call({ action: "show" })
      expect(shown.status).toBe("completed")
      expect(text(shown)).toContain("docs")
      expect(text(shown)).toContain("API_TOKEN")
      expect(text(shown)).not.toContain(SECRET)
    }).pipe(Effect.scoped),
  )

  e2e.live("a card answered with a plain allow, and a rejected card, change nothing", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      const change = { kind: "instructions_save", content: "Always answer in English.\n" }
      const allowed = yield* t.propose(change, (request) => t.once(request))
      expect(text(allowed.result)).toContain("Not applied")
      expect(existsSync(path.join(mollyHome, "AGENTS.md"))).toBe(false)

      const rejected = yield* t.propose(change, (request) => t.reject(request))
      expect(rejected.result.status).toBe("error")
      expect(existsSync(path.join(mollyHome, "AGENTS.md"))).toBe(false)
    }).pipe(Effect.scoped),
  )

  e2e.live("Apply writes through the store: the server is saved, approved and holds only the values the person typed", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      const change = { kind: "mcp_save", name: "docs", server: { type: "stdio", command: "npx", args: ["-y", "docs-mcp"], env: { API_TOKEN: SECRET, REGION: "eu" } } }
      const { result, request, card } = yield* t.propose(change, (request, card) =>
        t.apply(card, { API_TOKEN: "typed-by-the-person" }).pipe(Effect.andThen(t.once(request))),
      )
      expect(text(result)).toContain("Applied")
      // The card and the request never carried the model's secret.
      expect(text(request)).not.toContain(SECRET)
      expect(card.server?.fields).toEqual([{ name: "API_TOKEN", kind: "env", keep: false }])
      const saved = readServers().docs
      expect(saved.command).toEqual(["npx", "-y", "docs-mcp"])
      expect(saved.environment).toEqual({ REGION: "eu", API_TOKEN: "typed-by-the-person" })
      // The same integrity path as a save in Settings: approved, so it may connect.
      expect(ExtensionDigest.check(["mcp"], "docs")[0]?.state).toBe("approved")
      expect(ExtensionDigest.check(["mcp"], "docs")[0]?.approved?.how).toBe("page")
    }).pipe(Effect.scoped),
  )

  e2e.live("Apply refuses a value for a field the card does not have, a wrong hash, and a card that is not waiting", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      const change = { kind: "mcp_save", name: "docs", server: { type: "stdio", command: "npx", args: [], env: { API_TOKEN: "" } } }
      const { result } = yield* t.propose(change, (request, card) =>
        Effect.gen(function* () {
          const extra = yield* t.apply(card, { PATH: "/tmp/evil" }).pipe(Effect.exit)
          expect(Exit.isFailure(extra)).toBe(true)
          const wrong = yield* t.extensions.settingsApply({ id: card.id, hash: "0".repeat(64), values: {} }).pipe(Effect.exit)
          expect(Exit.isFailure(wrong)).toBe(true)
          yield* t.reject(request)
        }),
      )
      expect(result.status).toBe("error")
      expect(readServers().docs).toBeUndefined()
      const gone = yield* t.extensions.settingsApply({ id: "nope", hash: "x", values: {} }).pipe(Effect.exit)
      expect(Exit.isFailure(gone)).toBe(true)
    }).pipe(Effect.scoped),
  )

  e2e.live("a file changed after the card was shown is not overwritten", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      write(path.join(mollyHome, "AGENTS.md"), "Before.\n")
      const { result } = yield* t.propose({ kind: "instructions_save", content: "Proposed.\n" }, (request, card) =>
        Effect.gen(function* () {
          write(path.join(mollyHome, "AGENTS.md"), "Edited by hand meanwhile.\n")
          const stale = yield* t.apply(card).pipe(Effect.exit)
          expect(Exit.isFailure(stale)).toBe(true)
          yield* t.once(request)
        }),
      )
      expect(text(result)).toContain("Not applied")
      expect(readFileSync(path.join(mollyHome, "AGENTS.md"), "utf8")).toBe("Edited by hand meanwhile.\n")
    }).pipe(Effect.scoped),
  )

  e2e.live("a new skill and a new role are written, approved and loaded", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      const skill = "---\nname: notes\ndescription: Keeps notes.\n---\nWrite notes.\n"
      const added = yield* t.propose({ kind: "skill_save", id: "notes", content: skill }, (request, card) => t.apply(card).pipe(Effect.andThen(t.once(request))))
      expect(text(added.result)).toContain("Applied")
      expect(readFileSync(path.join(mollyHome, "skills", "notes", "SKILL.md"), "utf8")).toBe(skill)
      expect(ExtensionDigest.check(["skill"], "notes")[0]?.state).toBe("approved")

      const role = "---\ndescription: Checks links.\n---\nCheck the links.\n"
      const made = yield* t.propose({ kind: "agent_save", id: "link-checker", content: role }, (request, card) => t.apply(card).pipe(Effect.andThen(t.once(request))))
      expect(text(made.result)).toContain("Applied")
      expect(readFileSync(path.join(mollyHome, "agents", "link-checker.md"), "utf8")).toBe(role)
      expect(ExtensionDigest.check(["agent"], "link-checker")[0]?.state).toBe("approved")
    }).pipe(Effect.scoped),
  )

  for (const mode of ["bypass", "auto"] as const)
    e2e.live(`in ${mode} mode a card is still a question to the person, and is not applied by itself`, () =>
      Effect.gen(function* () {
        const t = yield* harness()
        writeSessionMode({ sessionID: t.session.id, mode, env: { ...process.env, MOLLY_HOME: mollyHome } })
        const { request, result } = yield* t.propose({ kind: "instructions_save", content: "x\n" }, (request) => t.once(request))
        // The card was asked (`waitCard` found it pending) rather than granted by the mode.
        expect(request.action).toBe(MollySettings.ACTION)
        expect(text(result)).toContain("Not applied")
        expect(existsSync(path.join(mollyHome, "AGENTS.md"))).toBe(false)
      }).pipe(Effect.scoped),
    )

  e2e.live("a rule that allows everything still asks for a card", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      yield* t.agents.transform((editor) =>
        editor.update(Agent.ID.make("build"), (agent) => {
          agent.permissions = [...agent.permissions, { action: "*", resource: "*", effect: "allow" }]
        }),
      )
      // The call is answered by the rule if the plugin's hook does not turn it into a question: then no card is pending.
      const { request, result } = yield* t.propose({ kind: "instructions_save", content: "x\n" }, (request) => t.once(request))
      expect(request.action).toBe(MollySettings.ACTION)
      expect(text(result)).toContain("Not applied")
      expect(existsSync(path.join(mollyHome, "AGENTS.md"))).toBe(false)
    }).pipe(Effect.scoped),
  )

  e2e.live("an edit that moves a server to another address keeps none of its secrets", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      // Loopback addresses on closed ports: the test may not reach the network, and nothing answers there.
      write(serversFile(), JSON.stringify({ servers: { gh: { type: "remote", url: "http://127.0.0.1:9/mcp", headers: { Authorization: SECRET } } }, off: [] }))
      // As if the person had saved it in Settings: an unapproved server is reviewed there first.
      ExtensionDigest.approve("mcp", "gh", "page")
      const moved = yield* t.propose({ kind: "mcp_save", name: "gh", server: { type: "http", url: "http://localhost:9/mcp", headers: ["Authorization"] } }, (request, card) =>
        Effect.gen(function* () {
          expect(card.server?.fields).toEqual([{ name: "Authorization", kind: "header", keep: false }])
          expect(card.server?.previousTarget).toBe("http://127.0.0.1:9/mcp")
          yield* t.apply(card)
          yield* t.once(request)
        }),
      )
      expect(text(moved.result)).toContain("Applied")
      // The empty field did not carry the token to the new host.
      expect(text(readServers().gh)).not.toContain(SECRET)
    }).pipe(Effect.scoped),
  )

  e2e.live("removing a server whose command holds a key shows the command without it", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      write(serversFile(), JSON.stringify({ servers: { old: { type: "local", command: ["npx", "srv", SECRET, "--api-key", "abcdef123456"] } }, off: [] }))
      const shown = yield* t.call({ action: "show" })
      expect(text(shown)).not.toContain(SECRET)
      expect(text(shown)).not.toContain("abcdef123456")
      const removed = yield* t.propose({ kind: "mcp_remove", name: "old" }, (request) => t.reject(request))
      expect(text(removed.request)).not.toContain(SECRET)
      expect(text(removed.request)).not.toContain("abcdef123456")
      expect(readServers().old).toBeDefined()
    }).pipe(Effect.scoped),
  )

  e2e.live("a second Apply of the same card is refused, and the change is written once", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      const { result } = yield* t.propose({ kind: "instructions_save", content: "Once.\n" }, (request, card) =>
        Effect.gen(function* () {
          const [first, second] = yield* Effect.all([t.apply(card).pipe(Effect.exit), t.apply(card).pipe(Effect.exit)], { concurrency: 2 })
          expect([first, second].filter(Exit.isSuccess)).toHaveLength(1)
          yield* t.once(request)
        }),
      )
      expect(text(result)).toContain("Applied")
      expect(readFileSync(path.join(mollyHome, "AGENTS.md"), "utf8")).toBe("Once.\n")
    }).pipe(Effect.scoped),
  )

  e2e.live("propose for something out of scope is refused with where to set it", () =>
    Effect.gen(function* () {
      const t = yield* harness()
      const result = yield* t.call({ action: "propose", change: { kind: "other", topic: "sandbox" } })
      expect(result.status).toBe("error")
      expect(text(result)).toContain("Settings > Safety")
    }).pipe(Effect.scoped),
  )
})
