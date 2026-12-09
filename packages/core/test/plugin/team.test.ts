import { describe, expect } from "bun:test"
import path from "path"
import { LanguageModel, StreamEvent } from "@opencode/ai/effect"
import type { AI } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/protocols"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { Permission } from "@opencode/core/permission"
import type { Permission as PermissionSchema } from "@opencode/schema/permission"
import { PermissionPolicy } from "@opencode/core/permission/policy"
import { Plugin } from "@opencode/core/plugin"
import { Provider } from "@opencode/core/provider"
import { ShellParse } from "@opencode/core/shell/parse"
import { ShellPermissions } from "@opencode/core/shell/permissions"
import { Rpc } from "@opencode/core/rpc"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { Tool } from "@opencode/core/tool"
import { Money } from "@opencode/schema/money"
import { Team } from "@molly/plugin-team/rpc"
import { TeamRoles } from "@molly/plugin-team/roles"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Layer } from "effect"
import { tempGlobalLayer } from "../fixture/global"
import { offlineModels } from "../fixture/models"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

// The runner (`bun run test`) sets this; set it here too so the file also passes under a plain `bun test`.
process.env.MOLLY_FLAG_DEFAULTS ??= "0"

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

// A model per agent, named after it and priced differently, so a responder can answer each agent apart and the Team
// data has distinct spend per role.
const price: Record<string, { input: number; output: number }> = {
  molly: { input: 3, output: 15 },
  scout: { input: 1, output: 5 },
  implementer: { input: 3, output: 15 },
  advisor: { input: 15, output: 75 },
}
const rate = (value: { input: number; output: number }) => ({
  input: Money.USDPerMillionTokens.make(value.input),
  output: Money.USDPerMillionTokens.make(value.output),
  cache: { read: Money.USDPerMillionTokens.zero, write: Money.USDPerMillionTokens.zero },
})
const modelLayer = Layer.succeed(
  SessionRunnerModel.Service,
  SessionRunnerModel.Service.of({
    select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
    resolve: (_session, _available, request) =>
      Effect.succeed(
        SessionRunnerModel.resolved(
          LanguageModel.make({ id: request.agent, provider: "test", route: OpenAIChat.route }),
          {
            capabilities: { tools: true, input: ["text"], output: ["text"] },
            cost: [rate(price[request.agent] ?? { input: 1, output: 1 })],
            limit: { context: 200_000, output: 32_000 },
          },
        ),
      ),
  }),
)

type Response = TestLLM.Response

const script = (responses: Record<string, ReadonlyArray<Response>>) => {
  const queues = new Map(Object.entries(responses).map(([agent, queue]) => [agent, [...queue]]))
  return (request: { readonly model: { readonly id: string } }) =>
    queues.get(request.model.id)?.shift() ?? TestLLM.text("unexpected request", "unexpected")
}

const withUsage = (value: string, id: string, input: number, output: number) =>
  TestLLM.complete(
    { reason: "stop", usage: { inputTokens: input, nonCachedInputTokens: input, outputTokens: output } },
    StreamEvent.textStart({ id }),
    StreamEvent.textDelta({ id, text: value }),
    StreamEvent.textEnd({ id }),
  )

const harness = Effect.fnUntraced(function* (
  config: unknown = {},
  brainPermissions?: PermissionSchema.Ruleset,
  brainModel: Model.Ref = Model.Ref.make({ id: Model.ID.make("molly"), providerID: Provider.ID.make("test") }),
) {
  const dir = yield* tmpdirScoped()
  yield* Effect.promise(() => Bun.write(path.join(dir.path, "opencode.json"), JSON.stringify(config)))
  // molly's judge reviews an executor's work and wakes it again; these tests are about the roles, not the judge.
  yield* Effect.promise(() => Bun.write(path.join(dir.path, ".molly", "judge.json"), JSON.stringify({ mode: "off" })))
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
      SessionRunnerModel.node.replace(modelLayer),
    ]),
    scope,
  )
  const locations = Context.get(context, LocationServiceMap.Service)
  const services = yield* locations.contextEffect(location)
  yield* Plugin.awaitActivation.pipe(Effect.provideContext(services))
  const agents = yield* Agent.Service.use((service) => service.list()).pipe(Effect.provideContext(services))
  const sessions = Context.get(context, Session.Service)
  const llm = Context.get(llmContext, TestLLM.Test)
  const rpc = Context.get(services, Rpc.Service).client(Team.Definition)
  const brain = yield* sessions.create({
    location,
    agent: Agent.ID.make("molly"),
    model: brainModel,
    ...(brainPermissions ? { permissions: brainPermissions } : {}),
  })
  const tools = Context.get(services, Tool.Service)
  const permission = Context.get(services, Permission.Service)
  const agent = (id: string) => agents.find((item) => item.id === id)
  return { agents, agent, sessions, llm, rpc, brain, tools, permission, location }
})

// What the shell tool submits: the parsed commands of the line, each as its own resources, settled together (deny > ask > allow).
const shell = (id: string, agents: readonly Agent.Info[], command: string) =>
  Effect.promise(() => Effect.runPromise(ShellParse.scan(command, "/bin/bash", "/workspace"))).pipe(
    Effect.map((parsed) =>
      PermissionPolicy.evaluateAll(
        PermissionPolicy.fromRules(agents.find((item) => item.id === id)?.permissions ?? []),
        "shell",
        ShellPermissions.resources(parsed.commands),
      ),
    ),
  )

// The same request through the permission service, so the plugins' evaluate hooks have their say as well: what the
// shell tool asks with, its resources and its `metadata.expands`. Never waits for the user: an ask comes back as "ask".
const judged = (
  h: { readonly permission: Permission.Interface; readonly sessions: Session.Interface; readonly location: Location.Ref },
  id: string,
  command: string,
  program = "/bin/bash",
) =>
  Effect.gen(function* () {
    const parsed = yield* Effect.promise(() => Effect.runPromise(ShellParse.scan(command, program, "/workspace")))
    const session = yield* h.sessions.create({ location: h.location, agent: Agent.ID.make(id) })
    const expands = ShellPermissions.expansions(parsed.commands)
    const input = {
      sessionID: session.id,
      agent: Agent.ID.make(id),
      action: "shell",
      resources: ShellPermissions.resources(parsed.commands),
      ...(expands.length > 0 ? { metadata: { expands } } : {}),
    }
    const refusal = yield* h.permission.assertNotDenied(input).pipe(
      Effect.as(undefined),
      Effect.catchTag("Permission.BlockedError", (error) => Effect.succeed(error.reason ?? "")),
    )
    if (refusal !== undefined) return refusal === "" ? "deny" : `deny: ${refusal}`
    return (yield* h.permission.allows(input)) ? "allow" : "ask"
  })

const effect = (verdict: string) => verdict.split(":")[0]

const evaluate = (id: string, agents: readonly Agent.Info[], action: string, resource: string) =>
  Permission.evaluate(action, resource, agents.find((item) => item.id === id)?.permissions ?? []).effect

describe("built-in team", () => {
  e2e.live("ships the brain and every role as agents, with the brain as the only primary", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      for (const role of TeamRoles.all) {
        const agent = h.agent(role.id)
        expect(agent?.description).toBe(role.description)
        expect(agent?.mode).toBe(role.mode)
        expect(agent?.instructions).toBe(role.instructions)
      }
      const primaries: readonly string[] = h.agents.filter((agent) => agent.mode === "primary" && !agent.hidden).map((agent) => agent.id)
      expect(primaries).toContain("molly")
      // Roles are listed to the brain through the subagent tool, never the brain itself.
      const subagents: readonly string[] = h.agents.filter((agent) => agent.mode === "subagent").map((agent) => agent.id)
      for (const id of TeamRoles.team) expect(subagents).toContain(id)
    }),
  )

  e2e.live("read-only roles cannot edit: the rules deny it and the model is never shown an edit tool", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      for (const id of ["scout", "researcher", "code-reviewer", "advisor"]) {
        for (const action of ["edit"]) {
          expect(`${id}:${evaluate(id, h.agents, action, "src/a.ts")}`).toBe(`${id}:deny`)
        }
      }
      expect(evaluate("implementer", h.agents, "edit", "src/a.ts")).toBe("allow")
      expect(evaluate("molly", h.agents, "edit", "src/a.ts")).toBe("allow")

      const names = (id: string) =>
        h.tools
          .snapshot(PermissionPolicy.fromRules(h.agent(id)!.permissions))
          .pipe(Effect.map((snapshot) => snapshot.definitions.map((tool) => tool.name)))
      for (const id of ["scout", "advisor", "code-reviewer"]) {
        const shown = yield* names(id)
        for (const writer of ["write", "edit", "patch"]) expect(`${id}:${shown.includes(writer)}`).toBe(`${id}:false`)
      }
      const implementer = yield* names("implementer")
      expect(implementer).toContain("edit")
      expect(implementer).toContain("write")
    }),
  )

  e2e.live("shell is limited per role, including chained commands and redirects", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const verdict = (id: string, command: string) => shell(id, h.agents, command)
      for (const id of ["scout", "advisor", "researcher", "code-reviewer"]) {
        expect(`${id}:${yield* verdict(id, "rg --files")}`).toBe(`${id}:allow`)
        expect(`${id}:${yield* verdict(id, "git log --oneline | head -5")}`).toBe(`${id}:allow`)
        // Commands that write or run something while looking read-only are denied however they are attached.
        for (const command of [
          "rg x > src/a.ts",
          "rg x >> src/a.ts",
          "git diff --output=f",
          "find . -name x -delete",
          "find . -exec sh -c x ;",
          "find . -fprint out.txt",
          "rg --pre sh x",
          "gh pr view 1 > ~/.zshrc",
          "glab mr view 1 > f",
          "gh pr diff 1 >> f",
        ]) {
          expect(`${id}:${command}:${yield* verdict(id, command)}`).toBe(`${id}:${command}:deny`)
        }
        // A command off the read-only list is denied, or for the researcher (whose tools are unknown) asks first,
        // even when chained to an allowed one.
        const unlisted = id === "researcher" || id === "code-reviewer" ? "ask" : "deny"
        for (const command of ["rm -rf node_modules", "rg x; rm -rf y", "rg x && touch f", "rg x | tee f"]) {
          expect(`${id}:${command}:${yield* verdict(id, command)}`).toBe(`${id}:${command}:${unlisted}`)
        }
      }
      // The reviewer asks for what is not read-only, and still never auto-allows a write.
      expect(yield* verdict("code-reviewer", "git diff main")).toBe("allow")
      expect(yield* verdict("code-reviewer", "bun run typecheck")).toBe("ask")
      expect(yield* verdict("code-reviewer", "git diff main > out.patch")).toBe("deny")
      expect(yield* verdict("code-reviewer", "git diff --output=f")).toBe("deny")
      expect(yield* verdict("verifier", "bun test")).toBe("allow")
      expect(yield* verdict("implementer", "git push origin main")).toBe("ask")
      expect(yield* verdict("implementer", "bun run format")).toBe("allow")
    }),
  )

  e2e.live("read-only roles run chained reading pipelines without asking, and still never write", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      for (const id of ["scout", "advisor", "researcher", "code-reviewer"]) {
        for (const command of [
          "wc -l src/a.ts && rg -n 'a|b' src | head -5",
          "wc -l a.ts; rg -n x b.ts | head -20",
          "rg -c foo src 2>/dev/null | wc -l",
          "cat a.ts | cut -d: -f1 | nl",
          "rg x src 2>&1 | tr a-z A-Z | nl",
          "diff a.ts b.ts; stat a.ts; du -sh src; pwd",
        ]) {
          expect(`${id}:${command}:${yield* shell(id, h.agents, command)}`).toBe(`${id}:${command}:allow`)
        }
        // A write hidden in a reading command is denied for every role.
        for (const command of [
          "rg x src > out.txt",
          "wc -l a.ts 2>err.log",
          "rg x 2>&1 > out.txt",
        ]) {
          expect(`${id}:${command}:${yield* shell(id, h.agents, command)}`).toBe(`${id}:${command}:deny`)
        }
        // A command off the list, alone, chained or substituted, is never allowed: denied, or asked by the roles that ask.
        const unlisted = id === "researcher" || id === "code-reviewer" ? "ask" : "deny"
        for (const command of ["wc -l $(touch x)", "rg x; rm -rf y", "uniq a.txt b.txt", "rg x | sort", "sort \"--compress-program=sh\" a.txt", "echo $HOME", "jq -n env"]) {
          expect(`${id}:${command}:${yield* shell(id, h.agents, command)}`).toBe(`${id}:${command}:${unlisted}`)
        }
      }
    }),
  )

  e2e.live("read-only roles see the parsed words, so quotes, tabs and escapes cannot hide a guarded flag", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      for (const id of ["scout", "advisor", "researcher", "code-reviewer"]) {
        for (const command of [
          'rg x "--pre=sh"',
          "rg x '--pre=sh'",
          'rg x --pr""e=sh',
          'rg x --pre"="sh',
          "rg x\t--pre=sh",
          "rg x \\\n--pre=sh",
          "find . '-exec' sh -c 'id' \\;",
          'find . -ex""ec sh \\;',
          "find .\t-delete",
          "git log '--output=f'",
          'git log --out""put=f',
          "rg x $'--pre=sh'",
          "rg x $'\\x2d-pre=sh'",
        ]) {
          expect(`${id}:${command}:${yield* shell(id, h.agents, command)}`).toBe(`${id}:${command}:deny`)
        }
        // Quoted arguments that hide nothing still read without asking.
        for (const command of [
          "rg -n 'a|b' src",
          'rg -n "foo bar" src | head -5',
          "git log --oneline -5",
          "find . -name '*.ts'",
          "git diff -- 'packages/a b.ts'",
        ]) {
          expect(`${id}:${command}:${yield* shell(id, h.agents, command)}`).toBe(`${id}:${command}:allow`)
        }
      }
    }),
  )

  e2e.live("read-only roles cannot pass an expansion to rg, find or git, where it could turn into a flag", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      for (const id of ["scout", "advisor", "researcher", "code-reviewer"]) {
        for (const command of [
          "find . {-delete,}",
          "rg x {--pre=sh,.}",
          'x=--pre=sh; rg y "$x"',
          "rg y $x",
          "rg y $(basename /--pre=sh)",
          "rg y `echo x`",
          "rg x *",
          "git log $x",
          "rg x ''*",
          'rg x ""*',
          "rg x \\--*",
          "rg x -*",
          "rg x -[-]pre=sh",
          "rg x --p*",
          "rg x --p[r]e=sh",
          "find . -ex*",
          "git log --out*",
        ]) {
          expect(`${id}:${command}:${effect(yield* judged(h, id, command))}`).toBe(`${id}:${command}:deny`)
        }
        // An unquoted glob after a flag is refused with the way out in the reason.
        expect(yield* judged(h, id, "find . -name *.ts")).toContain("Quote a glob")
        expect(yield* judged(h, id, "find . -name '*.ts'")).toBe("allow")
        // PowerShell commands are matched by their parsed words too.
        for (const command of ['rg x "--pre=sh"', "find . '-exec' sh"])
          expect(`${id}:pwsh ${command}:${effect(yield* judged(h, id, command, "pwsh"))}`).toBe(`${id}:pwsh ${command}:deny`)
        // Text that only looks like an expansion stays literal, and an expansion passed to another reader is fine.
        for (const command of [
          "rg -n '$foo' src",
          'rg -n "\\${x}" src',
          "rg -n '{a,b}' src",
          "rg -n foo src/*.ts",
          "wc -l $(rg --files src)",
          "git log --oneline -5",
          "rg -n foo*",
        ]) {
          expect(`${id}:${command}:${yield* judged(h, id, command)}`).toBe(`${id}:${command}:allow`)
        }
      }
      // Other agents keep their own rules: the expansion alone refuses nothing for them.
      for (const command of ['rg y "$x"', "rg x *"])
        expect(`implementer:${command}:${effect(yield* judged(h, "implementer", command))}`).not.toBe(`implementer:${command}:deny`)
    }),
  )

  e2e.live("only the brain may delegate and ask the user", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      expect(evaluate("molly", h.agents, "subagent", "scout")).toBe("allow")
      expect(evaluate("molly", h.agents, "question", "*")).toBe("allow")
      for (const id of TeamRoles.team) {
        expect(`${id}:${evaluate(id, h.agents, "subagent", "scout")}`).toBe(`${id}:deny`)
        expect(`${id}:${evaluate(id, h.agents, "question", "*")}`).toBe(`${id}:deny`)
      }
    }),
  )

  e2e.live("config overrides a role's model and permissions, and can switch a role off", () =>
    Effect.gen(function* () {
      const h = yield* harness({
        agents: {
          scout: {
            model: "mine/tiny",
            permissions: [{ action: "edit", resource: "notes/*", effect: "allow" }],
          },
          implementer: { permissions: [{ action: "edit", resource: "vendor/*", effect: "deny" }] },
          advisor: { disabled: true },
        },
      })
      expect(h.agent("scout")?.model).toEqual({ providerID: Provider.ID.make("mine"), id: Model.ID.make("tiny") })
      // The user's rule comes after the role's: last match wins, so the override opens one path and the rest stays denied.
      expect(evaluate("scout", h.agents, "edit", "notes/todo.md")).toBe("allow")
      expect(evaluate("scout", h.agents, "edit", "src/a.ts")).toBe("deny")
      expect(evaluate("implementer", h.agents, "edit", "vendor/lib.js")).toBe("deny")
      expect(evaluate("implementer", h.agents, "edit", "src/a.ts")).toBe("allow")
      expect(h.agent("advisor")).toBeUndefined()
      // A role the config does not mention keeps no model of its own: it takes its slot default, or the parent's.
      expect(h.agent("researcher")?.model).toBeUndefined()
    }),
  )

  e2e.live("a scripted session: the brain starts scout and implementer in parallel and the Team data shows both", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      yield* h.llm.serve(
        script({
          molly: [
            // One step, two tool calls: the roles run at the same time.
            TestLLM.toolCalls(
              StreamEvent.toolCall({
                id: "call-scout",
                name: "subagent",
                input: { agent: "scout", description: "Find the cache key", prompt: "Where is the cache key built?" },
              }),
              StreamEvent.toolCall({
                id: "call-impl",
                name: "subagent",
                input: { agent: "implementer", description: "Add the flag", prompt: "Add the --fresh flag to cli.ts." },
              }),
            ),
            withUsage("Both roles are working; I will report when they finish.", "brain-1", 2000, 150),
            withUsage("Scout and implementer are done. The flag is in cli.ts.", "brain-2", 2600, 120),
          ],
          scout: [withUsage("done: the key is built in cache.ts\n\n- cache.ts:12 key()", "scout-1", 800, 60)],
          implementer: [withUsage("done: added --fresh\n\n- cli.ts: new flag\n- typecheck: pass", "impl-1", 4000, 500)],
        }),
      )
      // Hold the model: first the brain's opening request, then every request after it, so that both roles and the
      // brain's next step are in flight at once and the Team data can be read mid-run.
      const opening = yield* h.llm.gate()
      yield* h.sessions.prompt({ sessionID: h.brain.id, text: "Add a --fresh flag that bypasses the cache." })
      // The session title is requested too, so wait for the brain's own request rather than counting.
      yield* eventually(() =>
        Effect.gen(function* () {
          expect((yield* h.llm.requests()).some((request) => request.model.id === "molly")).toBe(true)
        }),
      )
      const held = yield* h.llm.gate()
      yield* opening.release
      // Both roles and the brain's next step reach the model and wait there.
      yield* held.started
      yield* held.started
      yield* held.started
      const during = yield* h.rpc.state({ sessionID: h.brain.id })
      const live = (id: string) => during.roles.find((item) => item.id === id)!
      expect(live("scout")).toMatchObject({ state: "running", runs: 1 })
      expect(live("implementer")).toMatchObject({ state: "running", runs: 1 })
      expect(live("molly").state).toBe("running")
      expect(live("verifier").state).toBe("idle")
      yield* held.release
      yield* h.sessions.wait(h.brain.id)
      yield* eventually(() =>
        Effect.gen(function* () {
          const state = yield* h.rpc.state({ sessionID: h.brain.id })
          const row = (id: string) => state.roles.find((item) => item.id === id)!
          expect(row("scout")).toMatchObject({ state: "done", runs: 1 })
          expect(row("implementer")).toMatchObject({ state: "done", runs: 1 })
        }),
      )

      const state = yield* h.rpc.state({ sessionID: h.brain.id })
      const row = (id: string) => state.roles.find((item) => item.id === id)!
      // Both roles appear with their own run, verdict and spend; the others were never called.
      expect(row("scout").children).toHaveLength(1)
      expect(row("scout").children[0]).toMatchObject({ title: "Find the cache key", verdict: "done", note: "the key is built in cache.ts" })
      expect(row("implementer").children[0]).toMatchObject({ title: "Add the flag", verdict: "done", note: "added --fresh" })
      expect(row("scout").tokens.input).toBe(800)
      expect(row("implementer").tokens.input).toBe(4000)
      expect(row("implementer").cost).toBeGreaterThan(row("scout").cost)
      expect(row("scout").cost).toBeGreaterThan(0)
      for (const id of ["researcher", "verifier", "code-reviewer", "advisor"]) expect(row(id)).toMatchObject({ state: "idle", runs: 0 })
      expect(state.advisor).toMatchObject({ calls: 0, state: "idle" })
      // The brain row is the session itself, and the total adds every role to it.
      expect(row("molly")).toMatchObject({ kind: "brain", state: "idle" })
      expect(state.total.cost).toBeCloseTo(row("molly").cost + row("scout").cost + row("implementer").cost, 10)
      expect(state.total.tokens.input).toBe(row("molly").tokens.input + 800 + 4000)

      const requests = yield* h.llm.requests()
      expect(requests.filter((request) => request.model.id === "scout")).toHaveLength(1)
      expect(requests.filter((request) => request.model.id === "implementer")).toHaveLength(1)
      // The brain saw both reports as background results, and the roles read their briefs and the report contract.
      const brainSecond = JSON.stringify(requests.filter((request) => request.model.id === "molly").at(-1)?.messages)
      expect(brainSecond).toContain("background-result")
      const scoutRequest = requests.find((request) => request.model.id === "scout")!
      expect(JSON.stringify(scoutRequest.messages) + JSON.stringify(scoutRequest.system)).toContain("Report contract")
      expect(scoutRequest.tools.map((tool) => tool.name)).not.toContain("edit")
      expect(scoutRequest.tools.map((tool) => tool.name)).not.toContain("subagent")
    }),
    30_000,
  )

  const haiku = { name: "Haiku", capabilities: { input: ["text"], output: ["text"], tools: true } }
  const spawnScout = (config: unknown) =>
    Effect.gen(function* () {
      const h = yield* harness(config)
      yield* h.llm.serve(
        script({
          molly: [
            TestLLM.toolCall("call-scout", "subagent", { agent: "scout", description: "Look", prompt: "Where is x?" }),
            withUsage("Waiting.", "brain-1", 100, 10),
            withUsage("Thanks.", "brain-2", 100, 10),
          ],
          scout: [withUsage("done: here", "scout-1", 100, 10)],
        }),
      )
      yield* h.sessions.prompt({ sessionID: h.brain.id, text: "Find x." })
      yield* h.sessions.wait(h.brain.id)
      yield* eventually(() =>
        Effect.gen(function* () {
          expect((yield* h.sessions.list({ parentID: h.brain.id })).data).toHaveLength(1)
        }),
      )
      const child = (yield* h.sessions.list({ parentID: h.brain.id })).data[0]!
      return { h, model: child.model && `${child.model.providerID}/${child.model.id}` }
    })

  e2e.live("a role with no model of its own runs on its slot default when that model is available", () =>
    Effect.gen(function* () {
      const { h, model } = yield* spawnScout({ providers: { openrouter: { name: "OpenRouter", models: { "deepseek/deepseek-v4-flash": haiku } } } })
      expect(model).toBe("openrouter/deepseek/deepseek-v4-flash")
      // The Team data names the same default for a role that was not called yet.
      const state = yield* h.rpc.state({ sessionID: h.brain.id })
      expect(state.roles.find((item) => item.id === "researcher")).toMatchObject({
        model: "openrouter/deepseek/deepseek-v4-flash",
        modelSource: "default",
      })
      // The brain keeps the model of its session.
      expect(state.roles.find((item) => item.id === "molly")).toMatchObject({ model: "test/molly", modelSource: "inherited" })
    }),
  )

  e2e.live("a model set in config wins over the slot default", () =>
    Effect.gen(function* () {
      const { model } = yield* spawnScout({
        providers: { openrouter: { name: "OpenRouter", models: { "deepseek/deepseek-v4-flash": haiku } } },
        agents: { scout: { model: "mine/tiny" } },
      })
      expect(model).toBe("mine/tiny")
    }),
  )

  e2e.live("with no default available a role inherits the model of the brain's session", () =>
    Effect.gen(function* () {
      const { model } = yield* spawnScout({})
      expect(model).toBe("test/molly")
    }),
  )

  const readOnly = ["scout", "researcher", "code-reviewer", "advisor"]
  const widening = [
    [
      "a global shell allow and a global allow-all",
      { permissions: [{ action: "*", resource: "*", effect: "allow" }, { action: "shell", resource: "*", effect: "allow" }] },
    ],
    ["a v1 permission block", { permission: { edit: "allow", bash: "allow" } }],
  ] as const

  for (const [name, config] of widening) {
    e2e.live(`${name} cannot open the shell or the edit tools of a read-only role`, () =>
      Effect.gen(function* () {
        const h = yield* harness(config)
        // The config really reached the agents: the role's rules, the global ones, then the role's rules again.
        expect(h.agent("scout")!.permissions.length).toBeGreaterThan(TeamRoles.scout.permissions.length * 2)
        for (const id of readOnly) {
          expect(`${id}:edit:${evaluate(id, h.agents, "edit", "src/a.ts")}`).toBe(`${id}:edit:deny`)
          for (const command of ["rg x > f", "gh pr view 1 > ~/.zshrc", "glab mr view 1 > f", "git diff --output=f"]) {
            expect(`${id}:${command}:${yield* shell(id, h.agents, command)}`).toBe(`${id}:${command}:deny`)
          }
          expect(`${id}:rm:${yield* shell(id, h.agents, "rm -rf node_modules")}`).not.toBe(`${id}:rm:allow`)
        }
        // The roles that may write are not touched by the hard layer.
        expect(evaluate("implementer", h.agents, "edit", "src/a.ts")).toBe("allow")
        // The probe agent that tells global rules from a role's own never reaches a session.
        expect(h.agent("molly-team-probe")).toBeUndefined()
      }),
    )
  }

  e2e.live("a user's own deny rule still applies to a read-only role", () =>
    Effect.gen(function* () {
      const h = yield* harness({ permissions: [{ action: "read", resource: "*.secret", effect: "deny" }] })
      expect(evaluate("scout", h.agents, "read", "config/prod.secret")).toBe("deny")
      expect(evaluate("scout", h.agents, "read", "src/a.ts")).toBe("allow")
    }),
  )

  e2e.live("a read-only role does not inherit its parent's session allow rules", () =>
    Effect.gen(function* () {
      const grants = [
        { action: "shell", resource: "*", effect: "allow" },
        { action: "edit", resource: "*", effect: "allow" },
        { action: "read", resource: "*.secret", effect: "deny" },
      ] as const
      const h = yield* harness({}, grants)
      yield* h.llm.serve(
        script({
          molly: [
            TestLLM.toolCalls(
              StreamEvent.toolCall({
                id: "call-scout",
                name: "subagent",
                input: { agent: "scout", description: "Look", prompt: "Where is x?" },
              }),
              StreamEvent.toolCall({
                id: "call-impl",
                name: "subagent",
                input: { agent: "implementer", description: "Do", prompt: "Do y." },
              }),
            ),
            withUsage("Waiting.", "brain-1", 100, 10),
            withUsage("Thanks.", "brain-2", 100, 10),
          ],
          scout: [withUsage("done: here", "scout-1", 100, 10)],
          implementer: [withUsage("done: did", "impl-1", 100, 10)],
        }),
      )
      yield* h.sessions.prompt({ sessionID: h.brain.id, text: "Go." })
      yield* h.sessions.wait(h.brain.id)
      yield* eventually(() =>
        Effect.gen(function* () {
          expect((yield* h.sessions.list({ parentID: h.brain.id })).data).toHaveLength(2)
        }),
      )
      const children = (yield* h.sessions.list({ parentID: h.brain.id })).data
      const scout = children.find((child) => child.agent === "scout")!
      const implementer = children.find((child) => child.agent === "implementer")!
      // Only the deny survives for the scout; the writer keeps what its parent had.
      expect(scout.permissions).toEqual([{ action: "read", resource: "*.secret", effect: "deny" }])
      expect(implementer.permissions).toEqual(grants)
      const effective = (action: string, resource: string) =>
        PermissionPolicy.evaluateAll(
          PermissionPolicy.fromRules(h.agent("scout")!.permissions, scout.permissions ?? []),
          action,
          [resource],
        )
      expect(effective("edit", "src/a.ts")).toBe("deny")
      expect(effective("shell", "rm -rf x")).toBe("deny")
      expect(effective("read", "a.secret")).toBe("deny")
    }),
    30_000,
  )

  e2e.live("a follow-up that switches a child to another role gives it that role's default model", () =>
    Effect.gen(function* () {
      const providers = {
        openrouter: {
          name: "OpenRouter",
          models: { "deepseek/deepseek-v4-flash": haiku, "moonshotai/kimi-k3.1-pro": haiku },
        },
      }
      const h = yield* harness({ providers })
      const child = yield* h.sessions.create({
        parentID: h.brain.id,
        title: "Look",
        agent: Agent.ID.make("scout"),
        model: Model.Ref.make({ id: Model.ID.make("deepseek/deepseek-v4-flash"), providerID: Provider.ID.make("openrouter") }),
      })
      yield* h.llm.serve(
        script({
          molly: [
            TestLLM.toolCall("call-switch", "subagent", {
              agent: "implementer",
              description: "Now do it",
              prompt: "Add the flag.",
              sessionID: child.id,
            }),
            withUsage("Waiting.", "brain-1", 100, 10),
            withUsage("Thanks.", "brain-2", 100, 10),
          ],
          implementer: [withUsage("done: added", "impl-1", 100, 10)],
        }),
      )
      yield* h.sessions.prompt({ sessionID: h.brain.id, text: "Continue." })
      yield* h.sessions.wait(h.brain.id)
      yield* eventually(() =>
        Effect.gen(function* () {
          const after = yield* h.sessions.get(child.id)
          expect(after.agent).toBe(Agent.ID.make("implementer"))
          // The implementer's slot default, not the scout's model and not the brain's.
          expect(after.model && `${after.model.providerID}/${after.model.id}`).toBe("openrouter/moonshotai/kimi-k3.1-pro")
        }),
      )
    }),
    30_000,
  )

  e2e.live("a follow-up to a child of the same role keeps its model", () =>
    Effect.gen(function* () {
      const providers = { anthropic: { name: "Anthropic", models: { "claude-haiku-5-5": haiku } } }
      const h = yield* harness({ providers })
      const kept = Model.Ref.make({ id: Model.ID.make("custom"), providerID: Provider.ID.make("mine") })
      const child = yield* h.sessions.create({ parentID: h.brain.id, title: "Look", agent: Agent.ID.make("scout"), model: kept })
      yield* h.llm.serve(
        script({
          molly: [
            TestLLM.toolCall("call-again", "subagent", {
              agent: "scout",
              description: "Look again",
              prompt: "And y?",
              sessionID: child.id,
            }),
            withUsage("Waiting.", "brain-1", 100, 10),
            withUsage("Thanks.", "brain-2", 100, 10),
          ],
          scout: [withUsage("done: there", "scout-1", 100, 10)],
        }),
      )
      yield* h.sessions.prompt({ sessionID: h.brain.id, text: "Continue." })
      yield* h.sessions.wait(h.brain.id)
      yield* eventually(() =>
        Effect.gen(function* () {
          expect((yield* h.llm.requests()).some((request) => request.model.id === "scout")).toBe(true)
        }),
      )
      const after = yield* h.sessions.get(child.id)
      expect(after.model && `${after.model.providerID}/${after.model.id}`).toBe("mine/custom")
    }),
    30_000,
  )

  e2e.live("without a model for the advisor the call is refused, the brain is told, and the panel says so", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      yield* h.llm.serve(
        script({
          molly: [
            TestLLM.toolCall("call-adv", "subagent", { agent: "advisor", description: "Ask", prompt: "Queue or retry?" }),
            withUsage("The advisor is not available, so I decide: the queue.", "brain-1", 100, 10),
          ],
        }),
      )
      yield* h.sessions.prompt({ sessionID: h.brain.id, text: "Decide." })
      yield* h.sessions.wait(h.brain.id)
      const requests = yield* h.llm.requests()
      const last = JSON.stringify(requests.filter((request) => request.model.id === "molly").at(-1)?.messages)
      expect(last).toContain("The advisor is unavailable")
      expect(requests.some((request) => request.model.id === "advisor")).toBe(false)
      expect((yield* h.sessions.list({ parentID: h.brain.id })).data).toHaveLength(0)
      const state = yield* h.rpc.state({ sessionID: h.brain.id })
      expect(state.roles.find((item) => item.id === "advisor")).toMatchObject({ available: false, modelSource: "none", model: null })
      expect(state.roles.find((item) => item.id === "scout")).toMatchObject({ available: true })
    }),
    30_000,
  )

  e2e.live("a default advisor model that is connected makes the advisor available", () =>
    Effect.gen(function* () {
      const h = yield* harness({
        providers: { openrouter: { name: "OpenRouter", models: { "openai/gpt-6.2-sol": haiku } } },
      })
      const state = yield* h.rpc.state({ sessionID: h.brain.id })
      expect(state.roles.find((item) => item.id === "advisor")).toMatchObject({
        available: true,
        modelSource: "default",
        model: "openrouter/openai/gpt-6.2-sol",
      })
    }),
  )

  e2e.live("a brain on the advisor's own default model gets the next model in the list, not itself", () =>
    Effect.gen(function* () {
      // The brain runs on gpt-6.2-sol, the first advisor default; a second opinion from the same model is no second opinion.
      const h = yield* harness(
        {
          providers: {
            openrouter: { name: "OpenRouter", models: { "openai/gpt-6.2-sol": haiku, "x-ai/grok-4.7": haiku, "z-ai/glm-5.4": haiku } },
          },
        },
        undefined,
        Model.Ref.make({ id: Model.ID.make("openai/gpt-6.2-sol"), providerID: Provider.ID.make("openrouter") }),
      )
      const advisor = (yield* h.rpc.state({ sessionID: h.brain.id })).roles.find((item) => item.id === "advisor")
      expect(advisor).toMatchObject({ available: true, modelSource: "default" })
      yield* h.llm.serve(
        script({
          // The test's model layer names a model after its agent, so the responder answers by agent.
          molly: [
            TestLLM.toolCall("call-adv", "subagent", { agent: "advisor", description: "Ask", prompt: "Queue or retry?" }),
            withUsage("Waiting for the advisor.", "brain-1", 100, 10),
            withUsage("Going with the queue.", "brain-2", 100, 10),
          ],
          advisor: [withUsage("done: use the queue", "adv-1", 300, 40)],
        }),
      )
      yield* h.sessions.prompt({ sessionID: h.brain.id, text: "Decide." })
      yield* h.sessions.wait(h.brain.id)
      const children = (yield* h.sessions.list({ parentID: h.brain.id })).data
      expect(children).toHaveLength(1)
      const model = children[0]!.model
      // The next in `TeamModels.defaults.advisor` after gpt-6.2-sol (grok-4.7), never the brain's own model.
      expect(model && `${model.providerID}/${model.id}`).toBe("openrouter/x-ai/grok-4.7")
    }),
    30_000,
  )

  e2e.live("reads every page of a brain's children", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      yield* Effect.forEach(
        Array.from({ length: 130 }, (_, index) => index),
        (index) =>
          h.sessions.create({ parentID: h.brain.id, title: `run ${index}`, agent: Agent.ID.make("scout") }),
        { concurrency: 8, discard: true },
      )
      const state = yield* h.rpc.state({ sessionID: h.brain.id })
      expect(state.roles.find((item) => item.id === "scout")?.runs).toBe(130)
    }),
    60_000,
  )

  e2e.live("a session that does not exist is a typed notFound error", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const exit = yield* Effect.exit(h.rpc.state({ sessionID: "ses_doesnotexist000000000000" }))
      expect(exit._tag).toBe("Failure")
      expect(JSON.stringify(exit)).toContain("notFound")
    }),
  )

  e2e.live("the advisor's answer goes to the brain and shows as an advisor call", () =>
    Effect.gen(function* () {
      const h = yield* harness({ agents: { advisor: { model: "mine/kimi" } } })
      yield* h.llm.serve(
        script({
          molly: [
            TestLLM.toolCall("call-adv", "subagent", {
              agent: "advisor",
              description: "Queue or retry",
              prompt: "Two options for the sync: a queue or retries. Which one?",
            }),
            withUsage("Waiting for the advisor.", "brain-1", 1000, 40),
            withUsage("Going with the queue.", "brain-2", 1400, 30),
          ],
          advisor: [withUsage("done: use the queue\n\n- retries hide failures", "adv-1", 3000, 400)],
        }),
      )
      yield* h.sessions.prompt({ sessionID: h.brain.id, text: "Decide how to make the sync reliable." })
      yield* h.sessions.wait(h.brain.id)
      yield* eventually(() =>
        Effect.gen(function* () {
          const state = yield* h.rpc.state({ sessionID: h.brain.id })
          expect(state.advisor).toMatchObject({ calls: 1, state: "done" })
        }),
      )
      const state = yield* h.rpc.state({ sessionID: h.brain.id })
      expect(state.advisor.runs[0]).toMatchObject({ verdict: "done", note: "use the queue" })
      expect(state.advisor.cost).toBeGreaterThan(0)
      // The advisor has no way to reach the user: it cannot ask a question or start anyone.
      const request = (yield* h.llm.requests()).find((item) => item.model.id === "advisor")!
      const names = request.tools.map((tool) => tool.name)
      expect(names).not.toContain("question")
      expect(names).not.toContain("subagent")
      expect(names).not.toContain("write")
    }),
    30_000,
  )
})

/** Retries an assertion until the Team data catches up with the sessions that just finished. */
const eventually = <A, E, R>(check: () => Effect.Effect<A, E, R>, attempts = 100): Effect.Effect<A, E, R> =>
  check().pipe(
    Effect.catchCause((cause) =>
      attempts <= 1
        ? Effect.failCause(cause)
        : Effect.promise(() => Bun.sleep(50)).pipe(Effect.andThen(eventually(check, attempts - 1))),
    ),
  )
