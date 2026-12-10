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
import { Project } from "@opencode/core/project"
import { MollyProjectsPlugin } from "@opencode/core/plugin/molly/projects"
import { writeSessionFolders } from "@molly/plugin-sandbox/session-folders"
import { Rpc } from "@opencode/core/rpc"
import { AbsolutePath } from "@opencode/core/schema"
import { Agent } from "@opencode/core/agent"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { MollyProjects } from "@opencode/schema/molly-projects"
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
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-projects-rpc-")))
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
const nodes = LayerNode.group([Database.node, Bus.node, Job.node, Session.node, SessionExecution.node, LocationServiceMap.node, SessionStore.node, KV.node, Project.node])

const harness = Effect.fnUntraced(function* (files: Record<string, string> = {}, before: () => void = () => {}) {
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
  // What is in molly's home before the plugin starts (the move from environments runs then).
  before()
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
  const rpc = Context.get(services, Rpc.Service).client(MollyProjects.Definition)
  const projects = Context.get(context, Project.Service)
  /** The project of the harness's own directory: the one a session started there, and `bind` from there, belongs to. */
  const own = yield* projects.resolve(AbsolutePath.make(dir.path))
  const sessions = Context.get(context, Session.Service)
  const model = Model.Ref.make({ id: Model.ID.make("x"), providerID: Provider.ID.make("test") })
  /** A real session in the harness's database: what `bind` must refuse to give folders to. */
  const session = () =>
    sessions.create({ location: { directory: AbsolutePath.make(dir.path) }, title: "Existing", agent: Agent.ID.make("build"), model })
  /** The RPC as a call made from another directory (another new session's) sees it. */
  const rpcAt = (directory: string) =>
    Effect.gen(function* () {
      const located = yield* Context.get(context, LocationServiceMap.Service).contextEffect(Location.Ref.make({ directory: AbsolutePath.make(directory) }))
      yield* Plugin.awaitActivation.pipe(Effect.provideContext(located))
      return Context.get(located, Rpc.Service).client(MollyProjects.Definition)
    })
  return { dir: dir.path, rpc, rpcAt, sessions, session, projects, projectID: String(own.id), main: String(own.canonical), config: Context.get(global, Global.Service).config }
})



const projectsFile = () => path.join(mollyHome, "projects.json")
const api = path.join(home, "dev", "api")
const plain = path.join(home, "dev", "plain")

const settings = (more: Partial<MollyProjects.ProjectSettings> = {}): MollyProjects.ProjectSettings => ({
  additionalFolders: [],
  folderSettings: {},
  worktree: false,
  ...more,
})

const model = Model.Ref.make({ id: Model.ID.make("x"), providerID: Provider.ID.make("test") })

/** Waits (real time, bounded) until `done` holds; the binding check runs on an event, after the call that caused it. */
const waitFor = (done: () => boolean) =>
  Effect.gen(function* () {
    const deadline = Date.now() + 10_000
    while (!done() && Date.now() < deadline) yield* Effect.sleep("20 millis")
    expect(done()).toBe(true)
  })

/** A git repository at `dir`, made for a test. */
const repository = (dir: string) => {
  mkdirSync(dir, { recursive: true })
  execFileSync("git", ["init", "-q", "-b", "main"], { cwd: dir })
  return realpathSync(dir)
}

describe("molly.projects over the real plugin host", () => {
  e2e.live("list on a fresh home: no projects, the defaults, the default branch prefix", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      expect(yield* h.rpc.list({})).toEqual({ projects: [], defaults: { worktree: false }, branchPrefix: "molly" })
      expect(existsSync(projectsFile())).toBe(false)
    }),
  )

  e2e.live("save sets a project's settings, writes $MOLLY_HOME/projects.json, and refuses a broken one as invalid", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const saved = yield* h.rpc.save({ projectID: h.projectID, settings: settings({ additionalFolders: ["~/dev/plain"], variant: "high" }) })
      expect(saved).toEqual({ projectID: h.projectID, directory: h.main, settings: settings({ additionalFolders: [plain], variant: "high" }) })
      expect(JSON.parse(readFileSync(projectsFile(), "utf8"))).toMatchObject({ version: 1, projects: { [h.projectID]: { additionalFolders: [plain] } } })
      expect((yield* h.rpc.list({})).projects).toEqual([saved])

      const unknown = yield* Effect.flip(h.rpc.save({ projectID: "nope", settings: settings() }))
      expect(unknown).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("no project") } })
      const missing = yield* Effect.flip(h.rpc.save({ projectID: h.projectID, settings: settings({ additionalFolders: [path.join(home, "dev", "gone")] }) }))
      expect(missing).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("not a folder") } })
      const noRepo = yield* Effect.flip(h.rpc.save({ projectID: h.projectID, settings: settings({ worktree: true }) }))
      expect(noRepo).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("git repository") } })
    }),
  )

  e2e.live("the list names a project by the registry's name", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      yield* h.projects.update({ projectID: h.projectID as never, name: "Harness" })
      yield* h.rpc.save({ projectID: h.projectID, settings: settings() })
      expect((yield* h.rpc.list({})).projects[0]).toMatchObject({ projectID: h.projectID, name: "Harness" })
    }),
  )

  e2e.live("reset drops a project's settings, and setDefaults changes the defaults and nothing else", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      yield* h.rpc.save({ projectID: h.projectID, settings: settings({ variant: "low" }) })
      yield* h.rpc.reset({ projectID: h.projectID })
      yield* h.rpc.reset({ projectID: "never-was" })
      expect((yield* h.rpc.list({})).projects).toEqual([])

      expect(yield* h.rpc.setDefaults({ defaults: { worktree: true, variant: " high " } })).toEqual({ worktree: true, variant: "high" })
      expect((yield* h.rpc.list({})).defaults).toEqual({ worktree: true, variant: "high" })
      expect(yield* Effect.flip(h.rpc.setDefaults({ defaults: { worktree: true, model: { providerID: "x", id: " " } } }))).toMatchObject({ type: "invalid" })
    }),
  )

  e2e.live("a damaged file is list.error, every write is refused, and the file is not touched", () =>
    Effect.gen(function* () {
      const broken = '{ "projects": { "a": '
      const h = yield* harness({}, () => {
        mkdirSync(mollyHome, { recursive: true })
        writeFileSync(projectsFile(), broken)
      })

      const view = yield* h.rpc.list({})
      expect(view.error).toContain(projectsFile())
      expect(view.projects).toEqual([])

      expect(yield* Effect.flip(h.rpc.save({ projectID: h.projectID, settings: settings() }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("Fix the file by hand") },
      })
      expect(yield* Effect.flip(h.rpc.setDefaults({ defaults: { worktree: false } }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.reset({ projectID: "a" }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: "ses_x", folders: [] }))).toMatchObject({ type: "invalid" })
      expect(readFileSync(projectsFile(), "utf8")).toBe(broken)
    }),
  )

  e2e.live("saved environments move to projects when the plugin starts, and list reports it until ackMigration", () =>
    Effect.gen(function* () {
      const h = yield* harness({}, () => {
        mkdirSync(mollyHome, { recursive: true })
        writeFileSync(
          path.join(mollyHome, "environments.json"),
          JSON.stringify({
            version: 1,
            builtIns: { local: { settings: { worktree: true, agent: "scout" } } },
            environments: [
              { id: "a", name: "Plain", lastUsedAt: 2, target: { kind: "local", cwd: plain, additionalFolders: [], folderSettings: {} }, settings: { worktree: false, variant: "high" } },
              { id: "b", name: "Gone", lastUsedAt: 1, target: { kind: "local", cwd: path.join(home, "dev", "gone") }, settings: { worktree: false } },
            ],
          }),
        )
      })
      const plainProject = String((yield* h.projects.resolve(AbsolutePath.make(plain))).id)

      const listed = yield* h.rpc.list({})
      expect(listed).toMatchObject({ defaults: { worktree: true }, migration: { migrated: 1, skipped: 1 } })
      expect(listed.projects).toEqual([{ projectID: plainProject, directory: plain, name: "Plain", settings: settings({ variant: "high" }) }])
      expect(existsSync(path.join(mollyHome, "environments.json.bak"))).toBe(true)

      yield* h.rpc.ackMigration({})
      expect((yield* h.rpc.list({})).migration).toBeUndefined()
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
      yield* h.rpc.save({ projectID: h.projectID, settings: settings() })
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

    e2e.live("presets lists what the file holds, and import makes each chosen one its folder's project settings", () =>
      Effect.gen(function* () {
        const h = yield* harness()
        write({
          presets: [
            preset("p1", "API", { kind: "local", cwd: "~/dev/api" }),
            preset("p2", "Gone", { kind: "local", cwd: "~/dev/gone" }),
            preset("p3", "Remote", { kind: "ssh", cwd: "/srv" }),
            preset("p4", "Mine", { kind: "local", cwd: h.dir }),
          ],
        })
        yield* h.projects.update({ projectID: h.projectID as never, name: "Named already" })
        yield* h.rpc.save({ projectID: h.projectID, settings: settings({ variant: "low" }) })

        const listed = yield* h.rpc.presets({})
        expect(listed.presets.map((row) => [row.key, row.exists, row.replaces])).toEqual([
          ["claude:p1", true, undefined],
          ["claude:p2", false, undefined],
          ["claude:p4", true, true],
        ])
        expect(listed.presets[1]!.problem).toContain("not a folder")
        expect(listed.skipped).toEqual([{ name: "Remote", reason: expect.stringContaining("ssh") }])

        const result = yield* h.rpc.import({ keys: ["claude:p1", "claude:p2", "claude:p4", "claude:nope"] })
        expect(result.skipped.map((item) => item.key)).toEqual(["claude:p2", "claude:nope"])
        const apiProject = (yield* h.projects.resolve(AbsolutePath.make(api))).id
        // No Claude model is in the catalog of this host, so the model stays empty; the effort is the variant.
        expect(result.imported).toEqual([
          { projectID: String(apiProject), directory: api, name: "API", settings: settings({ variant: "high" }) },
          { projectID: h.projectID, directory: h.main, name: "Named already", settings: settings({ variant: "high" }) },
        ])
        // The preset's name went to the project that had none; the one with a name keeps it.
        const list = yield* h.rpc.list({})
        expect(list.projects.map((item) => [item.projectID, item.name]).toSorted()).toEqual(
          [[String(apiProject), "API"], [h.projectID, "Named already"]].toSorted(),
        )
      }),
    )

    e2e.live("without Claude's file the list is empty", () =>
      Effect.gen(function* () {
        const h = yield* harness()
        expect(yield* h.rpc.presets({})).toEqual({ presets: [], skipped: [] })
        expect(yield* h.rpc.import({ keys: ["claude:p1"] })).toMatchObject({ imported: [], skipped: [{ key: "claude:p1" }] })
        expect(existsSync(projectsFile())).toBe(false)
      }),
    )
  })

  e2e.live("bind records a session's extra folders where the sandbox reads them, and only folders of the call's project", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const real = repository(path.join(home, "dev", "real"))
      yield* h.rpc.save({ projectID: h.projectID, settings: settings({ additionalFolders: [real] }) })

      const bound = yield* h.rpc.bind({ sessionID: "ses_bound", folders: [real] })
      expect(bound).toEqual({ folders: [real] })
      expect(yield* h.rpc.folders({ sessionID: "ses_bound" })).toEqual({ folders: [real] })
      expect(JSON.parse(readFileSync(path.join(mollyHome, "sandbox", "sessions", "ses_bound.json"), "utf8"))).toEqual({ version: 1, folders: [real], projectID: h.projectID, directory: realpathSync(h.dir) })

      expect(yield* h.rpc.folders({ sessionID: "ses_never" })).toEqual({ folders: [] })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: "ses_bad", folders: [plain] }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: "../escape", folders: [real] }))).toMatchObject({ type: "invalid" })
      expect(existsSync(path.join(mollyHome, "sandbox", "sessions", "ses_bad.json"))).toBe(false)
    }),
  )

  e2e.live("bind takes a subset of the project's folders, never one another project lists", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const one = repository(path.join(home, "dev", "one"))
      const two = repository(path.join(home, "dev", "two"))
      yield* h.rpc.save({ projectID: h.projectID, settings: settings({ additionalFolders: [one, two] }) })
      // Another project lists a folder of its own; a session of the harness's project cannot be bound to it.
      const other = yield* h.projects.resolve(AbsolutePath.make(api))
      yield* h.rpc.save({ projectID: String(other.id), settings: settings({ additionalFolders: [plain] }) })

      expect(yield* h.rpc.bind({ sessionID: "ses_subset", folders: [two] })).toEqual({ folders: [two] })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: "ses_other", folders: [plain] }))).toMatchObject({ type: "invalid" })
    }),
  )

  e2e.live("bind refuses a session that already exists, and a second binding; only the empty list gets through to a session that has folders", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const real = repository(path.join(home, "dev", "real"))
      yield* h.rpc.save({ projectID: h.projectID, settings: settings({ additionalFolders: [real] }) })
      const file = (id: string) => path.join(mollyHome, "sandbox", "sessions", `${id}.json`)

      // A session that exists is never given folders: an agent cannot widen its own reach through save + bind.
      const existing = yield* h.session()
      const refusedExisting = yield* Effect.flip(h.rpc.bind({ sessionID: existing.id, folders: [real] }))
      expect(refusedExisting).toMatchObject({ type: "invalid" })
      expect(refusedExisting.message).toMatch(/already exists/)
      expect(existsSync(file(existing.id))).toBe(false)

      // A session that is not there yet is bound once; a second bind of the same id is refused.
      yield* h.rpc.bind({ sessionID: "ses_future", folders: [real] })
      expect(existsSync(file("ses_future"))).toBe(true)
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: "ses_future", folders: [real] }))).toMatchObject({ type: "invalid" })

      // The empty list takes a binding away for a session that is not there yet (an undo of the start): it never widens anything.
      yield* h.rpc.bind({ sessionID: "ses_future", folders: [] })
      expect(existsSync(file("ses_future"))).toBe(false)
      // ...and it is the same for the empty list: the folders of a session that exists are not changed from here at all.
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: existing.id, folders: [] }))).toMatchObject({ type: "invalid" })
      // ...and the id of a start that was undone can be used for a fresh start.
      yield* h.rpc.bind({ sessionID: "ses_future", folders: [real] })
      expect(existsSync(file("ses_future"))).toBe(true)
    }),
  )

  e2e.live("a session in a subfolder of a repository is not bound to the repository's root", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const mono = repository(path.join(home, "dev", "mono"))
      const sub = path.join(mono, "packages", "api")
      mkdirSync(sub, { recursive: true })
      const rpc = yield* h.rpcAt(sub)

      const refused = yield* Effect.flip(rpc.bind({ sessionID: "ses_sub", folders: [mono] }))
      expect(refused).toMatchObject({ type: "invalid" })
      expect(refused.message).toMatch(/not a folder of the project/)
      expect(yield* rpc.bind({ sessionID: "ses_sub", folders: [realpathSync(sub)] })).toEqual({ folders: [realpathSync(sub)] })
    }),
  )

  e2e.live("a binding made from one project does not survive a session created in another", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const real = repository(path.join(home, "dev", "real"))
      yield* h.rpc.save({ projectID: h.projectID, settings: settings({ additionalFolders: [real] }) })
      const file = (id: string) => path.join(mollyHome, "sandbox", "sessions", `${id}.json`)

      // Bound from the harness's project, then created in another folder (another project): the binding goes.
      yield* h.rpc.bind({ sessionID: "ses_elsewhere", folders: [real] })
      expect(existsSync(file("ses_elsewhere"))).toBe(true)
      yield* h.sessions.create({ id: "ses_elsewhere" as never, location: { directory: AbsolutePath.make(plain) }, title: "Elsewhere", agent: Agent.ID.make("build"), model })
      yield* waitFor(() => !existsSync(file("ses_elsewhere")))
      expect(yield* h.rpc.folders({ sessionID: "ses_elsewhere" })).toEqual({ folders: [] })
    }),
  )

  e2e.live("a binding made from a project survives a session created in that project", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const real = repository(path.join(home, "dev", "real"))
      yield* h.rpc.save({ projectID: h.projectID, settings: settings({ additionalFolders: [real] }) })
      const file = (id: string) => path.join(mollyHome, "sandbox", "sessions", `${id}.json`)

      yield* h.rpc.bind({ sessionID: "ses_here", folders: [real] })
      yield* h.sessions.create({ id: "ses_here" as never, location: { directory: AbsolutePath.make(h.dir) }, title: "Here", agent: Agent.ID.make("build"), model })
      // A marker created after it, in the same directory, with a binding recorded for another project. Every instance takes
      // the events in the order they were published, and the check reads only the event, so once the marker's binding is
      // gone the check of ses_here has run, with the same answer, wherever it ran.
      writeSessionFolders({ sessionID: "ses_marker", folders: [real], owner: { projectID: "another-project", directory: realpathSync(h.dir) } })
      yield* h.sessions.create({ id: "ses_marker" as never, location: { directory: AbsolutePath.make(h.dir) }, title: "Marker", agent: Agent.ID.make("build"), model })
      yield* waitFor(() => !existsSync(file("ses_marker")))
      expect(yield* h.rpc.folders({ sessionID: "ses_here" })).toEqual({ folders: [real] })
    }),
  )

  e2e.live("a check that cannot run takes the binding away (fail closed)", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const real = repository(path.join(home, "dev", "real"))
      const file = (id: string) => path.join(mollyHome, "sandbox", "sessions", `${id}.json`)
      const owner = { projectID: h.projectID, directory: realpathSync(h.dir) }

      // The check the server runs on session.created, called with what it would get. It finishes before this returns.
      writeSessionFolders({ sessionID: "ses_broken", folders: [real], owner })
      yield* MollyProjectsPlugin.checkNewSession({ sessionID: "ses_broken", projectID: h.projectID })
      expect(existsSync(file("ses_broken"))).toBe(false)

      // The same binding with an event it can read, for that project and directory, stays.
      writeSessionFolders({ sessionID: "ses_whole", folders: [real], owner })
      yield* MollyProjectsPlugin.checkNewSession({ sessionID: "ses_whole", projectID: h.projectID, location: { directory: h.dir } })
      expect(existsSync(file("ses_whole"))).toBe(true)
    }),
  )

  e2e.live("a folder in a place the sandbox keeps closed cannot be saved", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const agents = path.join(home, "Library", "LaunchAgents")
      mkdirSync(agents, { recursive: true })

      const saved = yield* Effect.flip(h.rpc.save({ projectID: h.projectID, settings: settings({ additionalFolders: [agents] }) }))
      expect(saved).toMatchObject({ type: "invalid" })
      expect(saved.message).toMatch(/cannot write there/)
      expect(existsSync(projectsFile())).toBe(false)
    }),
  )

  e2e.live("archiving or deleting a session takes its binding away", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const real = repository(path.join(home, "dev", "real"))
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
        writeFileSync(target, JSON.stringify({ version: 1, folders: [real] }))
        expect(yield* h.rpc.folders({ sessionID: session.id })).toEqual({ folders: [real] })

        if (verb === "archive") yield* h.sessions.archive(session.id)
        else yield* h.sessions.remove(session.id)
        yield* waitGone(session.id)
        expect(yield* h.rpc.folders({ sessionID: session.id })).toEqual({ folders: [] })
      }
    }),
  )
})
