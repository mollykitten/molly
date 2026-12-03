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
import { Rpc } from "@opencode/core/rpc"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { Tool } from "@opencode/core/tool"
import { Money } from "@opencode/schema/money"
import { Subsessions } from "@opencode/plugin-team/sessions/rpc"
import { SubsessionLink } from "@opencode/plugin-team/sessions/link"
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
  sub: { input: 3, output: 15 },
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
    resolve: (session, _available, request) =>
      Effect.succeed(
        SessionRunnerModel.resolved(
          // A sub-session runs as the brain too; the model id tells its requests apart for the script.
          LanguageModel.make({
            id: SubsessionLink.read(session) ? "sub" : request.agent,
            provider: "test",
            route: OpenAIChat.route,
          }),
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

const harness = Effect.fnUntraced(function* (config: unknown = {}, brainPermissions?: PermissionSchema.Ruleset) {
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
  const rpc = Context.get(services, Rpc.Service).client(Subsessions.Definition)
  const brain = yield* sessions.create({
    location,
    agent: Agent.ID.make("molly"),
    model: Model.Ref.make({ id: Model.ID.make("molly"), providerID: Provider.ID.make("test") }),
    ...(brainPermissions ? { permissions: brainPermissions } : {}),
  })
  const tools = Context.get(services, Tool.Service)
  const agent = (id: string) => agents.find((item) => item.id === id)
  const permissions = Context.get(services, Permission.Service)
  return { agents, agent, sessions, llm, rpc, brain, tools, permissions, location, dir: dir.path }
})


const eventually = <A, E, R>(check: () => Effect.Effect<A, E, R>, attempts = 100): Effect.Effect<A, E, R> =>
  check().pipe(
    Effect.catchCause((cause) =>
      attempts <= 1
        ? Effect.failCause(cause)
        : Effect.promise(() => Bun.sleep(50)).pipe(Effect.andThen(eventually(check, attempts - 1))),
    ),
  )

const startCall = (id: string, input: Record<string, unknown>) =>
  TestLLM.toolCall(id, "session_start", { title: "Worker", name: "worker", prompt: "Write the notes.", initiation: "user_asked", use_worktree: false, ...input })

describe("sub-sessions", () => {
  e2e.live("the parent starts a session, it works, and the parent gets its report and is woken", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      yield* h.llm.serve(
        script({
          molly: [startCall("call-start", {}), withUsage("Started; waiting.", "brain-1", 100, 10), withUsage("Noted the report.", "brain-2", 100, 10)],
          sub: [withUsage("done: notes are in NOTES.md", "sub-1", 100, 10)],
        }),
      )
      yield* h.sessions.prompt({ sessionID: h.brain.id, text: "Start a worker for the notes." })
      yield* h.sessions.wait(h.brain.id)

      // The session exists as a root session of its own, linked to the parent by its marker.
      const all = (yield* h.sessions.list({})).data
      const worker = all.find((item) => item.id !== h.brain.id && SubsessionLink.read(item) !== undefined)
      expect(worker).toBeDefined()
      expect(worker!.parentID).toBeUndefined()
      const link = SubsessionLink.read(worker!)!
      expect(link.parentID).toBe(h.brain.id)
      expect(link.name).toBe("worker")
      expect(link.initiation).toBe("user_asked")
      // It runs under the parent's agent, and may not start sessions itself.
      expect(worker!.agent).toBe(h.brain.agent)
      expect(worker!.permissions).toContainEqual({ action: "session_start", resource: "*", effect: "deny" })

      // Its turn ends; the parent is told, and since nothing else works it is started again.
      yield* h.sessions.wait(worker!.id)
      yield* eventually(() =>
        Effect.gen(function* () {
          const messages = yield* h.sessions.context(h.brain.id)
          const report = messages.find((message) => message.type === "synthetic" && message.text.includes("<session-report"))
          expect(report).toBeDefined()
          expect(report!.type === "synthetic" && report!.text).toContain('name="worker"')
          expect(report!.type === "synthetic" && report!.text).toContain("done: notes are in NOTES.md")
          expect(report!.type === "synthetic" && report!.text).toContain("No linked session is working now.")
          // The parent ran again on the report: its second reply comes after it.
          const after = messages.slice(messages.indexOf(report!) + 1)
          expect(
            after.some((message) => message.type === "assistant" && message.content.some((part) => part.type === "text" && part.text === "Noted the report.")),
          ).toBe(true)
        }),
      )
    }),
    30_000,
  )
})
