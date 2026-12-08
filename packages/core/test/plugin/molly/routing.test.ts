import { describe, expect } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { StreamEvent } from "@opencode/ai/effect"
import type { AI } from "@opencode/ai/effect"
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
import { ModelGate } from "@opencode/core/model-gate"
import { Permission } from "@opencode/core/permission"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { CAP_ACTION, ESCALATE_ACTION } from "@opencode/core/plugin/molly/routing"
import { Provider } from "@opencode/core/provider"
import { Rpc } from "@opencode/core/rpc"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { Money } from "@opencode/schema/money"
import { Routing } from "@molly/plugin-team/routing/rpc"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Layer } from "effect"
import { tempGlobalLayer } from "../../fixture/global"
import { offlineModels } from "../../fixture/models"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"

// The real plugin host and session runner, the real model selection with its hooks and spend gate, and a scripted
// model. Nothing here talks to a provider or costs money: every price below is a number in a test catalog.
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

const router = Provider.ID.make("router")
const other = Provider.ID.make("other")
const ref = (providerID: Provider.ID, id: string) => Model.Ref.make({ providerID, id: Model.ID.make(id) })
const AUTO = ref(router, "auto")

/** $1 for every token of input: a turn that reads one token costs one dollar, which makes the caps easy to read. */
const price = {
  input: Money.USDPerMillionTokens.make(1_000_000),
  output: Money.USDPerMillionTokens.zero,
  cache: { read: Money.USDPerMillionTokens.zero, write: Money.USDPerMillionTokens.zero },
}
const cheaper = { ...price, input: Money.USDPerMillionTokens.make(100_000) }

const turn = (text: string, id: string, tokens = 1) =>
  TestLLM.complete(
    { reason: "stop", usage: { inputTokens: tokens, nonCachedInputTokens: tokens, outputTokens: 0 } },
    StreamEvent.textStart({ id }),
    StreamEvent.textDelta({ id, text }),
    StreamEvent.textEnd({ id }),
  )

const until = <A, E>(check: Effect.Effect<A | undefined, E>) =>
  Effect.gen(function* () {
    for (let attempt = 0; attempt < 400; attempt++) {
      const value = yield* check
      if (value !== undefined) return value
      yield* Effect.sleep("25 millis")
    }
    return yield* Effect.die(new Error("timed out waiting"))
  })

const harness = Effect.fnUntraced(function* (input: {
  readonly global?: unknown
  readonly project?: unknown
  readonly judge?: unknown
  /** More models of the test catalog, priced below the others. */
  readonly models?: ReadonlyArray<readonly [Provider.ID, string]>
  /** Answers every request that is not a review. */
  readonly respond?: (
    request: { readonly model: { readonly id: string } },
    seen: string[],
  ) => TestLLM.Response | undefined
}) {
  const home = mkdtempSync(path.join(os.tmpdir(), "molly-routing-home-"))
  process.env.MOLLY_HOME = home
  // The test script switches the judge off for everything else; the escalation tests are driven by it.
  process.env.MOLLY_JUDGE = input.judge === undefined ? "off" : "executors"
  if (input.global !== undefined) {
    mkdirSync(path.join(home, "routing"), { recursive: true })
    writeFileSync(path.join(home, "routing", "settings.json"), JSON.stringify(input.global))
  }
  const dir = yield* tmpdirScoped()
  mkdirSync(path.join(dir.path, ".molly"), { recursive: true })
  if (input.project !== undefined)
    writeFileSync(path.join(dir.path, ".molly", "routing.json"), JSON.stringify(input.project))
  writeFileSync(path.join(dir.path, ".molly", "judge.json"), JSON.stringify(input.judge ?? { mode: "off" }))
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
    ]),
    scope,
  )
  const services = yield* Context.get(context, LocationServiceMap.Service).contextEffect(location)
  yield* Plugin.awaitActivation.pipe(Effect.provideContext(services))
  yield* Provider.Service.use((providers) =>
    providers.transform((editor) => {
      for (const id of [router, other])
        editor.update(id, (provider) => void (provider.package = "@opencode/ai/providers/openai"))
      for (const [provider, id] of [
        [router, "auto"],
        [router, "cheap"],
        [router, "big"],
        [other, "opus"],
        [other, "reviewer"],
      ] as const)
        editor.models.update(provider, Model.ID.make(id), (model) => void (model.cost = [price]))
      for (const [provider, id] of input.models ?? [])
        editor.models.update(provider, Model.ID.make(id), (model) => void (model.cost = [cheaper]))
    }),
  ).pipe(Effect.provideContext(services))

  const sessions = Context.get(context, Session.Service)
  const llm = Context.get(llmContext, TestLLM.Test)
  const rpc = Context.get(services, Rpc.Service).client(Routing.Definition)
  const permission = Context.get(services, Permission.Service)
  const gate = Context.get(services, ModelGate.Service)
  const models = Context.get(services, SessionRunnerModel.Service)
  const hooks = Context.get(services, PluginHooks.Service)
  const available = Context.get(services, Model.Service).available
  const requests: string[] = []
  const texts: string[] = []
  /** Every message of every request, as the model received them. */
  const bodies: string[] = []
  yield* llm.serve((request) => {
    if (JSON.stringify(request.messages.at(-1)).includes("You are an independent reviewer"))
      return TestLLM.text('{"verdict":"not_done","reasons":["Not yet."]}', `review-${requests.length}`)
    requests.push(request.model.id)
    texts.push(JSON.stringify(request.messages.at(-1)).slice(0, 160))
    bodies.push(JSON.stringify(request.messages))
    // A title is free here, so that "one turn costs one dollar" holds for the caps.
    if (JSON.stringify(request.messages.at(-1)).includes("Reply with only the title"))
      return turn("A title", `title-${requests.length}`, 0)
    return input.respond?.(request, requests) ?? turn("Done.", `turn-${requests.length}`)
  })
  const create = (
    options: {
      readonly model?: Model.Ref
      readonly parentID?: Session.ID
      readonly id?: string
      readonly permissions?: ReadonlyArray<{ action: string; resource: string; effect: "allow" | "deny" | "ask" }>
    } = {},
  ) => {
    const base = {
      agent: Agent.ID.make("build"),
      model: options.model ?? AUTO,
      ...(options.id ? { id: Session.ID.make(options.id) } : {}),
      ...(options.permissions ? { permissions: [...options.permissions] } : {}),
    }
    return options.parentID
      ? sessions.create({ ...base, parentID: options.parentID })
      : sessions.create({ ...base, location })
  }
  /** The card the user is looking at, or undefined. */
  const card = (action: string) =>
    permission.list().pipe(Effect.map((list) => list.find((item) => item.action === action)))
  const answer = (action: string, reply: "once" | "reject") =>
    until(card(action)).pipe(Effect.flatMap((item) => permission.reply({ requestID: item.id, reply })))
  const prompt = (sessionID: Session.ID, text = "go") =>
    sessions.prompt({ sessionID, text }).pipe(Effect.andThen(sessions.wait(sessionID)))
  const state = (sessionID: Session.ID) => rpc.state({ sessionID })
  /** The session has gone idle after its last message. `wait` can return before a queued prompt has started. */
  const idle = (sessionID: Session.ID) =>
    until(
      sessions
        .messages({ sessionID, order: "asc" })
        .pipe(Effect.map((messages) => (messages.length > 1 && messages.at(-1)?.type === "idle" ? true : undefined))),
    )
  return {
    sessions,
    llm,
    rpc,
    permission,
    gate,
    models,
    hooks,
    available,
    requests,
    texts,
    bodies,
    create,
    card,
    answer,
    prompt,
    state,
    idle,
  }
})

describe("routing by request kind", () => {
  e2e.live("a title, a compaction and a generate request go to the cheap model, the main turn does not", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { cheap: "router/cheap" } })
      const session = yield* h.create()
      const resolve = (kind: "primary" | "title" | "compaction" | "generate") =>
        h.models.resolve(session, h.available, { kind, agent: Agent.ID.make("build") })
      expect(String((yield* resolve("primary")).ref.id)).toBe("auto")
      for (const kind of ["title", "compaction", "generate"] as const)
        expect(String((yield* resolve(kind)).ref.id)).toBe("cheap")
    }),
  )

  e2e.live("a cross-provider rule is not applied through the hook and is shown as skipped", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { routes: { compaction: "other/opus" } } })
      const session = yield* h.create()
      const resolved = yield* h.models.resolve(session, h.available, {
        kind: "compaction",
        agent: Agent.ID.make("build"),
      })
      expect(String(resolved.ref.id)).toBe("auto")
      // The request hook is what writes the decision, once per real request.
      yield* h.hooks.trigger("session", "compaction", {
        sessionID: session.id,
        agent: Agent.ID.make("build"),
        model: AUTO,
        system: [],
        messages: [],
        options: {},
        tools: {},
      } as never)
      const state = yield* h.state(session.id)
      expect(state.decisions.map((item) => item.outcome)).toEqual(["skipped"])
      expect(state.decisions[0]?.text).toContain("Not routed to other/opus")
    }),
  )

  e2e.live("a real title request is served by the cheap model and leaves one visible row in the transcript", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { cheap: "router/cheap" } })
      const session = yield* h.create()
      yield* h.prompt(session.id, "Name this session")
      // The row is recorded when the turn ends, without waking the session, so it reaches the transcript with the next turn.
      yield* until(h.state(session.id).pipe(Effect.map((state) => (state.decisions.length > 0 ? state : undefined))))
      yield* Effect.sleep("200 millis")
      yield* h.prompt(session.id, "And continue")
      const rows = yield* until(
        h.sessions.messages({ sessionID: session.id, order: "asc" }).pipe(
          Effect.map((messages) => {
            const found = messages.filter(
              (message) => message.type === "synthetic" && message.metadata?.source === "routing",
            )
            return found.length > 0 ? found : undefined
          }),
        ),
      )
      expect(rows.map((message) => (message.type === "synthetic" ? message.description : ""))).toEqual([
        "Titled by router/cheap (routing rule)",
      ])
      expect(h.requests).toContain("cheap")
      expect(h.requests).toContain("auto")
      const state = yield* h.state(session.id)
      expect(state.decisions).toHaveLength(1)
      expect(state.decisions[0]).toMatchObject({ kind: "title", outcome: "applied", model: "router/cheap" })
      // The row is for the user: the turn after it does not read it, though the row was in its history.
      expect(rows[0]?.metadata).toMatchObject({ transcriptOnly: true })
      const history = yield* h.sessions.messages({ sessionID: session.id, order: "asc" })
      const second = history.findIndex((message) => message.type === "user" && message.text === "And continue")
      expect(history.findIndex((message) => message.id === rows[0]?.id)).toBeLessThan(second)
      expect(h.bodies.at(-1)).toContain("And continue")
      expect(h.bodies.some((body) => body.includes("molly routing"))).toBe(false)
    }),
  )

  e2e.live("a routing row waiting for the next turn never runs one: a wake or a resume calls no model", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { cheap: "router/cheap" } })
      const session = yield* h.create()
      yield* h.prompt(session.id, "Name this session")
      yield* until(h.state(session.id).pipe(Effect.map((state) => (state.decisions.length > 0 ? state : undefined))))
      yield* Effect.sleep("200 millis")
      const before = h.requests.length
      // The row is in the inbox, waiting for the next turn. Resuming the idle session, or a note that wakes it, finds
      // nothing to run.
      yield* h.sessions.interrupt(session.id, { resume: true })
      yield* h.sessions.synthetic({
        sessionID: session.id,
        text: "[molly routing] another note",
        metadata: { source: "routing", transcriptOnly: true },
      })
      yield* h.sessions.wait(session.id)
      yield* Effect.sleep("300 millis")
      expect(h.requests.length).toBe(before)
      // The next real input takes the rows along, and its request has none of them.
      yield* h.prompt(session.id, "And continue")
      expect(h.requests.length).toBe(before + 1)
      expect(h.bodies.at(-1)).toContain("And continue")
      expect(h.bodies.at(-1)).not.toContain("molly routing")
      const rows = (yield* h.sessions.messages({ sessionID: session.id, order: "asc" })).filter(
        (message) => message.type === "synthetic" && message.metadata?.source === "routing",
      )
      expect(rows).toHaveLength(2)
    }),
  )

  e2e.live("a cheap model of another provider: the title is made by the session provider's model of its line", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { cheap: "other/haiku" }, models: [[router, "claude-haiku-5-5"]] })
      const session = yield* h.create()
      yield* h.prompt(session.id, "Name this session")
      const state = yield* until(
        h.state(session.id).pipe(Effect.map((state) => (state.decisions.length > 0 ? state : undefined))),
      )
      expect(h.requests).toContain("claude-haiku-5-5")
      expect(h.requests).not.toContain("haiku")
      expect(state.decisions[0]).toMatchObject({ kind: "title", outcome: "applied", model: "router/claude-haiku-5-5" })
      expect(state.decisions[0]?.text).toContain("in place of other/haiku")
    }),
  )

  e2e.live("a cheap model of another provider and none of its line here: the session's model, with no row", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { cheap: "other/haiku" } })
      const session = yield* h.create()
      yield* h.prompt(session.id, "Name this session")
      // The Team section still lists the decision.
      const state = yield* until(
        h.state(session.id).pipe(Effect.map((state) => (state.decisions.length > 0 ? state : undefined))),
      )
      expect(state.decisions[0]).toMatchObject({ kind: "title", outcome: "skipped", model: "other/haiku" })
      yield* Effect.sleep("200 millis")
      yield* h.prompt(session.id, "And continue")
      yield* h.idle(session.id)
      const messages = yield* h.sessions.messages({ sessionID: session.id, order: "asc" })
      expect(messages.some((message) => message.type === "synthetic" && message.metadata?.source === "routing")).toBe(
        false,
      )
      expect(h.requests.every((id) => id === "auto")).toBe(true)
      expect(h.bodies.some((body) => body.includes("molly routing") || body.includes("Not routed"))).toBe(false)
    }),
  )
})

describe("escalation", () => {
  const judged = {
    judge: { mode: "executors", allowOtherProviders: true, models: ["other/reviewer"], maxRounds: 5 },
  }
  // The judge sends the work back "not done"; after two rounds in a row the next main turn offers the stronger model.
  const run = (escalation: unknown) =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { escalation }, ...judged })
      const parent = yield* h.create()
      const child = yield* h.create({ parentID: parent.id })
      yield* h.sessions.prompt({ sessionID: child.id, text: "do the work" })
      // A prompt is queued, not run: wait until the worker's first request is in before anyone waits for idle.
      yield* until(Effect.sync(() => (h.requests.length > 0 ? true : undefined)))
      return { h, child }
    })

  e2e.live("asks after two judge failures, and switches only when the user accepts (same provider: right away)", () =>
    Effect.gen(function* () {
      const { h, child } = yield* run({ model: "router/big" })
      const card = yield* until(h.card(ESCALATE_ACTION))
      expect(card.resources).toEqual(["router/big"])
      expect(JSON.stringify(card.metadata)).toContain("checks sent this work back 2 times")
      // Nothing has changed while the card is open: the session still has its model, and the stronger one was not called.
      expect(String((yield* h.sessions.get(child.id)).model?.id)).toBe("auto")
      expect(h.requests.filter((id) => id === "big")).toEqual([])
      yield* h.permission.reply({ requestID: card.id, reply: "once" })
      yield* h.idle(child.id)
      expect(h.requests).toContain("big")
      expect(String((yield* h.sessions.get(child.id)).model?.id)).toBe("big")
      const state = yield* h.state(child.id)
      expect(state.decisions.find((item) => item.kind === "escalation")).toMatchObject({
        outcome: "accepted",
        model: "router/big",
      })
    }),
  )

  e2e.live("declining keeps the model and the question is not asked again", () =>
    Effect.gen(function* () {
      const { h, child } = yield* run({ model: "router/big" })
      yield* h.answer(ESCALATE_ACTION, "reject")
      yield* h.idle(child.id)
      expect(h.requests).not.toContain("big")
      expect(String((yield* h.sessions.get(child.id)).model?.id)).toBe("auto")
      expect((yield* h.permission.list()).filter((item) => item.action === ESCALATE_ACTION)).toEqual([])
      expect((yield* h.state(child.id)).decisions.find((item) => item.kind === "escalation")?.outcome).toBe("declined")
    }),
  )

  e2e.live("another provider uses the session's model switch, which takes effect from the next model call", () =>
    Effect.gen(function* () {
      const { h, child } = yield* run({ model: "other/opus" })
      yield* h.answer(ESCALATE_ACTION, "once")
      yield* h.idle(child.id)
      expect((yield* h.sessions.get(child.id)).model).toMatchObject({ providerID: "other", id: "opus" })
      expect(h.requests).toContain("opus")
    }),
  )

  e2e.live("never without the user unless the global config turned auto on", () =>
    Effect.gen(function* () {
      const { h, child } = yield* run({ model: "router/big", auto: true })
      yield* h.idle(child.id)
      const state = yield* h.state(child.id)
      expect(state.decisions.find((item) => item.kind === "escalation")?.text).toContain("(automatic)")
      expect(String((yield* h.sessions.get(child.id)).model?.id)).toBe("big")
    }),
  )

  e2e.live("an automation run is never asked: nobody is there to answer the card", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { escalation: { model: "router/big" } }, ...judged })
      const owner = yield* h.create()
      const run = yield* h.create({ parentID: owner.id, id: "ses_aut_test_1" })
      yield* h.sessions.prompt({ sessionID: run.id, text: "do the work" })
      yield* h.idle(run.id)
      expect((yield* h.permission.list()).filter((item) => item.action === ESCALATE_ACTION)).toEqual([])
      expect(h.requests).not.toContain("big")
    }),
  )

  e2e.live("a project cannot turn auto on", () =>
    Effect.gen(function* () {
      const h = yield* harness({
        global: { escalation: { model: "router/big" } },
        project: { escalation: { auto: true } },
        ...judged,
      })
      const parent = yield* h.create()
      const child = yield* h.create({ parentID: parent.id })
      yield* h.sessions.prompt({ sessionID: child.id, text: "do the work" })
      yield* until(h.card(ESCALATE_ACTION))
    }),
  )
})

describe("spend caps", () => {
  // Every turn reads one token, so it costs one dollar. A $1.2 cap is warned about after the first turn, and a turn
  // started below the cap may finish past it.
  const caps = { caps: { session: 1.2 } }

  e2e.live("warns at 80%, stops at 100% with a card, and Stop ends the call", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: caps })
      const session = yield* h.create()
      expect((yield* h.state(session.id)).header).toMatchObject({ text: "$0.00 of $1.20", level: "ok" })
      yield* h.prompt(session.id)
      yield* until(
        h.state(session.id).pipe(Effect.map((state) => (state.header?.text === "$1.00 of $1.20" ? state : undefined))),
      )
      expect((yield* h.state(session.id)).header).toMatchObject({ level: "warn", text: "$1.00 of $1.20" })
      // Below the cap a new turn starts; it ends past it.
      yield* h.prompt(session.id)
      yield* until(h.state(session.id).pipe(Effect.map((state) => (state.level === "stop" ? state : undefined))))
      const before = h.requests.length
      yield* h.sessions.prompt({ sessionID: session.id, text: "again" })
      const card = yield* until(h.card(CAP_ACTION))
      expect(card.resources).toEqual(["session"])
      expect(JSON.stringify(card.metadata)).toContain("$2.00 of $1.20")
      yield* h.permission.reply({ requestID: card.id, reply: "reject" })
      yield* h.sessions.wait(session.id)
      // The model was never called, and the failure says why.
      expect(h.requests.length).toBe(before)
      const messages = yield* h.sessions.messages({ sessionID: session.id, order: "asc" })
      expect(JSON.stringify(messages)).toContain("Spend cap reached")
      expect((yield* h.state(session.id)).decisions.at(-1)).toMatchObject({ kind: "cap", outcome: "stopped" })
    }),
  )

  e2e.live("raise once lets the next call through, and the cap comes back at the new limit", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: caps })
      const session = yield* h.create()
      yield* h.prompt(session.id)
      yield* h.prompt(session.id)
      yield* until(h.state(session.id).pipe(Effect.map((state) => (state.level === "stop" ? state : undefined))))
      yield* h.sessions.prompt({ sessionID: session.id, text: "raise" })
      yield* h.answer(CAP_ACTION, "once")
      yield* h.sessions.wait(session.id)
      const state = yield* until(
        h.state(session.id).pipe(Effect.map((item) => (item.caps[0]?.spent === 3 ? item : undefined))),
      )
      expect(state.caps[0]).toMatchObject({ cap: 1.2, limit: 2.4, spent: 3, level: "stop" })
      expect(state.decisions.some((item) => item.outcome === "raised")).toBe(true)
      // The raise is state, not config: the configured cap is untouched, and the stop is back at the new limit.
      yield* h.sessions.prompt({ sessionID: session.id, text: "again" })
      yield* h.answer(CAP_ACTION, "reject")
      yield* h.sessions.wait(session.id)
    }),
  )

  e2e.live(
    "ending the session with the card open releases the window: the next turn asks again, it does not hang",
    () =>
      Effect.gen(function* () {
        const h = yield* harness({ global: caps })
        const session = yield* h.create()
        yield* h.prompt(session.id)
        yield* h.prompt(session.id)
        yield* until(h.state(session.id).pipe(Effect.map((state) => (state.level === "stop" ? state : undefined))))
        yield* h.sessions.prompt({ sessionID: session.id, text: "first" })
        yield* until(h.card(CAP_ACTION))
        yield* h.sessions.interrupt(session.id)
        yield* until(Effect.map(h.card(CAP_ACTION), (card) => (card === undefined ? true : undefined)))
        yield* h.sessions.prompt({ sessionID: session.id, text: "second" })
        yield* h.answer(CAP_ACTION, "reject")
      }),
  )

  e2e.live("raising one window asks for the next one that is also past its limit", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { caps: { session: 1.2, day: 1.5 } } })
      const session = yield* h.create()
      yield* h.prompt(session.id)
      yield* h.prompt(session.id)
      yield* until(h.state(session.id).pipe(Effect.map((state) => (state.level === "stop" ? state : undefined))))
      yield* h.sessions.prompt({ sessionID: session.id, text: "both" })
      const first = yield* until(h.card(CAP_ACTION))
      expect(first.resources).toEqual(["session"])
      yield* h.permission.reply({ requestID: first.id, reply: "once" })
      // The session's window is raised, but the day is past its cap too: it is asked as well, before the call goes.
      const second = yield* until(
        h.card(CAP_ACTION).pipe(Effect.map((card) => (card && card.id !== first.id ? card : undefined))),
      )
      expect(second.resources).toEqual(["day"])
      yield* h.permission.reply({ requestID: second.id, reply: "reject" })
      yield* h.sessions.wait(session.id)
      expect(h.requests.filter((id) => id === "auto")).toHaveLength(3)
    }),
  )

  e2e.live("a subagent's spend counts toward its root session's cap", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: caps })
      const parent = yield* h.create()
      const child = yield* h.create({ parentID: parent.id })
      yield* h.prompt(child.id)
      const seen = yield* until(
        h.state(parent.id).pipe(Effect.map((state) => (state.caps[0]?.spent === 1 ? state : undefined))),
      )
      expect(seen.header?.text).toBe("$1.00 of $1.20")
      yield* h.sessions.prompt({ sessionID: parent.id, text: "go" })
      // The parent's own turn plus the child's turn is past the cap, though neither is alone.
      const stopped = yield* until(
        h.state(parent.id).pipe(Effect.map((state) => (state.level === "stop" ? state : undefined))),
      )
      expect(stopped.header?.text).toBe("$2.00 of $1.20")
      // Another step of the same run is a new call past the cap, so the user is asked.
      yield* h.answer(CAP_ACTION, "reject")
    }),
  )

  e2e.live("background work stops silently and is logged: no card, no model call", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { caps: { day: 0.5 } } })
      const session = yield* h.create()
      yield* h.prompt(session.id)
      yield* until(h.state(session.id).pipe(Effect.map((state) => (state.level === "stop" ? state : undefined))))
      const refused = yield* h.gate.check({ kind: "text", model: AUTO }).pipe(Effect.flip)
      expect(refused).toBeInstanceOf(ModelGate.RefusedError)
      expect(refused.message).toContain("background work is stopped")
      // A title or a compaction of the session stops the same way, and an automation's run too.
      const title = yield* h.models
        .resolve(session, h.available, { kind: "title", agent: Agent.ID.make("title") })
        .pipe(Effect.flip)
      expect(title).toBeInstanceOf(ModelGate.RefusedError)
      const run = yield* h.create({ parentID: session.id, id: "ses_aut_test_1" })
      const before = h.requests.length
      yield* h.prompt(run.id)
      expect(h.requests.length).toBe(before)
      expect((yield* h.permission.list()).filter((item) => item.action === CAP_ACTION)).toEqual([])
      // Not silent: the stop is written to the session, with what to do about it.
      const state = yield* until(
        h.state(session.id).pipe(
          Effect.map((item) => (item.decisions.some((decision) => decision.text.includes("Background work stopped at the day cap")) ? item : undefined)),
        ),
      )
      expect(state.decisions.find((decision) => decision.text.includes("Background work stopped"))?.text).toContain("Settings → Models")
    }),
  )

  e2e.live("spend warnings are on by default: a row once a window and an amber header, and nothing stops", () =>
    Effect.gen(function* () {
      const h = yield* harness({})
      const session = yield* h.create()
      // $21 today, past the built-in $20 day warning; nobody set a cap.
      yield* h.gate.report({ model: AUTO, cost: 21, tokens: { input: 10, output: 1 } })
      yield* until(h.state(session.id).pipe(Effect.map((state) => (state.backgroundToday > 0 ? state : undefined))))
      const before = h.requests.length
      yield* h.prompt(session.id)
      const state = yield* until(
        h.state(session.id).pipe(
          Effect.map((item) => (item.decisions.some((decision) => decision.text.includes("Spend warnings are on by default")) ? item : undefined)),
        ),
      )
      // The call went through: a warning never stops a request, and no card was asked.
      expect(h.requests.length).toBeGreaterThan(before)
      expect((yield* h.permission.list()).filter((item) => item.action === CAP_ACTION)).toEqual([])
      expect(state.decisions.find((decision) => decision.text.includes("on by default"))?.text).toContain("Settings → Models")
      expect(state.header).toMatchObject({ level: "warn", text: "$22 spent today" })
      expect(state.level).toBe("warn")
      // The explanation is given once; a second turn in the same window adds no second row.
      yield* h.prompt(session.id)
      expect((yield* h.state(session.id)).decisions.filter((decision) => decision.kind === "cap")).toHaveLength(1)
    }),
  )

  e2e.live("a cap of the user's silences the default warning for that scope", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { caps: { day: 100 } } })
      const session = yield* h.create()
      yield* h.gate.report({ model: AUTO, cost: 21, tokens: { input: 10, output: 1 } })
      yield* until(h.state(session.id).pipe(Effect.map((state) => (state.backgroundToday > 0 ? state : undefined))))
      yield* h.prompt(session.id)
      expect((yield* h.state(session.id)).decisions).toEqual([])
    }),
  )

  e2e.live("what no session records, such as a review, counts toward the day", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { caps: { day: 1 } } })
      const session = yield* h.create()
      yield* h.gate.report({ model: AUTO, cost: 0.9, tokens: { input: 10, output: 1 } })
      const state = yield* until(
        h.state(session.id).pipe(Effect.map((item) => (item.backgroundToday > 0 ? item : undefined))),
      )
      expect(state.caps.find((cap) => cap.scope === "day")).toMatchObject({ scope: "day", spent: 0.9, level: "warn" })
      expect(state.backgroundToday).toBeCloseTo(0.9)
    }),
  )

  e2e.live("a project can lower a cap but not raise it, and cannot switch the global one off", () =>
    Effect.gen(function* () {
      const raised = yield* harness({ global: { caps: { session: 1.2 } }, project: { caps: { session: 100 } } })
      const a = yield* raised.create()
      expect((yield* raised.state(a.id)).caps[0]).toMatchObject({ cap: 1.2 })
      const lowered = yield* harness({ global: { caps: { session: 1.2 } }, project: { caps: { session: 0.5 } } })
      const b = yield* lowered.create()
      expect((yield* lowered.state(b.id)).caps[0]).toMatchObject({ cap: 0.5 })
      yield* lowered.prompt(b.id)
      yield* until(lowered.state(b.id).pipe(Effect.map((state) => (state.level === "stop" ? state : undefined))))
      yield* lowered.sessions.prompt({ sessionID: b.id, text: "again" })
      yield* lowered.answer(CAP_ACTION, "reject")
    }),
  )

  e2e.live("the card is asked even when the user's permission rules allow everything", () =>
    Effect.gen(function* () {
      const h = yield* harness({ global: { caps: { session: 0.5 } } })
      const session = yield* h.create({ permissions: [{ action: "*", resource: "*", effect: "allow" }] })
      yield* h.prompt(session.id)
      yield* until(h.state(session.id).pipe(Effect.map((state) => (state.level === "stop" ? state : undefined))))
      yield* h.sessions.prompt({ sessionID: session.id, text: "again" })
      yield* until(h.card(CAP_ACTION))
    }),
  )
})
