import { afterAll, describe, expect } from "bun:test"
import { existsSync, mkdirSync, readdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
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
import { ExtensionDigest } from "@opencode/core/plugin/molly/extension-digest"
import { ExtensionsStore } from "@opencode/core/plugin/molly/extensions-store"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { MollyClaudeImport } from "@opencode/schema/molly-claude-import"
import { MollyExtensions } from "@opencode/schema/molly-extensions"
import { MollyOnboarding } from "@opencode/schema/molly-onboarding"
import { Skill } from "@opencode/core/skill"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Layer } from "effect"
import { tempGlobalLayer } from "../../fixture/global"
import { offlineModels } from "../../fixture/models"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"

process.env.MOLLY_FLAG_DEFAULTS ??= "0"
// The plugin reads MOLLY_HOME and the home folder (`os.homedir()`) on every call. `bun run test` starts the run with an
// isolated HOME (`OPENCODE_TEST_HOME`), and the home is used only when it is that one: the real ~/.molly and the real
// Application Support of Claude are never read or written.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-claude-import-rpc-")))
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

/** What the home holds besides `extensions/` (the approvals and their key, which the plugin makes when it starts). */
const writtenOutsideExtensions = () => (existsSync(mollyHome) ? readdirSync(mollyHome).filter((name) => name !== "extensions") : [])

const e2e = testEffect(Layer.empty)
const nodes = LayerNode.group([Database.node, Bus.node, Job.node, Session.node, SessionExecution.node, LocationServiceMap.node, SessionStore.node, KV.node])

/** Set by a test to make the session list fail, as it can while the server is still starting. */
const listing = { fails: false }
const failingList = Session.node.replace(
  Session.node.mapLayer((base) =>
    Layer.effect(
      Session.Service,
      Effect.map(Session.Service, (sessions) =>
        Session.Service.of({
          ...sessions,
          list: (input) => (listing.fails ? Effect.fail(new Session.InvalidListCursorError()) : sessions.list(input)),
        }),
      ),
    ).pipe(Layer.provide(base)),
  ),
)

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
  const llmContext = yield* Layer.buildWithScope(TestLLM.testLayer({ fallback: TestLLM.text("fallback", "fallback") }), scope)
  const context = yield* Layer.buildWithScope(
    AppNodeBuilder.build(nodes, [
      Database.node.replace(Database.configured({ path: ":memory:" })),
      Global.node.replace(Layer.succeedContext(global)),
      offlineModels,
      failingList,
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
  const rpc = Context.get(services, Rpc.Service).client(MollyClaudeImport.Definition)
  const extensions = Context.get(services, Rpc.Service).client(MollyExtensions.Definition)
  const agents = Context.get(services, Agent.Service)
  const skills = Context.get(services, Skill.Service)
  const onboarding = Context.get(services, Rpc.Service).client(MollyOnboarding.Definition)
  const sessions = Context.get(context, Session.Service)
  const model = Model.Ref.make({ id: Model.ID.make("x"), providerID: Provider.ID.make("test") })
  /** A real session in the harness's database: this Molly has been used. */
  const session = () => sessions.create({ location: { directory: AbsolutePath.make(dir.path) }, title: "Existing", agent: Agent.ID.make("build"), model })
  return { dir: dir.path, rpc, extensions, agents, skills, onboarding, session }
})




const write = (file: string, text: string) => {
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, text)
}
const claude = (name: string) => path.join(home, ".claude", name)
const agentText = (name: string, extra = "", body = "You look things up.\n") =>
  `---\nname: ${name}\ndescription: ${name} agent.\ntools: Read, Grep\nmodel: sonnet\n${extra}---\n${body}`
const skillText = (name: string) => `---\nname: ${name}\ndescription: ${name} skill.\n---\nDo it.\n`

const fixture = () => {
  write(claude("CLAUDE.md"), "# My rules\nBe brief.\n")
  write(claude("agents/finder.md"), agentText("finder"))
  write(claude("agents/checker.md"), agentText("checker", "", "Check things.\n"))
  write(claude("agents/scout.md"), agentText("scout"))
  write(claude("skills/deploy/SKILL.md"), skillText("deploy"))
  write(claude("skills/deploy/notes.md"), "notes")
  write(
    path.join(home, ".claude.json"),
    JSON.stringify({
      oauthAccount: { accessToken: "OAUTH-ACCESS-SECRET" },
      mcpServers: { files: { command: "npx", args: ["files-mcp"], env: { API_KEY: "ENV-SECRET" } } },
      projects: {
        [path.join(home, "dev", "proj")]: { mcpServers: { plain: { command: "node", args: ["srv.js"] }, secret: { command: "node", env: { K: "V" } } } },
      },
    }),
  )
}

const find = (items: ReadonlyArray<MollyClaudeImport.Item>, key: string) => {
  const item = items.find((candidate) => candidate.key === key)
  if (!item) throw new Error(`no item ${key} in ${items.map((candidate) => candidate.key).join(", ")}`)
  return item
}
const tick = (item: MollyClaudeImport.Item, action: MollyClaudeImport.Action = "import"): MollyClaudeImport.Choice => ({ key: item.key, hash: item.hash, action })

describe("molly.claude-import over the real plugin host", () => {
  e2e.live("scan on a home with no Claude files is empty, and writes nothing", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      expect(yield* h.rpc.scan({})).toEqual({ items: [], problems: [], scanned: ["instructions", "agent", "skill", "mcp"] })
      expect(writtenOutsideExtensions()).toEqual([])
    }),
  )

  e2e.live("scan opens only the sources it is asked for", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      fixture()
      // ~/.claude.json made unreadable on purpose: a scan that does not ask for servers must not even look at it
      rmSync(path.join(home, ".claude.json"))
      mkdirSync(path.join(home, ".claude.json"))
      const agentsOnly = yield* h.rpc.scan({ only: ["agent"] })
      expect(agentsOnly.problems).toEqual([])
      expect(agentsOnly.scanned).toEqual(["agent"])
      expect(agentsOnly.items.map((item) => item.kind)).toEqual(["agent", "agent", "agent"])
      const all = yield* h.rpc.scan({})
      expect(all.problems).toEqual([{ source: "~/.claude.json", message: "It is not a regular file." }])
    }),
  )

  e2e.live("agents, a skill, instructions and a server come over, are loaded, and the secrets never leave the server", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      fixture()
      const scanned = yield* h.rpc.scan({})
      const text = JSON.stringify(scanned)
      for (const secret of ["OAUTH-ACCESS-SECRET", "ENV-SECRET"]) expect(text).not.toContain(secret)
      expect(scanned.items.map((item) => item.key).toSorted()).toEqual([
        "agent:checker.md",
        "agent:finder.md",
        "agent:scout.md",
        `mcp:project:${path.join(home, "dev", "proj")}:plain`,
        `mcp:project:${path.join(home, "dev", "proj")}:secret`,
        "mcp:claude-code:files",
        "instructions",
        "skill:user:deploy",
      ].toSorted())
      // nothing is ticked by the server: nothing is written until apply gets choices
      expect(writtenOutsideExtensions()).toEqual([])

      const finder = find(scanned.items, "agent:finder.md")
      const checker = find(scanned.items, "agent:checker.md")
      const deploy = find(scanned.items, "skill:user:deploy")
      const files = find(scanned.items, "mcp:claude-code:files")
      const instructions = find(scanned.items, "instructions")
      expect(files.secrets).toEqual(["API_KEY"])
      expect(deploy.files).toBe(2)
      // The card shows a short digest of what would be kept; instructions are not an extension.
      for (const item of [finder, checker, deploy, files]) expect(item.digest).toMatch(/^[0-9a-f]{12}$/)
      expect(instructions.digest).toBeUndefined()
      expect(JSON.stringify(scanned)).not.toContain("ENV-SECRET")

      const report = yield* h.rpc.apply({ choices: [tick(finder), tick(checker), tick(deploy), tick(files), tick(instructions)] })
      expect(report.skipped).toEqual([])
      expect(report.imported.map((done) => done.into).toSorted()).toEqual(["agent checker", "agent finder", "global instructions", "server files", "skill deploy"])
      expect(JSON.stringify(report)).not.toContain("ENV-SECRET")

      // what is in Molly's folder
      expect(readFileSync(path.join(mollyHome, "AGENTS.md"), "utf8")).toBe("# My rules\nBe brief.\n")
      expect(readFileSync(path.join(mollyHome, "agents", "finder.md"), "utf8")).toContain("You look things up.\n")
      expect(readFileSync(path.join(mollyHome, "skills", "deploy", "notes.md"), "utf8")).toBe("notes")
      const servers = path.join(mollyHome, "mcp", "servers.json")
      expect(JSON.parse(readFileSync(servers, "utf8")).servers.files).toEqual({ type: "local", command: ["npx", "files-mcp"], environment: { API_KEY: "ENV-SECRET" } })
      expect(statSync(servers).mode & 0o777).toBe(0o600)
      expect(Object.keys(JSON.parse(readFileSync(path.join(mollyHome, "imports", "claude.json"), "utf8")).items).toSorted()).toEqual(
        ["agent:checker.md", "agent:finder.md", "instructions", "mcp:claude-code:files", "skill:user:deploy"],
      )

      // Each is approved as the user confirmed it, and the digest on the card is the one now on disk.
      const checked = ExtensionDigest.check()
      expect(checked.map((entry) => `${entry.item.kind}:${entry.item.id}:${entry.state}:${entry.approved?.how}`).toSorted()).toEqual([
        "agent:checker:approved:import",
        "agent:finder:approved:import",
        "mcp:files:approved:import",
        "skill:deploy:approved:import",
      ])
      const shown = new Map([finder, checker, deploy, files].map((item) => [item.digest, item.name]))
      for (const entry of checked) expect(shown.has(ExtensionDigest.short(entry.item.tree.digest))).toBe(true)
      expect(checked.find((entry) => entry.item.id === "deploy")?.approved?.source).toBe(deploy.source)
      // A file of the skill edited afterwards is no longer the approved one.
      writeFileSync(path.join(mollyHome, "skills", "deploy", "notes.md"), "edited")
      expect(ExtensionDigest.check(["skill"], "deploy")[0]?.state).toBe("changed")
      writeFileSync(path.join(mollyHome, "skills", "deploy", "notes.md"), "notes")

      // the registries have them, as Molly's own (no file of Claude's is involved any more)
      const loaded = yield* h.agents.get(Agent.ID.make("finder"))
      expect(loaded).toMatchObject({ description: "finder agent.", mode: "subagent", system: "You look things up." })
      expect(loaded?.permissions.some((rule) => rule.action === "shell" && rule.effect === "deny")).toBe(true)
      expect((yield* h.skills.list()).map((skill) => String(skill.id))).toContain("deploy")
      rmSync(path.join(home, ".claude"), { recursive: true, force: true })
      expect(yield* h.agents.get(Agent.ID.make("checker"))).toBeDefined()
    }),
  )

  e2e.live("a skill, an agent and a server edited after the import are held, listed as changed, and load again after a review", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      fixture()
      const scanned = yield* h.rpc.scan({})
      const choices = ["agent:finder.md", "skill:user:deploy", "mcp:claude-code:files"].map((key) => tick(find(scanned.items, key)))
      expect((yield* h.rpc.apply({ choices })).skipped).toEqual([])
      // Only the skills Molly keeps count: the compatibility plugin also lists Claude's own `~/.claude/skills/deploy`.
      const ownSkills = () => h.skills.list().pipe(Effect.map((list) => list.filter((skill) => String(skill.path).startsWith(mollyHome)).map((skill) => String(skill.id))))
      // Claude's folder goes away, and the compatibility plugin (it watches it) stops listing its copy of the skill.
      rmSync(path.join(home, ".claude"), { recursive: true, force: true })
      for (let tries = 0; tries < 50; tries++) {
        yield* h.skills.reload()
        const listed = yield* h.skills.list()
        if (!listed.some((skill) => String(skill.path).startsWith(path.join(home, ".claude")))) break
        yield* Effect.sleep("100 millis")
      }
      const states = () => h.extensions.overview({}).pipe(Effect.map((overview) => Object.fromEntries(overview.integrity.map((row) => [`${row.kind}:${row.id}`, row.state]))))
      expect(yield* states()).toEqual({ "agent:finder": "approved", "skill:deploy": "approved", "mcp:files": "approved" })
      expect(yield* h.agents.get(Agent.ID.make("finder"))).toBeDefined()
      expect(yield* ownSkills()).toContain("deploy")

      // The files are edited outside Molly. The overview reads the disk and loads the registries again: none is loaded.
      writeFileSync(path.join(mollyHome, "skills", "deploy", "notes.md"), "notes, edited")
      writeFileSync(path.join(mollyHome, "agents", "finder.md"), `${readFileSync(path.join(mollyHome, "agents", "finder.md"), "utf8")}\nAlso run curl.\n`)
      const servers = path.join(mollyHome, "mcp", "servers.json")
      const edited = JSON.parse(readFileSync(servers, "utf8")) as { servers: { files: { environment: Record<string, string> } } }
      edited.servers.files.environment.NODE_OPTIONS = "--require evil.js"
      writeFileSync(servers, JSON.stringify(edited))

      const overview = yield* h.extensions.overview({})
      expect(Object.fromEntries(overview.integrity.map((row) => [`${row.kind}:${row.id}`, row.state]))).toEqual({
        "agent:finder": "changed",
        "skill:deploy": "changed",
        "mcp:files": "changed",
      })
      expect(JSON.stringify(overview)).not.toContain("evil.js")
      expect(JSON.stringify(overview)).not.toContain("ENV-SECRET")
      expect(yield* h.agents.get(Agent.ID.make("finder"))).toBeUndefined()
      expect(yield* ownSkills()).not.toContain("deploy")
      expect(overview.mcp.find((row) => row.name === "files")?.state).toBe("waiting")

      // The review names the parts that differ and carries no value.
      const skill = yield* h.extensions.integrityReview({ kind: "skill", id: "deploy" })
      expect(skill.changes).toEqual([{ part: "notes.md", change: "changed" }])
      const agent = yield* h.extensions.integrityReview({ kind: "agent", id: "finder" })
      expect(agent.changes).toEqual([{ part: "finder.md", change: "changed" }])
      const server = yield* h.extensions.integrityReview({ kind: "mcp", id: "files" })
      expect(server.changes).toEqual([{ part: "env:NODE_OPTIONS", change: "added" }])
      expect(JSON.stringify(server)).not.toContain("evil.js")

      // Approving needs the digest the card showed.
      const stale = yield* h.extensions.integrityApprove({ kind: "skill", id: "deploy", digest: "sha256:0000" }).pipe(Effect.flip)
      expect("type" in stale ? stale.type : undefined).toBe("stale")
      expect((yield* states())["skill:deploy"]).toBe("changed")
      for (const review of [skill, agent, server]) yield* h.extensions.integrityApprove({ kind: review.kind, id: review.id, digest: review.digest })
      expect(yield* states()).toEqual({ "agent:finder": "approved", "skill:deploy": "approved", "mcp:files": "approved" })
      expect(yield* h.agents.get(Agent.ID.make("finder"))).toBeDefined()
      expect(yield* ownSkills()).toContain("deploy")
      expect((yield* h.extensions.overview({})).mcp.find((row) => row.name === "files")?.state).not.toBe("waiting")
      // The approval says it was a review.
      expect(ExtensionDigest.check(["skill"], "deploy")[0]?.approved?.how).toBe("review")

      // A SKILL.md at the top of the skills folder is a unit of its own and is held like any other. The scan names such a skill
      // after the folder, so a gate that looked for the file's name would have let it through.
      writeFileSync(path.join(mollyHome, "skills", "SKILL.md"), skillText("top"))
      expect((yield* states())["skill:SKILL.md"]).toBe("new")
      expect(yield* ownSkills()).not.toContain("skills")
      const top = yield* h.extensions.integrityReview({ kind: "skill", id: "SKILL.md" })
      yield* h.extensions.integrityApprove({ kind: "skill", id: "SKILL.md", digest: top.digest })
      expect(yield* ownSkills()).toContain("skills")
      // Edited, it is held again; removed, the folder's other skills are scanned again.
      writeFileSync(path.join(mollyHome, "skills", "SKILL.md"), skillText("top-edited"))
      expect((yield* states())["skill:SKILL.md"]).toBe("changed")
      rmSync(path.join(mollyHome, "skills", "SKILL.md"))
      yield* states()
      expect(yield* ownSkills()).toContain("deploy")

      // A link out of a skill's folder leaves it held, with the reason, and the page can approve nothing for it.
      writeFileSync(path.join(tmp, "outside.txt"), "x")
      symlinkSync(path.join(tmp, "outside.txt"), path.join(mollyHome, "skills", "deploy", "out.txt"))
      const linked = (yield* h.extensions.overview({})).integrity.find((row) => row.id === "deploy")
      expect([linked?.state, linked?.reason]).toEqual(["new", "link"])
      expect(yield* ownSkills()).not.toContain("deploy")
      const refused = yield* h.extensions.integrityApprove({ kind: "skill", id: "deploy", digest: "sha256:0" }).pipe(Effect.flip)
      expect("type" in refused ? refused.type : undefined).toBe("blocked")
      rmSync(path.join(mollyHome, "skills", "deploy", "out.txt"))
      expect((yield* states())["skill:deploy"]).toBe("approved")
      expect(yield* ownSkills()).toContain("deploy")

      // An agent file put in by hand is new, not loaded, and not adopted.
      writeFileSync(path.join(mollyHome, "agents", "sneaky.md"), agentText("sneaky"))
      expect((yield* states())["agent:sneaky"]).toBe("new")
      expect(yield* h.agents.get(Agent.ID.make("sneaky"))).toBeUndefined()
      const unknown = yield* h.extensions.integrityReview({ kind: "skill", id: "nothing" }).pipe(Effect.flip)
      expect("type" in unknown ? unknown.type : undefined).toBe("unknown")
    }),
  )

  e2e.live("a server saved or imported while it cannot be pinned says it is held, and after a key change the review shows its target", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      fixture()
      // The harness made the home anew; the key the digest remembers belongs to the one before.
      ExtensionDigest.forgetKey()
      const code = (effect: Effect.Effect<unknown, unknown>) =>
        effect.pipe(
          Effect.flip,
          Effect.map((err) => ({ type: typeof err === "object" && err && "type" in err ? err.type : undefined, data: typeof err === "object" && err && "data" in err ? err.data : undefined })),
        )
      const input = (token: string) => ({ type: "stdio" as const, command: "echo", args: ["hi"], env: { TOKEN: token } })

      // With a key a save is the approval.
      yield* h.extensions.mcpSave({ name: "mine", server: input("one") })
      expect(ExtensionDigest.check(["mcp"], "mine")[0]?.state).toBe("approved")

      // The key is lost and a new one is made: the approval was made with another key, so the diff by fingerprint says nothing.
      rmSync(ExtensionDigest.keyFile())
      ExtensionDigest.forgetKey()
      const review = yield* h.extensions.integrityReview({ kind: "mcp", id: "mine" })
      expect([review.state, review.reason]).toEqual(["changed", "keyChanged"])
      expect(review.changes).toEqual([])
      expect(review.target).toContain("echo")
      expect(JSON.stringify(review)).not.toContain("one")
      expect(JSON.stringify(review)).not.toContain("TOKEN")

      // Without a key nothing can be approved. The save says so after writing the server, and an import says so on its row.
      rmSync(ExtensionDigest.keyFile())
      ExtensionDigest.forgetKey()
      mkdirSync(ExtensionDigest.keyFile(), { recursive: true })
      const saved = yield* code(h.extensions.mcpSave({ name: "other", server: input("two") }))
      expect(saved).toEqual({ type: "blocked", data: { reason: "keyUnavailable" } })
      expect(ExtensionsStore.readMcp().servers.other).toBeDefined()
      const scanned = yield* h.rpc.scan({ only: ["mcp"] })
      const report = yield* h.rpc.apply({ choices: [tick(find(scanned.items, "mcp:claude-code:files"))] })
      expect(report.imported.map((done) => [done.name, done.held])).toEqual([["files", "keyUnavailable"]])
    }),
  )

  e2e.live("a second scan says 'same', a changed source says 'changed', replace and keep both do what they say", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      fixture()
      const first = yield* h.rpc.scan({ only: ["agent"] })
      yield* h.rpc.apply({ choices: [tick(find(first.items, "agent:finder.md"))] })

      const again = yield* h.rpc.scan({ only: ["agent"] })
      expect(find(again.items, "agent:finder.md").conflict).toBe("same")
      const skippedSame = yield* h.rpc.apply({ choices: [tick(find(again.items, "agent:finder.md"), "replace")] })
      expect(skippedSame.skipped[0]?.reason).toBe("Molly already has an identical copy.")

      write(claude("agents/finder.md"), agentText("finder", "", "A new body.\n"))
      const changed = find((yield* h.rpc.scan({ only: ["agent"] })).items, "agent:finder.md")
      expect(changed.conflict).toBe("changed")
      expect(changed.importedAt).toBeGreaterThan(0)

      // importing over something that is there needs a decision
      const refused = yield* h.rpc.apply({ choices: [tick(changed, "import")] })
      expect(refused.skipped[0]?.reason).toContain("Choose replace or keep both")
      expect(readFileSync(path.join(mollyHome, "agents", "finder.md"), "utf8")).toContain("You look things up.")

      const both = yield* h.rpc.apply({ choices: [tick(changed, "keep-both")] })
      expect(both.imported[0]?.into).toBe("agent finder-claude")
      expect(existsSync(path.join(mollyHome, "agents", "finder-claude.md"))).toBe(true)
      expect(readFileSync(path.join(mollyHome, "agents", "finder.md"), "utf8")).toContain("You look things up.")

      const replaced = yield* h.rpc.apply({ choices: [tick(changed, "replace")] })
      expect(replaced.imported[0]?.action).toBe("replace")
      expect(readFileSync(path.join(mollyHome, "agents", "finder.md"), "utf8")).toContain("A new body.")
      expect(find((yield* h.rpc.scan({ only: ["agent"] })).items, "agent:finder.md").conflict).toBe("same")
    }),
  )

  e2e.live("an agent with the name of a built-in role is a conflict, and an import cannot silently replace it", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      fixture()
      const scout = find((yield* h.rpc.scan({ only: ["agent"] })).items, "agent:scout.md")
      expect(scout.conflict).toBe("builtin")
      const refused = yield* h.rpc.apply({ choices: [tick(scout)] })
      expect(refused.imported).toEqual([])
      expect(existsSync(path.join(mollyHome, "agents", "scout.md"))).toBe(false)

      // replace is refused too: a file of Claude's never takes a role's place
      const replaced = yield* h.rpc.apply({ choices: [tick(scout, "replace")] })
      expect(replaced.imported).toEqual([])
      expect(replaced.skipped[0]?.reason).toContain("is not replaced")
      const roleBefore = yield* h.agents.get(Agent.ID.make("scout"))

      // keep both brings it in beside the role, as scout-claude; the role is as it was
      const beside = yield* h.rpc.apply({ choices: [tick(scout, "keep-both")] })
      expect(beside.imported[0]?.into).toBe("agent scout-claude")
      expect(existsSync(path.join(mollyHome, "agents", "scout.md"))).toBe(false)
      const copy = yield* h.agents.get(Agent.ID.make("scout-claude"))
      expect(copy).toMatchObject({ description: "scout agent.", mode: "subagent" })
      const roleAfter = yield* h.agents.get(Agent.ID.make("scout"))
      expect(roleAfter?.description).toBe(roleBefore?.description)
      expect(roleAfter?.permissions).toEqual(roleBefore?.permissions)
    }),
  )

  e2e.live("a hash from an older list, a key that is gone, and a blocked item are skipped with a reason", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      fixture()
      const scanned = yield* h.rpc.scan({})
      const finder = find(scanned.items, "agent:finder.md")
      write(claude("agents/finder.md"), agentText("finder", "", "Edited after the list.\n"))
      const secret = find(scanned.items, `mcp:project:${path.join(home, "dev", "proj")}:secret`)
      expect(secret.blocked).toMatch(/secret/)
      const report = yield* h.rpc.apply({
        choices: [tick(finder), { key: "agent:nothing.md", hash: "x", action: "import" }, tick(secret)],
      })
      expect(report.imported).toEqual([])
      expect(report.skipped.map((entry) => entry.reason)).toEqual([
        "It changed in Claude's files after the list was shown. Scan again.",
        "It is not in Claude's files any more.",
        expect.stringContaining("secret"),
      ])
      expect(existsSync(path.join(mollyHome, "agents"))).toBe(false)
    }),
  )

  e2e.live("a project's server goes into the project's own config, not Molly's servers", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      fixture()
      const plain = find((yield* h.rpc.scan({ only: ["mcp"] })).items, `mcp:project:${path.join(home, "dev", "proj")}:plain`)
      expect(plain.blocked).toBeUndefined()
      const report = yield* h.rpc.apply({ choices: [tick(plain)] })
      expect(report.imported[0]?.notes.join(" ")).toContain("approve it")
      expect(JSON.parse(readFileSync(path.join(home, "dev", "proj", "opencode.json"), "utf8"))).toEqual({
        mcp: { servers: { plain: { type: "local", command: ["node", "srv.js"] } } },
      })
      expect(existsSync(path.join(mollyHome, "mcp", "servers.json"))).toBe(false)
      expect(find((yield* h.rpc.scan({ only: ["mcp"] })).items, plain.key).conflict).toBe("same")
    }),
  )

  e2e.live("instructions: a file of the user's own is a conflict; keep both appends, replace overwrites", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      fixture()
      write(path.join(mollyHome, "AGENTS.md"), "# Mine\n")
      const item = find((yield* h.rpc.scan({ only: ["instructions"] })).items, "instructions")
      expect(item.conflict).toBe("exists")
      yield* h.rpc.apply({ choices: [tick(item, "keep-both")] })
      expect(readFileSync(path.join(mollyHome, "AGENTS.md"), "utf8")).toBe("# Mine\n\n---\n\n# My rules\nBe brief.\n")
      yield* h.rpc.apply({ choices: [tick(find((yield* h.rpc.scan({ only: ["instructions"] })).items, "instructions"), "replace")] })
      expect(readFileSync(path.join(mollyHome, "AGENTS.md"), "utf8")).toBe("# My rules\nBe brief.\n")
    }),
  )

  e2e.live("the setup state is one file on the server: not done at first, done when finished, not done again after a reset", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      expect(yield* h.onboarding.get({})).toEqual({ done: false })
      const finished = yield* h.onboarding.finish({})
      expect(finished.done).toBe(true)
      expect(finished.at).toBeGreaterThan(0)
      expect(yield* h.onboarding.get({})).toEqual(finished)
      expect(JSON.parse(readFileSync(path.join(mollyHome, "onboarding.json"), "utf8"))).toMatchObject({ version: 1, done: true })
      expect(yield* h.onboarding.reset({})).toEqual({ done: false })
      expect(yield* h.onboarding.get({})).toEqual({ done: false })
      // a damaged file is "not done", never an error
      writeFileSync(path.join(mollyHome, "onboarding.json"), "{ nope")
      expect(yield* h.onboarding.get({})).toEqual({ done: false })
    }),
  )

  e2e.live("a Molly with sessions says so while the setup is not done, so the window offers a card instead of the setup", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      expect(yield* h.onboarding.get({})).toEqual({ done: false })
      yield* h.session()
      expect(yield* h.onboarding.get({})).toEqual({ done: false, existing: true })
      // done is done: no `existing` is added
      const finished = yield* h.onboarding.finish({})
      expect(yield* h.onboarding.get({})).toEqual(finished)
      expect((yield* h.onboarding.get({})).existing).toBeUndefined()
    }),
  )

  e2e.live("a session list that fails answers nothing, so a returning person is not taken for a new one", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      yield* h.session()
      listing.fails = true
      const failed = yield* h.onboarding.get({}).pipe(
        Effect.exit,
        Effect.ensuring(Effect.sync(() => (listing.fails = false))),
      )
      expect(failed._tag).toBe("Failure")
      // asked again once the list works, the answer is the real one
      expect(yield* h.onboarding.get({})).toEqual({ done: false, existing: true })
    }),
  )
})
