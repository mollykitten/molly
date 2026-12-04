import { afterAll, describe, expect } from "bun:test"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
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
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Deferred, Effect, Layer, Stream } from "effect"
import { tempGlobalLayer } from "../../fixture/global"
import { offlineModels } from "../../fixture/models"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"

process.env.MOLLY_FLAG_DEFAULTS ??= "0"
// The plugin reads MOLLY_HOME and the home folder (`os.homedir()`) on every call. `bun run test` starts the run with an
// isolated HOME (`OPENCODE_TEST_HOME`), and the home is used only when it is that one: the real ~/.molly and the real
// Application Support of Claude are never read or written.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-environments-rpc-")))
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
  rmSync(tmp, { recursive: true, force: true })
})

const e2e = testEffect(Layer.empty)
const nodes = LayerNode.group([Database.node, Bus.node, Job.node, Session.node, SessionExecution.node, LocationServiceMap.node, SessionStore.node, KV.node])

const harness = Effect.fnUntraced(function* (files: Record<string, string> = {}) {
  // Each test starts from an empty molly home and an empty user home.
  rmSync(mollyHome, { recursive: true, force: true })
  rmSync(path.join(home, "dev"), { recursive: true, force: true })
  rmSync(path.join(home, "Library"), { recursive: true, force: true })
  const dir = yield* tmpdirScoped()
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir.path, name)), { recursive: true })
    writeFileSync(path.join(dir.path, name), text)
  }
  // Folders an environment can use, inside the temporary user home.
  for (const name of ["api", "plain"]) mkdirSync(path.join(home, "dev", name), { recursive: true })
  mkdirSync(path.join(home, "dev", "api", ".git"))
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
  const rpc = Context.get(services, Rpc.Service).client(MollyEnvironments.Definition)
  const sessions = Context.get(context, Session.Service)
  const model = Model.Ref.make({ id: Model.ID.make("x"), providerID: Provider.ID.make("test") })
  /** A real session in the harness's database: what `bind` must refuse to give folders to. */
  const session = () =>
    sessions.create({ location: { directory: AbsolutePath.make(dir.path) }, title: "Existing", agent: Agent.ID.make("build"), model })
  return { dir: dir.path, rpc, sessions, session, config: Context.get(global, Global.Service).config }
})



const envFile = () => path.join(mollyHome, "environments.json")
const api = path.join(home, "dev", "api")
const plain = path.join(home, "dev", "plain")

const input = (name: string, cwd: string, settings: MollyEnvironments.Settings = { worktree: false }): MollyEnvironments.EnvironmentInput => ({
  name,
  target: { kind: "local", cwd, additionalFolders: [], folderSettings: {} },
  settings,
})

describe("molly.environments over the real plugin host", () => {
  e2e.live("list on a fresh home: no environments, Local with defaults, the default branch prefix", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      expect(yield* h.rpc.list({})).toEqual({
        environments: [],
        local: { id: "local", name: "Local", settings: { worktree: false } },
        branchPrefix: "molly",
      })
      expect(existsSync(envFile())).toBe(false)
    }),
  )

  e2e.live("save creates and replaces, writes $MOLLY_HOME/environments.json, and refuses a broken one as invalid", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const created = yield* h.rpc.save({ environment: input("API", "~/dev/api", { worktree: true, branch: "feat/x" }) })
      expect(created).toMatchObject({ name: "API", target: { kind: "local", cwd: api }, settings: { worktree: true, branch: "feat/x" } })
      expect(JSON.parse(readFileSync(envFile(), "utf8"))).toMatchObject({ version: 1, environments: [{ id: created.id, name: "API" }] })

      const replaced = yield* h.rpc.save({ environment: { ...input("API v2", plain), id: created.id } })
      expect(replaced).toMatchObject({ id: created.id, name: "API v2", createdAt: created.createdAt })
      expect((yield* h.rpc.list({})).environments.map((item) => item.name)).toEqual(["API v2"])

      const duplicate = yield* Effect.flip(h.rpc.save({ environment: input("api V2", plain) }))
      expect(duplicate).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("already called") } })
      const missing = yield* Effect.flip(h.rpc.save({ environment: input("Gone", path.join(home, "dev", "gone")) }))
      expect(missing).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("not a folder") } })
      const noRepo = yield* Effect.flip(h.rpc.save({ environment: input("W", plain, { worktree: true }) }))
      expect(noRepo).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("git repository") } })
    }),
  )

  e2e.live("touch orders the list, remove drops one, and Local cannot be removed", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const one = yield* h.rpc.save({ environment: input("One", api) })
      yield* Effect.sleep("5 millis")
      const two = yield* h.rpc.save({ environment: input("Two", plain) })
      expect((yield* h.rpc.list({})).environments.map((item) => item.name)).toEqual(["Two", "One"])

      yield* Effect.sleep("5 millis")
      yield* h.rpc.touch({ id: one.id })
      expect((yield* h.rpc.list({})).environments.map((item) => item.name)).toEqual(["One", "Two"])

      yield* h.rpc.remove({ id: one.id })
      yield* h.rpc.remove({ id: "never-was" })
      expect((yield* h.rpc.list({})).environments.map((item) => item.id)).toEqual([two.id])
      expect(yield* Effect.flip(h.rpc.remove({ id: "local" }))).toMatchObject({ type: "invalid" })
    }),
  )

  e2e.live("setLocal changes the built-in Local's settings and nothing else", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      expect(yield* h.rpc.setLocal({ settings: { worktree: true, agent: "scout" } })).toEqual({
        id: "local",
        name: "Local",
        settings: { worktree: true, agent: "scout" },
      })
      expect((yield* h.rpc.list({})).local.settings).toEqual({ worktree: true, agent: "scout" })
      expect((yield* h.rpc.list({})).environments).toEqual([])
      expect(yield* Effect.flip(h.rpc.setLocal({ settings: { worktree: true, branch: "a b" } }))).toMatchObject({ type: "invalid" })
    }),
  )

  e2e.live("a damaged file is list.error, every write is refused, and the file is not touched", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const broken = '{ "environments": [ { "id": "a", '
      mkdirSync(mollyHome, { recursive: true })
      writeFileSync(envFile(), broken)

      const view = yield* h.rpc.list({})
      expect(view.error).toContain(envFile())
      expect(view.environments).toEqual([])

      expect(yield* Effect.flip(h.rpc.save({ environment: input("New", api) }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("Fix the file by hand") },
      })
      expect(yield* Effect.flip(h.rpc.setLocal({ settings: { worktree: false } }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.remove({ id: "a" }))).toMatchObject({ type: "invalid" })
      expect(readFileSync(envFile(), "utf8")).toBe(broken)
    }),
  )

  e2e.live("many saves at once all land", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const names = Array.from({ length: 12 }, (_, index) => `Env ${index}`)
      yield* Effect.all(names.map((name) => h.rpc.save({ environment: input(name, plain) })), { concurrency: "unbounded" })
      expect((yield* h.rpc.list({})).environments.map((item) => item.name).toSorted()).toEqual(names.toSorted())
    }),
  )

  e2e.live("changed is published after a write", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const seen = Deferred.makeUnsafe<void>()
      yield* h.rpc.events.subscribe("changed").pipe(
        Stream.runForEach(() => Deferred.succeed(seen, undefined)),
        Effect.forkScoped({ startImmediately: true }),
      )
      yield* h.rpc.save({ environment: input("Event", plain) })
      yield* Deferred.await(seen).pipe(Effect.timeout("5 seconds"))
    }),
  )

  describe("the import from Claude Desktop", () => {
    const presetsFile = () => path.join(home, "Library", "Application Support", "Claude", "ccd-session-presets.json")
    const write = (presets: unknown) => {
      mkdirSync(path.dirname(presetsFile()), { recursive: true })
      writeFileSync(presetsFile(), JSON.stringify(presets))
    }
    const preset = (id: string, name: string, target: Record<string, unknown>) => ({
      id,
      name,
      createdAt: 1000,
      lastUsedAt: 5000,
      target: { additionalFolders: [], folderSettings: {}, ...target },
      settings: { modelId: "claude-opus-4", effort: "high", worktree: false, branch: "" },
    })

    e2e.live("presets lists what the file holds, imports turn chosen ones into environments", () =>
      Effect.gen(function* () {
        const h = yield* harness()
        write({
          presets: [
            preset("p1", "API", { kind: "local", cwd: "~/dev/api" }),
            preset("p2", "Gone", { kind: "local", cwd: "~/dev/gone" }),
            preset("p3", "Remote", { kind: "ssh", cwd: "/srv" }),
          ],
        })
        yield* h.rpc.save({ environment: input("API", plain) })

        const listed = yield* h.rpc.presets({})
        expect(listed.presets.map((row) => [row.key, row.exists])).toEqual([
          ["claude:p1", true],
          ["claude:p2", false],
        ])
        expect(listed.presets[1]!.problem).toContain("not a folder")
        expect(listed.skipped).toEqual([{ name: "Remote", reason: expect.stringContaining("ssh") }])

        const result = yield* h.rpc.import({ keys: ["claude:p1", "claude:p2", "claude:nope"] })
        expect(result.imported.map((item) => item.name)).toEqual(["API (imported)"])
        // No Claude model is in the catalog of this host, so the model stays empty; the effort is the variant.
        expect(result.imported[0]).toMatchObject({ createdAt: 1000, lastUsedAt: 5000, target: { cwd: api }, settings: { variant: "high", worktree: false } })
        expect(result.imported[0]!.settings.model).toBeUndefined()
        expect(result.skipped.map((item) => item.key)).toEqual(["claude:p2", "claude:nope"])
        expect((yield* h.rpc.list({})).environments.map((item) => item.name).toSorted()).toEqual(["API", "API (imported)"])
      }),
    )

    e2e.live("without Claude's file the list is empty", () =>
      Effect.gen(function* () {
        const h = yield* harness()
        expect(yield* h.rpc.presets({})).toEqual({ presets: [], skipped: [] })
        expect(yield* h.rpc.import({ keys: ["claude:p1"] })).toMatchObject({ imported: [], skipped: [{ key: "claude:p1" }] })
        expect(existsSync(envFile())).toBe(false)
      }),
    )
  })

  e2e.live("bind records a session's extra folders where the sandbox reads them, and only folders the environment lists", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const real = path.join(home, "dev", "real")
      mkdirSync(real, { recursive: true })
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: real })
      const created = yield* h.rpc.save({
        environment: { ...input("Two folders", api), target: { kind: "local", cwd: api, additionalFolders: [real], folderSettings: {} } },
      })

      const bound = yield* h.rpc.bind({ environmentID: created.id, sessionID: "ses_bound", folders: [real] })
      expect(bound).toEqual({ folders: [realpathSync(real)] })
      expect(yield* h.rpc.folders({ sessionID: "ses_bound" })).toEqual({ folders: [realpathSync(real)] })
      expect(JSON.parse(readFileSync(path.join(mollyHome, "sandbox", "sessions", "ses_bound.json"), "utf8"))).toEqual({
        version: 1,
        folders: [realpathSync(real)],
      })

      expect(yield* h.rpc.folders({ sessionID: "ses_never" })).toEqual({ folders: [] })
      expect(yield* Effect.flip(h.rpc.bind({ environmentID: created.id, sessionID: "ses_bad", folders: [plain] }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.bind({ environmentID: "nope", sessionID: "ses_bad", folders: [real] }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.bind({ environmentID: created.id, sessionID: "../escape", folders: [real] }))).toMatchObject({ type: "invalid" })
      expect(existsSync(path.join(mollyHome, "sandbox", "sessions", "ses_bad.json"))).toBe(false)
    }),
  )

  e2e.live("bind refuses a session that already exists, and a second binding; only the empty list gets through to a session that has folders", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const real = path.join(home, "dev", "real")
      mkdirSync(real, { recursive: true })
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: real })
      const created = yield* h.rpc.save({
        environment: { ...input("Two folders", api), target: { kind: "local", cwd: api, additionalFolders: [real], folderSettings: {} } },
      })
      const file = (id: string) => path.join(mollyHome, "sandbox", "sessions", `${id}.json`)

      // A session that exists is never given folders: an agent cannot widen its own reach through save + bind.
      const existing = yield* h.session()
      const refusedExisting = yield* Effect.flip(h.rpc.bind({ environmentID: created.id, sessionID: existing.id, folders: [real] }))
      expect(refusedExisting).toMatchObject({ type: "invalid" })
      expect(refusedExisting.message).toMatch(/already exists/)
      expect(existsSync(file(existing.id))).toBe(false)

      // A session that is not there yet is bound once; a second bind of the same id is refused.
      yield* h.rpc.bind({ environmentID: created.id, sessionID: "ses_future", folders: [real] })
      expect(existsSync(file("ses_future"))).toBe(true)
      expect(yield* Effect.flip(h.rpc.bind({ environmentID: created.id, sessionID: "ses_future", folders: [real] }))).toMatchObject({ type: "invalid" })

      // The empty list takes a binding away for a session that is not there yet (an undo of the start): it never widens anything.
      yield* h.rpc.bind({ environmentID: created.id, sessionID: "ses_future", folders: [] })
      expect(existsSync(file("ses_future"))).toBe(false)
      // ...and it is the same for the empty list: the folders of a session that exists are not changed from here at all.
      expect(yield* Effect.flip(h.rpc.bind({ environmentID: created.id, sessionID: existing.id, folders: [] }))).toMatchObject({ type: "invalid" })
      // ...and the id of a start that was undone can be used for a fresh start.
      yield* h.rpc.bind({ environmentID: created.id, sessionID: "ses_future", folders: [real] })
      expect(existsSync(file("ses_future"))).toBe(true)
    }),
  )

  e2e.live("a folder in a place the sandbox keeps closed cannot be saved, nor bound", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const agents = path.join(home, "Library", "LaunchAgents")
      mkdirSync(agents, { recursive: true })

      const saved = yield* Effect.flip(
        h.rpc.save({ environment: { ...input("Agents", api), target: { kind: "local", cwd: api, additionalFolders: [agents], folderSettings: {} } } }),
      )
      expect(saved).toMatchObject({ type: "invalid" })
      expect(saved.message).toMatch(/cannot write there/)
      expect(existsSync(envFile())).toBe(false)
    }),
  )

  e2e.live("archiving or deleting a session takes its binding away", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const real = path.join(home, "dev", "real")
      mkdirSync(real, { recursive: true })
      execFileSync("git", ["init", "-q", "-b", "main"], { cwd: real })
      const created = yield* h.rpc.save({
        environment: { ...input("Two folders", api), target: { kind: "local", cwd: api, additionalFolders: [real], folderSettings: {} } },
      })
      const file = (id: string) => path.join(mollyHome, "sandbox", "sessions", `${id}.json`)
      const waitGone = (id: string) =>
        Effect.gen(function* () {
          for (let tries = 0; tries < 50 && existsSync(file(id)); tries++) yield* Effect.sleep("40 millis")
          expect(existsSync(file(id))).toBe(false)
        })

      // The binding exists before the session does (the window binds, then creates), so write the file, then make the session.
      for (const verb of ["archive", "remove"] as const) {
        const session = yield* h.session()
        const target = file(session.id)
        mkdirSync(path.dirname(target), { recursive: true })
        writeFileSync(target, JSON.stringify({ version: 1, folders: [realpathSync(real)] }))
        expect(yield* h.rpc.folders({ sessionID: session.id })).toEqual({ folders: [realpathSync(real)] })

        if (verb === "archive") yield* h.sessions.archive(session.id)
        else yield* h.sessions.remove(session.id)
        yield* waitGone(session.id)
        expect(yield* h.rpc.folders({ sessionID: session.id })).toEqual({ folders: [] })
      }
      expect(created.id.length).toBeGreaterThan(0)
    }),
  )
})
