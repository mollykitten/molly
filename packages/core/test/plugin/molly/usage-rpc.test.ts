import { afterAll, describe, expect } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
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
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { MollyUsage } from "@opencode/schema/molly-usage"
import { SessionEvent } from "@opencode/schema/session-event"
import { SessionMessage } from "@opencode/schema/session-message"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Deferred, Effect, Layer, Stream } from "effect"
import { HttpClient, HttpClientResponse } from "effect/http"
import { MollyUsagePlugin } from "@opencode/core/plugin/molly/usage"
import { tempGlobalLayer } from "../../fixture/global"
import { offlineModels } from "../../fixture/models"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"

process.env.MOLLY_FLAG_DEFAULTS ??= "0"
// The plugin reads MOLLY_HOME from the environment on every call: point it at a temporary directory, never at ~/.molly.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-usage-rpc-")))
const previousHome = process.env.MOLLY_HOME
const previousJudge = process.env.MOLLY_JUDGE
const previousCaps = ["MOLLY_CAP_SESSION", "MOLLY_CAP_DAY", "MOLLY_CAP_MONTH"].map((name) => [name, process.env[name]] as const)
process.env.MOLLY_HOME = path.join(tmp, "home")
delete process.env.MOLLY_JUDGE
for (const [name] of previousCaps) delete process.env[name]
afterAll(() => {
  if (previousHome === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previousHome
  if (previousJudge !== undefined) process.env.MOLLY_JUDGE = previousJudge
  for (const [name, value] of previousCaps) if (value !== undefined) process.env[name] = value
  rmSync(tmp, { recursive: true, force: true })
})

const e2e = testEffect(Layer.empty)
const nodes = LayerNode.group([Database.node, Bus.node, Job.node, Session.node, SessionExecution.node, LocationServiceMap.node, SessionStore.node, KV.node])

const harness = Effect.fnUntraced(function* (files: Record<string, string> = {}) {
  // Each test starts from an empty home: the settings, slot and ledger files are shared by the whole run otherwise.
  rmSync(path.join(tmp, "home"), { recursive: true, force: true })
  const dir = yield* tmpdirScoped()
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir.path, name)), { recursive: true })
    writeFileSync(path.join(dir.path, name), text)
  }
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
  const rpc = Context.get(services, Rpc.Service).client(MollyUsage.Definition)
  return { dir: dir.path, rpc, bus: Context.get(context, Bus.Service), sessions: Context.get(context, Session.Service), location }
})



const NOW = Date.UTC(2026, 11, 8, 14, 0, 0)

const ledger = (lines: object[]) => {
  mkdirSync(path.join(tmp, "home", "routing"), { recursive: true })
  writeFileSync(path.join(tmp, "home", "routing", "ledger.jsonl"), [{ since: NOW - 30 * 86_400_000 }, ...lines].map((line) => JSON.stringify(line)).join("\n") + "\n")
}

describe("molly.usage over the real plugin host", () => {
  e2e.live("an empty home: Claude is unknown until its first reply, Molly's own meters are zero, nothing is listed", () =>
    Effect.gen(function* () {
      MollyUsagePlugin.claude.clear()
      const h = yield* harness()
      const state = yield* h.rpc.state({})

      expect(state.rows.map((row) => `${row.provider}:${row.state}`)).toEqual(["claude-agent:unknown", "molly:ready"])
      expect(state.rows[0]).toMatchObject({ note: "unknown until the first reply", windows: [] })
      expect(state.days).toEqual([])
      expect(state.sessions).toEqual([])
      expect(state.today).toBe(0)
      expect(state.month).toBe(0)
    }),
  )

  e2e.live("the ledger becomes days, sessions and today's and this month's spend", () =>
    Effect.gen(function* () {
      MollyUsagePlugin.claude.clear()
      const now = Date.now()
      // The harness starts every test from an empty home, so the ledger is written after it.
      const h = yield* harness()
      ledger([
        { t: now - 2 * 86_400_000, kind: "session", cost: 1.25, session: "ses_old", root: "ses_old", cumulative: 1.25 },
        { t: now - 60_000, kind: "session", cost: 0.5, session: "ses_new", root: "ses_new", cumulative: 0.5 },
      ])
      const state = yield* h.rpc.state({})

      expect(state.sessions.map((session) => [session.sessionID, session.cost])).toEqual([["ses_new", 0.5], ["ses_old", 1.25]])
      expect(state.days.length).toBeGreaterThanOrEqual(1)
      expect(state.today).toBeCloseTo(0.5, 5)
      expect(state.rows.find((row) => row.provider === "molly")?.windows.map((window) => window.window)).toEqual(["day", "month"])
    }),
  )

  e2e.live("a step that ends with the SDK's rate limit in its native data turns Claude's row ready, and tells the window", () =>
    Effect.gen(function* () {
      MollyUsagePlugin.claude.clear()
      const h = yield* harness()
      // Plugins hear the events of the sessions of their own project, so the step belongs to a real one.
      const session = yield* h.sessions.create({ location: h.location, title: "Usage" })
      const changed = Deferred.makeUnsafe<void>()
      yield* h.rpc.events.subscribe("changed").pipe(Stream.runForEach(() => Deferred.succeed(changed, undefined)), Effect.forkScoped({ startImmediately: true }))
      yield* Effect.sleep("50 millis")
      const resets = Math.round(Date.now() / 1000) + 7200
      yield* h.bus.publish(SessionEvent.Step.Ended, {
        sessionID: session.id,
        assistantMessageID: SessionMessage.ID.create(),
        finish: "stop",
        cost: 0,
        tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } },
        native: { rateLimit: { status: "allowed", resetsAt: resets, rateLimitType: "five_hour", unifiedWindows: { five_hour: { utilization: 0.42, resetsAt: resets } } } },
      } as never)
      yield* Deferred.await(changed).pipe(Effect.timeout("5 seconds"))
      const state = yield* h.rpc.state({})

      expect(state.rows[0]).toMatchObject({ provider: "claude-agent", state: "ready" })
      expect(state.rows[0]?.windows[0]).toMatchObject({ window: "five_hour", unit: "fraction", used: 0.42, source: "sdk-stream", status: "ok", resetsAt: resets * 1000 })
    }),
  )

  e2e.live("a step without a rate limit changes nothing", () =>
    Effect.gen(function* () {
      MollyUsagePlugin.claude.clear()
      const h = yield* harness()
      const session = yield* h.sessions.create({ location: h.location, title: "Usage" })
      yield* h.bus.publish(SessionEvent.Step.Ended, { sessionID: session.id, assistantMessageID: SessionMessage.ID.create(), finish: "stop", cost: 0, tokens: { input: 1, output: 1, reasoning: 0, cache: { read: 0, write: 0 } }, native: { other: 1 } } as never)
      yield* Effect.sleep("200 millis")
      expect((yield* h.rpc.state({})).rows[0]?.state).toBe("unknown")
    }),
  )
})

describe("asking OpenRouter's key endpoint", () => {
  const stub = (respond: (request: { url: string; headers: Record<string, string> }) => Response | Error) => {
    const seen: Array<{ url: string; headers: Record<string, string> }> = []
    const client = HttpClient.make((request) => {
      const entry = { url: request.url, headers: { ...request.headers } }
      seen.push(entry)
      const result = respond(entry)
      return result instanceof Error ? Effect.fail(result as never) : Effect.succeed(HttpClientResponse.fromWeb(request, result))
    })
    return { client, seen }
  }

  e2e.live("sends the connected key to /key and nothing else of the user's, and reads the answer", () =>
    Effect.gen(function* () {
      const { client, seen } = stub(() => Response.json({ data: { limit: 50, limit_remaining: 12.3, limit_reset: "monthly", usage_daily: 1, usage_monthly: 37.7 } }))
      // The app's shared client is built with trace propagation off under the Molly brand (`effect/app-node-platform.ts`).
      const row = yield* MollyUsagePlugin.askKey(client, "sk-or-v1-test", "molly/0.0.0", { now: () => NOW }).pipe(
        Effect.provideService(HttpClient.TracerPropagationEnabled, false),
      )

      expect(seen).toHaveLength(1)
      expect(seen[0]?.url).toBe("https://openrouter.ai/api/v1/key")
      expect(seen[0]?.headers["authorization"]).toBe("Bearer sk-or-v1-test")
      expect(seen[0]?.headers["user-agent"]).toBe("molly/0.0.0")
      expect(Object.keys(seen[0]?.headers ?? {}).filter((name) => /^(traceparent|b3|x-opencode)/i.test(name))).toEqual([])
      expect(row).toMatchObject({ provider: "openrouter", state: "ready" })
      expect(row.windows[0]).toMatchObject({ window: "key", remaining: 12.3, limit: 50 })
    }),
  )

  e2e.live("a base URL of the user's own is asked instead, and a bad one is no address", () =>
    Effect.gen(function* () {
      const { client, seen } = stub(() => Response.json({ data: { limit: 5, limit_remaining: 4 } }))
      yield* MollyUsagePlugin.askKey(client, "k", "ua", { now: () => NOW, baseURL: "http://127.0.0.1:4020/v1" })

      expect(seen[0]?.url).toBe("http://127.0.0.1:4020/v1/key")
      expect(MollyUsagePlugin.resolveBaseURL(undefined)).toBe("https://openrouter.ai/api/v1")
      expect(MollyUsagePlugin.resolveBaseURL(" http://127.0.0.1:4020/v1/ ")).toBe("http://127.0.0.1:4020/v1")
      expect(MollyUsagePlugin.resolveBaseURL("file:///etc/passwd")).toBeUndefined()
      expect(MollyUsagePlugin.resolveBaseURL("nonsense")).toBeUndefined()
    }),
  )

  e2e.live("a refused key, a server error and a transport failure are rows that hold no key", () =>
    Effect.gen(function* () {
      const refused = yield* MollyUsagePlugin.askKey(stub(() => new Response("no", { status: 401 })).client, "sk-or-secret", "ua", { now: () => NOW })
      const broken = yield* MollyUsagePlugin.askKey(stub(() => new Response("no", { status: 503 })).client, "sk-or-secret", "ua", { now: () => NOW })
      const down = yield* MollyUsagePlugin.askKey(stub(() => new Error("connect ECONNREFUSED sk-or-secret")).client, "sk-or-secret", "ua", { now: () => NOW })

      expect(refused).toMatchObject({ state: "error", note: "OpenRouter refused the key" })
      expect(broken.note).toBe("OpenRouter answered 503")
      expect(down).toMatchObject({ state: "error", note: "OpenRouter could not be reached" })
      expect(JSON.stringify([refused, broken, down])).not.toContain("sk-or-secret")
    }),
  )
})

describe("the gap between two forced asks", () => {
  e2e.live("lets the first through, holds the rest for the gap, then lets one more through", () =>
    Effect.gen(function* () {
      const gate = MollyUsagePlugin.throttle(10_000)

      expect([gate(1_000), gate(1_001), gate(10_999), gate(11_000), gate(11_001)]).toEqual([true, false, false, true, false])
    }),
  )
})
