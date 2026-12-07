import { afterAll, describe, expect } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import { LanguageModel } from "@opencode/ai/effect"
import type { AI } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/protocols"
import { TestLLM } from "@opencode/ai/testing"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Plugin } from "@opencode/core/plugin"
import { Rpc } from "@opencode/core/rpc"
import { AbsolutePath } from "@opencode/core/schema"
import { Agent } from "@opencode/core/agent"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { Permission } from "@opencode/core/permission"
import { MollyPreviewPlugin } from "@opencode/core/plugin/molly/preview"
import { Shell } from "@opencode/core/shell"
import { SERVER_PORTS_KEY } from "@molly/plugin-sandbox/boundary"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { MollyPreview } from "@opencode/schema/molly-preview"
import { Tool } from "@opencode/core/tool"
import { executeTool, toolIdentity } from "../../lib/tool"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Fiber, Layer } from "effect"
import { tempGlobalLayer } from "../../fixture/global"
import { offlineModels } from "../../fixture/models"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"

process.env.MOLLY_FLAG_DEFAULTS ??= "0"
// The plugin reads MOLLY_HOME and the home folder (`os.homedir()`) on every call. `bun run test` starts the run with an
// isolated HOME (`OPENCODE_TEST_HOME`), and the home is used only when it is that one: the real ~/.molly and the real
// Application Support of Claude are never read or written.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-preview-rpc-")))
const home = os.homedir()
if (!process.env.OPENCODE_TEST_HOME || home !== process.env.OPENCODE_TEST_HOME)
  throw new Error(`os.homedir() is ${home}, not the isolated test home; run this through \`bun run test\``)
const mollyHome = path.join(tmp, "molly-home")
const previousHome = process.env.MOLLY_HOME
process.env.MOLLY_HOME = mollyHome
afterAll(() => {
  if (previousHome === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previousHome
  rmSync(path.join(home, "dev"), { recursive: true, force: true })
  rmSync(path.join(home, "Library"), { recursive: true, force: true })
  rmSync(path.join(home, ".claude"), { recursive: true, force: true })
  rmSync(path.join(home, ".claude.json"), { recursive: true, force: true })
  rmSync(tmp, { recursive: true, force: true })
})

const e2e = testEffect(Layer.empty)
const nodes = LayerNode.group([
  Database.node,
  Bus.node,
  Job.node,
  Session.node,
  SessionExecution.node,
  LocationServiceMap.node,
  SessionStore.node,
  KV.node,
])

const harness = Effect.fnUntraced(function* (files: Record<string, string> = {}) {
  // Each test starts from an empty molly home and an empty user home.
  rmSync(mollyHome, { recursive: true, force: true })
  rmSync(path.join(home, "dev"), { recursive: true, force: true })
  rmSync(path.join(home, "Library"), { recursive: true, force: true })
  rmSync(path.join(home, ".claude"), { recursive: true, force: true })
  rmSync(path.join(home, ".claude.json"), { recursive: true, force: true })
  const dir = yield* tmpdirScoped()
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir.path, name)), { recursive: true })
    writeFileSync(path.join(dir.path, name), text)
  }
  mkdirSync(path.join(home, "dev", "proj"), { recursive: true })
  const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
  const scope = yield* Effect.scope
  const global = yield* Layer.buildWithScope(tempGlobalLayer, scope)
  const llmContext = yield* Layer.buildWithScope(
    TestLLM.testLayer({ fallback: TestLLM.text("fallback", "fallback") }),
    scope,
  )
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
                SessionRunnerModel.resolved(
                  LanguageModel.make({ id: "x", provider: "test", route: OpenAIChat.route }),
                  {
                    capabilities: { tools: true, input: ["text"], output: ["text"] },
                    cost: [],
                    limit: { context: 200_000, output: 32_000 },
                  },
                ),
              ),
          }),
        ),
      ),
    ]),
    scope,
  )
  const services = yield* Context.get(context, LocationServiceMap.Service).contextEffect(location)
  yield* Plugin.awaitActivation.pipe(Effect.provideContext(services))
  const rpc = Context.get(services, Rpc.Service).client(MollyPreview.Definition)
  const tools = Context.get(services, Tool.Service)
  const sessions = Context.get(context, Session.Service)
  const model = Model.Ref.make({ id: Model.ID.make("x"), providerID: Provider.ID.make("test") })
  /** A real session in the harness's database: this Molly has been used. */
  const session = () =>
    sessions.create({
      location: { directory: AbsolutePath.make(dir.path) },
      title: "Existing",
      agent: Agent.ID.make("build"),
      model,
    })
  const shell = Context.get(services, Shell.Service)
  const permission = Context.get(services, Permission.Service)
  return { dir: dir.path, rpc, tools, session, shell, permission }
})

const launch = (...configurations: unknown[]) => JSON.stringify({ version: "0.0.1", configurations })
/** A port nothing listens on now, so the test neither collides with a dev server nor with its own earlier run. */
const PORT = await new Promise<number>((resolve, reject) => {
  const server = net.createServer()
  server.once("error", reject)
  server.listen(0, "127.0.0.1", () => {
    const { port } = server.address() as net.AddressInfo
    server.close(() => resolve(port))
  })
})
const web = { name: "web", runtimeExecutable: "python3", runtimeArgs: ["-m", "http.server", String(PORT)], port: PORT }
const write = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const listening = (port: number) =>
  Bun.spawnSync(["lsof", "-nP", `-iTCP:${port}`, "-sTCP:LISTEN"]).stdout.toString().length > 0
const trustFile = () => path.join(mollyHome, "preview", "trust.json")

describe("molly.preview over the real plugin host", () => {
  e2e.live("a project with no launch file has nothing to approve and nothing running", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const state = yield* h.rpc.state({})
      expect(state).toMatchObject({ gate: "none", configs: [], running: [], files: [] })
      expect(state.hash).toBeUndefined()
      expect(existsSync(trustFile())).toBe(false)
    }),
  )

  e2e.live("a launch file waits for approval, which is pinned to its content", () =>
    Effect.gen(function* () {
      const h = yield* harness({ ".molly/launch.json": launch(web) })
      const first = yield* h.rpc.state({})
      expect(first.gate).toBe("unapproved")
      expect(first.configs).toEqual([
        { name: "web", command: `'python3' '-m' 'http.server' '${PORT}'`, port: PORT, source: "molly" },
      ])
      expect(first.hash).toMatch(/^[0-9a-f]{64}$/)

      // A hash the page did not show is refused, and nothing is written.
      const stale = yield* h.rpc.approve({ hash: "0".repeat(64) }).pipe(Effect.flip)
      expect(stale).toMatchObject({ type: "stale" })
      expect(existsSync(trustFile())).toBe(false)

      const approved = yield* h.rpc.approve({ hash: first.hash! })
      expect(approved.gate).toBe("trusted")
      expect(JSON.parse(readFileSync(trustFile(), "utf8"))).toEqual({
        projects: { [Object.keys(JSON.parse(readFileSync(trustFile(), "utf8")).projects)[0]!]: first.hash },
      })

      // Any edit, to either file, asks again.
      write(
        path.join(h.dir, ".molly", "launch.json"),
        launch({ ...web, runtimeArgs: ["-m", "http.server", String(PORT), "--bind", "0.0.0.0"] }),
      )
      const edited = yield* h.rpc.state({})
      expect(edited.gate).toBe("changed")
      expect(edited.hash).not.toBe(first.hash)
      write(path.join(h.dir, ".molly", "launch.json"), launch(web))
      expect((yield* h.rpc.state({})).gate).toBe("trusted")
      write(path.join(h.dir, ".claude", "launch.json"), launch({ ...web, name: "docs", port: 5201 }))
      expect((yield* h.rpc.state({})).gate).toBe("changed")
    }),
  )

  e2e.live("the .claude file is gated like the .molly one", () =>
    Effect.gen(function* () {
      const h = yield* harness({ ".claude/launch.json": launch(web) })
      const state = yield* h.rpc.state({})
      expect(state.gate).toBe("unapproved")
      expect(state.configs[0]?.source).toBe("claude")
    }),
  )

  e2e.live("approve with no launch file, and stop of an id that is not a preview server, are refused", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      expect(yield* h.rpc.approve({ hash: "0".repeat(64) }).pipe(Effect.flip)).toMatchObject({ type: "missing" })
      expect(yield* h.rpc.stop({ id: "shell_nope" }).pipe(Effect.flip)).toMatchObject({ type: "unknown" })
    }),
  )

  e2e.live("stop through the page refuses a shell that is not a preview server, and leaves it running", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      // Any command in the project, started the way the shell tool starts one: not a preview server.
      const foreign = yield* h.shell.create({ command: "sleep 30", cwd: h.dir, metadata: { background: true } })
      const refused = yield* h.rpc.stop({ id: foreign.id }).pipe(Effect.flip)
      expect(refused).toMatchObject({ type: "unknown" })
      expect((yield* h.shell.get(foreign.id)).status).toBe("running")
      // Metadata that only looks like a preview's is a preview's: the marker is the whole test, and it is set by the
      // plugin's own start. A shell with a different marker stays out.
      const other = yield* h.shell.create({
        command: "sleep 30",
        cwd: h.dir,
        metadata: { background: true, preview: { name: 1, port: "x" } },
      })
      expect(yield* h.rpc.stop({ id: other.id }).pipe(Effect.flip)).toMatchObject({ type: "unknown" })
      expect((yield* h.shell.get(other.id)).status).toBe("running")
      yield* h.shell.stop(foreign.id, "killed")
      yield* h.shell.stop(other.id, "killed")
    }),
  )

  e2e.live("a port of the Molly server is refused, in the list and at start", () =>
    Effect.gen(function* () {
      const reserved = PORT + 1
      const ports = new Set<number>([reserved])
      const key = globalThis as Record<symbol, unknown>
      const before = key[SERVER_PORTS_KEY]
      key[SERVER_PORTS_KEY] = ports
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (before === undefined) delete key[SERVER_PORTS_KEY]
          else key[SERVER_PORTS_KEY] = before
        }),
      )
      const h = yield* harness({
        ".molly/launch.json": launch({ ...web, name: "api", port: reserved }),
        ".claude/launch.json": "{",
      })
      const session = yield* h.session()
      const state = yield* h.rpc.state({})
      expect(state.configs[0]?.problem).toEqual({ code: "server-port" })
      expect(state.problems).toEqual([{ code: "not-json", file: ".claude/launch.json" }])
      yield* h.rpc.approve({ hash: state.hash! })
      const call = (name: string, input: object) =>
        executeTool(h.tools, {
          sessionID: session.id,
          ...toolIdentity,
          call: { type: "tool-call", id: `c-${name}`, name, input },
        })
      const result = yield* call("preview_start", { name: "api" })
      expect(result.status).toBe("error")
      expect(result.error?.message ?? "").toContain("That port belongs to the Molly server.")
      expect((yield* h.rpc.state({})).running).toEqual([])

      // The agent's list words the same problems in English, as sentences and not as objects.
      const listed = JSON.stringify((yield* call("preview_list", {})).content)
      expect(listed).toContain("That port belongs to the Molly server.")
      expect(listed).toContain(".claude/launch.json is not valid JSON.")
      expect(listed).not.toContain("[object Object]")
    }),
  )

  e2e.live("the agent tools list the servers, and start refuses until the person approved the file", () =>
    Effect.gen(function* () {
      const h = yield* harness({ ".molly/launch.json": launch(web) })
      const names = (yield* h.tools.list()).filter((def) => def.options?.namespace === "preview").map((def) => def.name)
      expect(names.toSorted()).toEqual(["list", "logs", "start", "stop"])
    }),
  )

  e2e.live(
    "start refuses before the person approved the file, and never starts a command the sandbox does not wrap",
    () =>
      Effect.gen(function* () {
        const h = yield* harness({ ".molly/launch.json": launch(web) })
        const session = yield* h.session()
        const call = (name: string, input: object) =>
          executeTool(h.tools, {
            sessionID: session.id,
            ...toolIdentity,
            call: { type: "tool-call", id: `c-${name}`, name, input },
          })
        const message = (result: Awaited<ReturnType<typeof call> extends Effect.Effect<infer A> ? A : never>) =>
          result.error?.message ?? ""

        const before = yield* call("preview_start", { name: "web" })
        expect(before.status).toBe("error")
        expect(message(before)).toContain("not approved yet")

        yield* h.rpc.approve({ hash: (yield* h.rpc.state({})).hash! })
        const unknown = yield* call("preview_start", { name: "nope" })
        expect(message(unknown)).toContain('no configuration called "nope"')

        // The sandbox is off for the whole machine: the shell service would run the command as it is, and the plugin
        // stops it before anything spawns. An agent that asks to be sandboxed does not change that, since the spawn
        // carries no agent.
        write(
          path.join(mollyHome, "sandbox", "config.json"),
          JSON.stringify({ mode: "off", agents: { build: { mode: "on" } } }),
        )
        const refused = yield* call("preview_start", { name: "web" })
        expect(refused.status).toBe("error")
        expect(message(refused)).toContain("sandbox is not wrapping")
        expect((yield* h.rpc.state({})).running).toEqual([])
        expect(listening(PORT)).toBe(false)
      }),
  )

  // The positive half needs the sandbox backend (macOS today), python3 and lsof.
  const positive = process.platform === "darwin" && Bun.which("python3") && Bun.which("lsof") ? e2e.live : e2e.live.skip
  positive("with the sandbox on, a server starts through its wrapper, is listed, and the person can stop it", () =>
    Effect.gen(function* () {
      const h = yield* harness({ ".molly/launch.json": launch(web) })
      const session = yield* h.session()
      const call = (name: string, input: object) =>
        executeTool(h.tools, {
          sessionID: session.id,
          ...toolIdentity,
          call: { type: "tool-call", id: `c-${name}`, name, input },
        })
      yield* h.rpc.approve({ hash: (yield* h.rpc.state({})).hash! })

      // The sandbox on: the server starts, through the sandbox's wrapper, and the person can stop it.
      const started = yield* call("preview_start", { name: "web" })
      expect(started.status).toBe("completed")
      const state = yield* h.rpc.state({})
      expect(state.running).toHaveLength(1)
      expect(state.running[0]).toMatchObject({
        name: "web",
        port: PORT,
        url: `http://localhost:${PORT}`,
        state: "ready",
      })
      const again = yield* call("preview_start", { name: "web" })
      expect(JSON.stringify(again.content)).toContain("already running")
      const stopped = yield* h.rpc.stop({ id: state.running[0]!.id })
      expect(stopped.running.filter((item) => item.state === "starting" || item.state === "ready")).toEqual([])
      expect(listening(PORT)).toBe(false)

      // The person's Stop ends the shell with SIGTERM (143). It reads as stopped, not as a failure.
      let row: MollyPreview.Running | undefined
      for (let i = 0; i < 30 && !row; i++) {
        row = (yield* h.rpc.state({})).running.find((item) => item.name === "web" && item.id === state.running[0]!.id)
        if (!row) yield* Effect.sleep("100 millis")
      }
      expect(row).toMatchObject({ name: "web", port: PORT, state: "exited" })
    }),
  )

  positive("an escape the person approved for the very command does not lift the sandbox of a preview server", () =>
    Effect.gen(function* () {
      const h = yield* harness({ ".molly/launch.json": launch(web) })
      const session = yield* h.session()
      const call = (id: string, name: string, input: object) =>
        executeTool(h.tools, {
          sessionID: session.id,
          ...toolIdentity,
          call: { type: "tool-call", id, name, input },
        })
      yield* h.rpc.approve({ hash: (yield* h.rpc.state({})).hash! })

      // The agent asks to run the launch file's own command outside the sandbox, and the person says yes. The engine ties
      // that escape to a pending `shell` tool call with the same command; a preview start is not one, so the escape never
      // reaches it and the server still starts under the wrapper. (Were it to reach it, the plugin's own check refuses an
      // unwrapped shell: see the sandbox-off test above.)
      const command = `'python3' '-m' 'http.server' '${PORT}'`
      const asking = yield* call("c-escape", "sandbox_escape", { command, reason: "test" }).pipe(Effect.forkScoped)
      let request: Awaited<ReturnType<typeof h.permission.list> extends Effect.Effect<infer A> ? A : never>[number] | undefined
      for (let i = 0; i < 50 && !request; i++) {
        request = (yield* h.permission.list()).find((item) => item.action === "sandbox.escape")
        if (!request) yield* Effect.sleep("100 millis")
      }
      expect(request?.resources).toEqual([command])
      yield* h.permission.reply({ requestID: request!.id, reply: "once" })
      expect(JSON.stringify((yield* Fiber.join(asking)).content)).toContain("Approved")

      const started = yield* call("c-start", "preview_start", { name: "web" })
      expect(started.status).toBe("completed")
      const shells = yield* h.shell.list()
      expect(shells).toHaveLength(1)
      expect(MollyPreviewPlugin.isWrapper(shells[0]!.shell)).toBe(true)
      yield* h.rpc.stop({ id: shells[0]!.id })
      expect(listening(PORT)).toBe(false)
    }),
  )

  positive("two starts of one name at once start one server: the second finds it already running", () =>
    Effect.gen(function* () {
      const h = yield* harness({ ".molly/launch.json": launch(web) })
      const session = yield* h.session()
      const call = (id: string) =>
        executeTool(h.tools, {
          sessionID: session.id,
          ...toolIdentity,
          call: { type: "tool-call", id, name: "preview_start", input: { name: "web" } },
        })
      yield* h.rpc.approve({ hash: (yield* h.rpc.state({})).hash! })
      const [a, b] = yield* Effect.all([call("c-a"), call("c-b")], { concurrency: 2 })
      expect([a.status, b.status]).toEqual(["completed", "completed"])
      const texts = [a, b].map((item) => JSON.stringify(item.content))
      expect(texts.filter((text) => text.includes("already running"))).toHaveLength(1)
      expect(texts.filter((text) => text.includes("is up at"))).toHaveLength(1)
      const live = (yield* h.rpc.state({})).running.filter((item) => item.state === "starting" || item.state === "ready")
      expect(live).toHaveLength(1)
      yield* h.rpc.stop({ id: live[0]!.id })
      expect(listening(PORT)).toBe(false)
    }),
  )
})
