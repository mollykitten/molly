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
import { PermissionPolicy } from "@opencode/core/permission/policy"
import { Plugin } from "@opencode/core/plugin"
import { Provider } from "@opencode/core/provider"
import { Rpc } from "@opencode/core/rpc"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { Tool } from "@opencode/core/tool"
import { Money } from "@opencode/schema/money"
import { Team } from "@opencode/plugin-team/rpc"
import { TeamRoles } from "@opencode/plugin-team/roles"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, DateTime, Effect, Layer } from "effect"
import { tempGlobalLayer } from "../fixture/global"
import { offlineModels } from "../fixture/models"
import { tmpdirScoped } from "../fixture/tmpdir"
import { testEffect } from "../lib/effect"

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

const harness = Effect.fnUntraced(function* (config: unknown = {}) {
  const dir = yield* tmpdirScoped()
  yield* Effect.promise(() => Bun.write(path.join(dir.path, "opencode.json"), JSON.stringify(config)))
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
    model: Model.Ref.make({ id: Model.ID.make("molly"), providerID: Provider.ID.make("test") }),
  })
  const tools = Context.get(services, Tool.Service)
  const agent = (id: string) => agents.find((item) => item.id === id)
  return { agents, agent, sessions, llm, rpc, brain, tools }
})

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
      for (const id of ["scout", "researcher", "verifier", "code-reviewer", "advisor"]) {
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

  e2e.live("shell is limited per role: read-only for the scout, anything for the verifier, destructive asks for the implementer", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      expect(evaluate("scout", h.agents, "shell", "rg --files")).toBe("allow")
      expect(evaluate("scout", h.agents, "shell", "git log --oneline")).toBe("allow")
      expect(evaluate("scout", h.agents, "shell", "rm -rf node_modules")).toBe("deny")
      expect(evaluate("scout", h.agents, "shell", "find . -name x -delete")).toBe("deny")
      expect(evaluate("code-reviewer", h.agents, "shell", "git diff main")).toBe("allow")
      expect(evaluate("code-reviewer", h.agents, "shell", "bun run typecheck")).toBe("ask")
      expect(evaluate("verifier", h.agents, "shell", "bun test")).toBe("allow")
      expect(evaluate("implementer", h.agents, "shell", "git push origin main")).toBe("ask")
      expect(evaluate("implementer", h.agents, "shell", "bun run format")).toBe("allow")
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
      yield* h.sessions.prompt({ sessionID: h.brain.id, text: "Add a --fresh flag that bypasses the cache." })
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

      // Both children really ran at once: each started before the other finished.
      const children = (yield* h.sessions.list({ parentID: h.brain.id })).data
      const span = (agent: string) => {
        const child = children.find((item) => item.agent === agent)!
        return { busy: DateTime.toEpochMillis(child.time.busy!), idle: DateTime.toEpochMillis(child.time.idle!) }
      }
      expect(span("scout").busy).toBeLessThan(span("implementer").idle)
      expect(span("implementer").busy).toBeLessThan(span("scout").idle)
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

  e2e.live("the advisor's answer goes to the brain and shows as an advisor call", () =>
    Effect.gen(function* () {
      const h = yield* harness()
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
