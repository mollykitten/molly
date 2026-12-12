import { describe, expect } from "bun:test"
import { LanguageModel, StreamEvent, type LLMRequest } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/protocols"
import { TestAI } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Database } from "@opencode/core/database/database"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { aiClient } from "@opencode/core/effect/app-node-platform"
import { EventTable } from "@opencode/core/event/sql"
import type { FileSystem } from "@opencode/core/filesystem"
import { Flag } from "@opencode/core/flag"
import { Instance } from "@opencode/core/instance/service"
import { Instructions } from "@opencode/core/instructions/index"
import { Job } from "@opencode/core/job"
import { Location } from "@opencode/core/location"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import type { LocationServices } from "@opencode/core/location-services"
import { ModelGate } from "@opencode/core/model-gate"
import { ModelResolver } from "@opencode/core/model-resolver"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { IdleCompactionPlugin } from "@opencode/core/plugin/molly/idle-compaction"
import { Model } from "@opencode/core/model"
import { Project } from "@opencode/core/project"
import { ProjectTable } from "@opencode/core/project/sql"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionCompaction } from "@opencode/core/session/compaction"
import { SessionContext } from "@opencode/core/session/context"
import { BusyError } from "@opencode/core/session/error"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionInbox } from "@opencode/core/session/inbox"
import { SessionMessage } from "@opencode/core/session/message"
import { SessionModelRequest } from "@opencode/core/session/model-request"
import { SessionProjector } from "@opencode/core/session/projector"
import { SessionRunner } from "@opencode/core/session/runner/index"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionMessageTable, SessionTable } from "@opencode/core/session/sql"
import { SessionStore } from "@opencode/core/session/store"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Context, DateTime, Deferred, Effect, Fiber, Layer, Logger, Schema, Stream } from "effect"
import { TestClock } from "effect/testing"
import { asc, eq } from "drizzle-orm"
import { makeLocationServiceMap } from "../fixture/location-service-map"
import { testEffect } from "../lib/effect"
import { host } from "./host"

let requests: LLMRequest[] = []
/** Runs before a summary request's response streams; tests hold it back to keep the summary in flight. */
let beforeResponse: Effect.Effect<void> = Effect.void

const resolved = SessionRunnerModel.resolved(
  LanguageModel.make({ id: "summary-model", provider: "test", route: OpenAIChat.route }),
  {
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    cost: [],
    limit: { context: 200_000, output: 32_000 },
  },
)
const client = TestAI.layer({
  stream: (request: LLMRequest) => {
    requests.push(request)
    return Stream.fromEffect(beforeResponse).pipe(
      Stream.drain,
      Stream.concat(
        Stream.make(
          StreamEvent.textDelta({ id: "summary", text: "## Objective\n- idle summary" }),
          StreamEvent.finish({ reason: "stop", usage: { inputTokens: 15, outputTokens: 6 } }),
        ),
      ),
    )
  },
  generate: () => Effect.die("unused"),
})
const layer = AppNodeBuilder.build(
  LayerNode.group([
    Database.node,
    Bus.node,
    Flag.node,
    Job.node,
    ModelGate.node,
    SessionInbox.node,
    SessionProjector.node,
    SessionStore.node,
    SessionCompaction.node,
    SessionModelRequest.node,
    PluginHooks.node,
  ]),
  [
    Bus.node.replace(Bus.configured({ persist: true })),
    aiClient.replace(client),
    Location.node.replace(Location.boundNode({ directory: AbsolutePath.make("/project") })),
  ],
)
const flag = (override: string) => testEffect(layer.pipe(Layer.provide(Layer.succeed(Flag.Overrides, override))))
const it = flag("idle_compaction")
const off = flag("-idle_compaction")

const user = (text: string) =>
  SessionMessage.User.make({
    id: SessionMessage.ID.create(),
    type: "user",
    text,
    time: { created: DateTime.makeUnsafe(0) },
  })
// The latest request was sent at time 0, which is when its prompt cache started to live.
const answer = (text: string, input: number) =>
  Schema.decodeUnknownSync(SessionMessage.Assistant)({
    id: SessionMessage.ID.create(),
    type: "assistant",
    agent: Agent.defaultID,
    model: { id: "summary-model", providerID: "test" },
    content: [{ type: "text", text }],
    tokens: { input, output: 100, reasoning: 0, cache: { read: 0, write: 0 } },
    time: { created: 0, completed: 1 },
  })
/** A 200k window compacts at 170k, so idle compaction starts at 85k. */
const conversation = (input: number) => [
  user("First question"),
  answer("First answer", 40_000),
  user("Second question"),
  answer("Second answer", input),
]

const loaded = (session: Session.Info, messages: readonly SessionMessage.Info[]) => ({
  session,
  agent: { id: Agent.defaultID, info: Agent.Info.default(Agent.defaultID) },
  model: resolved,
  initial: [],
  tools: { definitions: [], execute: () => Effect.die("Compaction must not execute tools") },
  messages,
})

const storeMessages = (sessionID: Session.ID, messages: readonly SessionMessage.Info[], from = 0) =>
  Effect.gen(function* () {
    const db = (yield* Database.Service).db
    yield* db
      .insert(SessionMessageTable)
      .values(
        messages.map((message, index) => {
          const { id, type, ...data } = Schema.encodeSync(SessionMessage.Info)(message)
          return {
            id: SessionMessage.ID.make(id),
            session_id: sessionID,
            type,
            seq: from + index + 1,
            time_created: 0,
            data,
          }
        }),
      )
      .run()
      .pipe(Effect.orDie)
    yield* Bus.reserveSequence(db, sessionID, from + messages.length)
  })

/** Lets the plugin's fibers run; the test clock stands still meanwhile. */
const settle = TestClock.withLive(Effect.sleep("30 millis"))
const at = (minutes: number) => TestClock.setTime(minutes * 60_000).pipe(Effect.andThen(settle))

const setup = Effect.fnUntraced(function* (options?: {
  readonly input?: number
  readonly parentID?: Session.ID
  readonly auto?: boolean
  /** The model or agent the user switched to after the latest response. */
  readonly switched?: { readonly model?: string; readonly agent?: string }
  /** Replaces the fake execution service. */
  readonly execution?: SessionExecution.Interface
}) {
  requests = []
  beforeResponse = Effect.void
  const db = (yield* Database.Service).db
  const bus = yield* Bus.Service
  const store = yield* SessionStore.Service
  const compaction = yield* SessionCompaction.Service
  if (options?.auto === false) yield* compaction.transform((editor) => editor.configure({ auto: false }))

  const sessionID = Session.ID.create()
  yield* db
    .insert(ProjectTable)
    .values({ id: Project.ID.global, worktree: AbsolutePath.make("/project"), sandboxes: [] })
    .onConflictDoNothing()
    .run()
    .pipe(Effect.orDie)
  yield* db
    .insert(SessionTable)
    .values({
      id: sessionID,
      project_id: Project.ID.global,
      parent_id: options?.parentID,
      slug: sessionID,
      directory: "/project",
      title: sessionID,
      version: "test",
      ...(options?.switched?.model
        ? { model: { providerID: Provider.ID.make("test"), id: Model.ID.make(options.switched.model) } }
        : {}),
    })
    .run()
    .pipe(Effect.orDie)
  const history = conversation(options?.input ?? 100_000)
  yield* storeMessages(sessionID, history)

  const session = store
    .get(sessionID)
    .pipe(Effect.flatMap((info) => (info ? Effect.succeed(info) : Effect.die("session missing"))))
  const contexts = SessionContext.Service.of({
    select: () =>
      session.pipe(
        Effect.map((info) => ({
          session: info,
          agent: {
            id: Agent.ID.make(options?.switched?.agent ?? Agent.defaultID),
            info: Agent.Info.default(Agent.defaultID),
          },
          instructions: Instructions.empty,
          tools: { definitions: [], execute: () => Effect.die("Compaction must not execute tools") },
        })),
      ),
    // A turn's resolution runs routing and spend caps, so the plugin must never ask for it.
    resolveModel: () => Effect.die("unused context.resolveModel"),
    load: () => Effect.die("unused context.load"),
    selectTitle: () => Effect.die("unused context.selectTitle"),
    get request(): never {
      throw new Error("unused context.request")
    },
  })

  const running = new Set<Session.ID>()
  const holds = { taken: 0, requests: 0 }
  const fakeExecution = SessionExecution.Service.of({
    active: Effect.sync(() => running),
    isActive: (id) => Effect.sync(() => running.has(id)),
    exclusive: <A, E, R>(id: Session.ID, effect: Effect.Effect<A, E, R>) =>
      Effect.suspend((): Effect.Effect<A, E | BusyError, R> => {
        if (running.has(id)) return Effect.fail(new BusyError({ sessionID: id }))
        const before = requests.length
        holds.taken++
        return effect.pipe(Effect.ensuring(Effect.sync(() => (holds.requests += requests.length - before))))
      }),
    resume: () => Effect.die("unused execution.resume"),
    wake: () => Effect.die("unused execution.wake"),
    interrupt: () => Effect.die("unused execution.interrupt"),
    awaitIdle: () => Effect.die("unused execution.awaitIdle"),
  })

  const resolver = ModelResolver.Service.of({
    resolve: () => Effect.succeed(resolved),
    fallback: () => Effect.die("unused resolver.fallback"),
    resolveModel: () => Effect.die("unused resolver.resolveModel"),
    resolveImage: () => Effect.die("unused resolver.resolveImage"),
    resolveVideo: () => Effect.die("unused resolver.resolveVideo"),
    resolveDecision: () => Effect.die("unused resolver.resolveDecision"),
  })

  const flags = yield* Flag.Service
  const toggle = { on: true }
  /** How often the plugin has looked at the session. */
  const reads = { count: 0 }
  const warnings: unknown[] = []
  const logger = Logger.make((entry) => {
    if (entry.logLevel === "Warn" || entry.logLevel === "Error") warnings.push(entry.message)
  })

  yield* IdleCompactionPlugin.Plugin.effect(
    host({
      // The real bus, so anything the compaction itself publishes reaches the plugin again.
      event: {
        subscribe: () =>
          bus.subscribe([
            SessionEvent.Execution.Started,
            SessionEvent.Execution.Succeeded,
            SessionEvent.Execution.Failed,
            SessionEvent.Execution.Interrupted,
            SessionEvent.Moved,
            SessionEvent.Archived,
            SessionEvent.RevertEvent.Staged,
            SessionEvent.Deleted,
          ]) as never,
      },
      session: { get: () => Effect.suspend(() => (reads.count++, session)) },
    }),
  ).pipe(
    Effect.provideService(SessionContext.Service, contexts),
    Effect.provideService(SessionExecution.Service, options?.execution ?? fakeExecution),
    Effect.provideService(ModelResolver.Service, resolver),
    Effect.provideService(Flag.Service, {
      ...flags,
      enabled: (key) => (toggle.on ? flags.enabled(key) : Effect.succeed(false)),
    }),
    Effect.provide(Logger.layer([logger])),
  )
  yield* settle

  const publish = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Effect.andThen(settle))
  const events = db
    .select()
    .from(EventTable)
    .where(eq(EventTable.aggregate_id, sessionID))
    .orderBy(asc(EventTable.seq))
    .all()
    .pipe(Effect.orDie)
  return {
    sessionID,
    history,
    running,
    holds,
    warnings,
    compaction,
    setFlag: (on: boolean) => Effect.sync(() => (toggle.on = on)),
    turnStarted: publish(bus.publish(SessionEvent.Execution.Started, { sessionID })),
    turnEnded: publish(bus.publish(SessionEvent.Execution.Succeeded, { sessionID })),
    shutdown: publish(bus.publish(SessionEvent.Execution.Interrupted, { sessionID, reason: "shutdown" })),
    archive: publish(bus.publish(SessionEvent.Archived, { sessionID })),
    move: publish(
      bus.publish(SessionEvent.Moved, {
        sessionID,
        location: Location.Ref.make({ directory: AbsolutePath.make("/moved") }),
        projectID: Project.ID.global,
      }),
    ),
    stageRevert: publish(
      bus.publish(SessionEvent.RevertEvent.Staged, { sessionID, revert: { messageID: history[2].id, files: [] } }),
    ),
    reads,
    remove: publish(bus.publish(SessionEvent.Deleted, { sessionID })),
    messages: store.context(sessionID),
    events,
    compactionEvents: events.pipe(
      Effect.map((rows) => rows.filter((row) => row.type.startsWith("session.compaction."))),
    ),
    row: db.select().from(SessionTable).where(eq(SessionTable.id, sessionID)).get().pipe(Effect.orDie),
    /** Applies whatever summary compaction still holds for the session. */
    applyHeld: Effect.gen(function* () {
      return yield* compaction.compact({
        reason: "idle",
        context: loaded(yield* session, yield* store.context(sessionID)),
      })
    }),
  }
})

/** Holds summary responses back until released, and records whether a held request was interrupted. */
const holdSummaries = Effect.gen(function* () {
  const release = yield* Deferred.make<void>()
  const summary = { interrupted: false }
  beforeResponse = Deferred.await(release).pipe(
    Effect.onInterrupt(() => Effect.sync(() => (summary.interrupted = true))),
  )
  return { summary, release: Deferred.succeed(release, undefined).pipe(Effect.andThen(settle)) }
})

/** The real execution service and run coordinator, with `drain` standing in for the runner. */
const buildExecution = Effect.fnUntraced(function* (drain: (sessionID: Session.ID) => Effect.Effect<void>) {
  const runner = Layer.succeed(
    SessionRunner.Service,
    SessionRunner.Service.of({
      drain: (input) => drain(input.sessionID).pipe(Effect.as(SessionRunner.DrainResult.Complete())),
    }),
  )
  const locations = Layer.effect(
    LocationServiceMap.Service,
    makeLocationServiceMap(
      () =>
        // Execution only needs the Session runner from the Location graph.
        // oxlint-disable-next-line typescript-eslint/no-unsafe-type-assertion
        runner as unknown as Layer.Layer<LocationServices, FileSystem.DirectoryNotFoundError>,
    ),
  )
  const context = yield* Layer.build(
    Layer.fresh(SessionExecution.layer).pipe(
      Layer.provide(
        AppNodeBuilder.build(Instance.node, [LocationServiceMap.node.replace(locations)]).pipe(Layer.fresh),
      ),
    ),
  )
  return Context.get(context, SessionExecution.Service)
})

/**
 * The real execution service, turns that run until `finish`, and one-shot hooks around the plugin's hold so a test can
 * act at an exact instant. Everything, `exclusive` included, is the real implementation.
 */
const realExecution = Effect.gen(function* () {
  const store = yield* SessionStore.Service
  /** The history each turn started with. */
  const seen: (readonly SessionMessage.Info[])[] = []
  const started = yield* Deferred.make<void>()
  const finish = yield* Deferred.make<void>()
  const execution = yield* buildExecution((sessionID) =>
    store.context(sessionID).pipe(
      Effect.orDie,
      Effect.tap((history) => Effect.sync(() => seen.push(history))),
      Effect.andThen(Deferred.succeed(started, undefined)),
      Effect.andThen(Deferred.await(finish)),
    ),
  )
  const hooks: {
    /** Runs right before the hold is asked for. */
    before?: Effect.Effect<void>
    /** Runs under the hold, before the plugin writes anything. */
    during?: Effect.Effect<void>
  } = {}
  const refused: unknown[] = []
  const once = (name: keyof typeof hooks) =>
    Effect.suspend(() => {
      const hook = hooks[name] ?? Effect.void
      hooks[name] = undefined
      return hook
    })
  const service = SessionExecution.Service.of({
    ...execution,
    exclusive: <A, E, R>(sessionID: Session.ID, effect: Effect.Effect<A, E, R>) =>
      once("before").pipe(
        Effect.andThen(execution.exclusive!(sessionID, once("during").pipe(Effect.andThen(effect)))),
        Effect.tapError((error) => Effect.sync(() => refused.push(error))),
      ),
  })
  return {
    execution,
    service,
    hooks,
    refused,
    seen,
    started: Deferred.await(started),
    finish: (sessionID: Session.ID) =>
      Deferred.succeed(finish, undefined).pipe(Effect.andThen(execution.awaitIdle(sessionID)), Effect.andThen(settle)),
  }
})

describe("IdleCompactionPlugin", () => {
  it.effect("stops when the flag is turned off before the timer fires", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      yield* idle.turnEnded
      yield* at(2)
      yield* idle.setFlag(false)
      yield* at(4)
      expect(requests).toHaveLength(0)
    }),
  )

  it.effect("compacts before the prompt cache expires, counted from the latest request", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      // The turn started and ran on for two minutes after its latest request was sent.
      yield* at(1)
      yield* idle.turnStarted
      yield* at(2)
      yield* idle.turnEnded
      const before = yield* idle.row
      yield* at(3.9)
      expect(requests).toHaveLength(0)

      yield* at(4)
      expect(requests).toHaveLength(1)
      const messages = yield* idle.messages
      expect(messages[0]).toMatchObject({
        type: "compaction",
        status: "completed",
        reason: "auto",
        metadata: { keepID: idle.history.at(-1)?.id },
      })
      const compaction = yield* idle.compactionEvents
      expect(compaction.map((event) => event.type.replace(/\.\d+$/, ""))).toEqual([
        "session.compaction.started",
        "session.compaction.ended",
      ])
      expect(compaction[0].data).toMatchObject({ reason: "auto" })
      // Held idle only to write: the summary was requested before.
      expect(idle.holds).toEqual({ taken: 1, requests: 0 })

      // It is no turn: the session does not move in the list or turn unread.
      const after = yield* idle.row
      expect(before?.time_updated).toBeGreaterThanOrEqual(0)
      expect(before?.time_idle).toBeGreaterThan(0)
      expect(after?.time_idle).toBe(before?.time_idle!)
      expect(after?.time_updated).toBe(before?.time_updated!)
      expect(before?.time_busy).toBeGreaterThan(0)
      expect(after?.time_busy).toBe(before?.time_busy!)
    }),
  )

  it.effect("compacts once per idle period", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      yield* idle.turnEnded
      yield* at(4)
      yield* at(60)
      expect(requests).toHaveLength(1)
      expect(yield* idle.compactionEvents).toHaveLength(2)
    }),
  )

  it.effect("a turn that starts first cancels the timer", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      yield* idle.turnEnded
      yield* at(2)
      yield* idle.turnStarted
      yield* at(60)
      expect(requests).toHaveLength(0)
      expect(yield* idle.compactionEvents).toEqual([])
    }),
  )

  it.effect("a prompt that arrives while summarizing stops the summary and nothing is applied", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      const held = yield* holdSummaries
      yield* idle.turnEnded
      const stored = yield* idle.messages
      yield* at(4)
      expect(requests).toHaveLength(1)

      yield* idle.turnStarted
      expect(held.summary.interrupted).toBe(true)
      yield* held.release
      yield* at(60)
      expect(yield* idle.compactionEvents).toEqual([])
      expect(yield* idle.messages).toEqual(stored)
      expect(idle.holds.taken).toBe(0)
    }),
  )

  it.effect("applies nothing when the history changed while summarizing", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      const held = yield* holdSummaries
      yield* idle.turnEnded
      yield* at(4)
      yield* storeMessages(idle.sessionID, [user("Ran outside a turn")], idle.history.length + 10)
      yield* held.release
      expect(idle.holds.taken).toBe(1)
      expect(yield* idle.compactionEvents).toEqual([])
      // Dropped, so the runner is free to write a fresher one.
      expect(yield* idle.applyHeld).toEqual({ status: "skipped" })
    }),
  )

  it.effect("gives up quietly when the session is busy by the time the summary is ready", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      const held = yield* holdSummaries
      yield* idle.turnEnded
      yield* at(4)
      idle.running.add(idle.sessionID)
      yield* held.release
      expect(yield* idle.compactionEvents).toEqual([])
      expect(yield* idle.applyHeld).toEqual({ status: "skipped" })
    }),
  )

  it.effect("skips a context below half the automatic threshold", () =>
    Effect.gen(function* () {
      const idle = yield* setup({ input: 80_000 })
      yield* idle.turnEnded
      yield* at(60)
      expect(requests).toHaveLength(0)
      expect(yield* idle.compactionEvents).toEqual([])
    }),
  )

  it.effect("skips a session whose model was switched since the latest response", () =>
    Effect.gen(function* () {
      const idle = yield* setup({ switched: { model: "other-model" } })
      yield* idle.turnEnded
      yield* at(4)
      expect(requests).toHaveLength(0)
    }),
  )

  it.effect("skips a session whose agent was switched since the latest response", () =>
    Effect.gen(function* () {
      const idle = yield* setup({ switched: { agent: "plan" } })
      yield* idle.turnEnded
      yield* at(4)
      expect(requests).toHaveLength(0)
    }),
  )

  it.effect("a deleted session's timer is dropped", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      yield* idle.turnEnded
      yield* idle.remove
      yield* at(4)
      expect(requests).toHaveLength(0)
    }),
  )

  it.effect("stops quietly at a spend cap", () =>
    Effect.gen(function* () {
      const asked: string[] = []
      yield* (yield* ModelGate.Service).guard((request) =>
        Effect.suspend(() => {
          asked.push(request.kind)
          return Effect.fail(new ModelGate.RefusedError({ reason: "Spend cap reached" }))
        }),
      )
      const idle = yield* setup()
      yield* idle.turnEnded
      yield* at(4)
      // Never as a turn's own call, which would ask the user to raise the cap.
      expect(asked).toEqual(["compaction"])
      expect(requests).toHaveLength(0)
      expect(yield* idle.compactionEvents).toEqual([])
    }),
  )

  it.effect("skips a subagent's session", () =>
    Effect.gen(function* () {
      const idle = yield* setup({ parentID: Session.ID.make("ses_parent") })
      yield* idle.turnEnded
      yield* at(4)
      expect(requests).toHaveLength(0)
    }),
  )

  it.effect("does nothing when automatic compaction is off", () =>
    Effect.gen(function* () {
      const idle = yield* setup({ auto: false })
      yield* idle.turnEnded
      yield* at(4)
      expect(requests).toHaveLength(0)
      expect(yield* idle.compactionEvents).toEqual([])
    }),
  )

  it.effect("arms no timer for a shutdown interruption", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      yield* idle.shutdown
      yield* at(4)
      expect(requests).toHaveLength(0)
    }),
  )

  it.effect("an archived session's timer is dropped", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      yield* idle.turnEnded
      yield* idle.archive
      yield* at(4)
      expect(requests).toHaveLength(0)
    }),
  )

  for (const [name, event] of [
    ["a moved session's timer is dropped", "move"],
    ["a staged revert drops the timer", "stageRevert"],
  ] as const) {
    it.effect(name, () =>
      Effect.gen(function* () {
        const idle = yield* setup()
        yield* idle.turnEnded
        yield* idle[event]
        const reads = idle.reads.count
        yield* at(4)
        // Not merely refused when it fired: the plugin never looked at the session again.
        expect(idle.reads.count).toBe(reads)
        expect(requests).toHaveLength(0)
      }),
    )
  }

  it.effect("asks for no summary when an unfinished response cuts the history short", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      const unfinished = Schema.decodeUnknownSync(SessionMessage.Assistant)({
        id: SessionMessage.ID.create(),
        type: "assistant",
        agent: Agent.defaultID,
        model: { id: "summary-model", providerID: "test" },
        content: [],
        time: { created: 0 },
      })
      yield* storeMessages(idle.sessionID, [unfinished], idle.history.length)
      yield* idle.turnEnded
      yield* at(4)
      expect(requests).toHaveLength(0)
    }),
  )

  off.effect("does nothing with the flag off", () =>
    Effect.gen(function* () {
      const idle = yield* setup()
      yield* idle.turnEnded
      yield* at(4)
      expect(requests).toHaveLength(0)
      expect(yield* idle.compactionEvents).toEqual([])
    }),
  )
})

describe("IdleCompactionPlugin with the real SessionExecution", () => {
  it.effect("applies a ready summary while it holds the session idle", () =>
    Effect.gen(function* () {
      const real = yield* realExecution
      const idle = yield* setup({ execution: real.service })
      const active: boolean[] = []
      real.hooks.during = real.execution.isActive(idle.sessionID).pipe(Effect.map((value) => void active.push(value)))
      yield* idle.turnEnded
      yield* at(4)

      expect(active).toEqual([true])
      expect((yield* idle.messages)[0]).toMatchObject({ type: "compaction", status: "completed" })
      expect(yield* real.execution.isActive(idle.sessionID)).toBe(false)
      expect(real.seen).toEqual([])
    }),
  )

  it.effect("starts a turn woken during the apply afterwards, on the compacted history", () =>
    Effect.gen(function* () {
      const real = yield* realExecution
      const idle = yield* setup({ execution: real.service })
      // Before anything is written, so a turn that did not wait for the hold would see the old history.
      real.hooks.during = real.execution.wake(idle.sessionID).pipe(Effect.andThen(settle))
      yield* idle.turnEnded
      yield* at(4)
      yield* real.started

      expect(real.seen).toHaveLength(1)
      expect(real.seen[0][0]).toMatchObject({ type: "compaction", status: "completed" })
      expect(
        (yield* idle.events)
          .map((event) => event.type.replace(/\.\d+$/, ""))
          .filter((type) => type.startsWith("session.compaction.") || type === "session.execution.started"),
      ).toEqual(["session.compaction.started", "session.compaction.ended", "session.execution.started"])

      // The turn's end starts a new idle period, which has nothing left to summarize.
      yield* real.finish(idle.sessionID)
      yield* at(60)
      expect(requests).toHaveLength(1)
      expect(idle.warnings).toEqual([])
    }),
  )

  it.effect("applies nothing, quietly, when a turn is already running", () =>
    Effect.gen(function* () {
      const real = yield* realExecution
      const idle = yield* setup({ execution: real.service })
      // The narrowest race: the turn holds the session, and its started event has not reached the plugin yet.
      real.hooks.before = real.execution.wake(idle.sessionID)
      yield* idle.turnEnded
      const stored = yield* idle.messages
      yield* at(4)
      yield* real.started

      expect(real.refused).toEqual([expect.any(BusyError)])
      expect(yield* idle.compactionEvents).toEqual([])
      expect(real.seen).toEqual([stored])
      expect(yield* idle.messages).toEqual(stored)
      // The summary was dropped, not left for the runner to trip over.
      expect(yield* idle.applyHeld).toEqual({ status: "skipped" })
      expect(idle.warnings).toEqual([])

      yield* idle.setFlag(false)
      yield* real.finish(idle.sessionID)
    }),
  )
})

describe("SessionCompaction.summarizeIdle", () => {
  it.effect("interrupting it keeps a summary the runner started", () =>
    Effect.gen(function* () {
      const idle = yield* setup({ input: 156_000 })
      const held = yield* holdSummaries
      const context = loaded((yield* (yield* SessionStore.Service).get(idle.sessionID))!, idle.history)
      yield* idle.compaction.precompute(Effect.succeed(context))
      const waiting = yield* idle.compaction.summarizeIdle(context, 0.5).pipe(Effect.forkChild)
      yield* settle
      yield* Fiber.interrupt(waiting)
      expect(held.summary.interrupted).toBe(false)
      yield* held.release
      expect(yield* idle.compaction.compact({ reason: "idle", context })).toEqual({ status: "completed" })
      expect(requests).toHaveLength(1)
    }),
  )

  it.effect("drops its own failed summary, so it does not count against the runner's", () =>
    Effect.gen(function* () {
      const idle = yield* setup({ input: 156_000 })
      beforeResponse = Effect.die("summary failed")
      const session = (yield* (yield* SessionStore.Service).get(idle.sessionID))!
      expect(yield* idle.compaction.summarizeIdle(loaded(session, idle.history), 0.5)).toBeUndefined()
      expect(requests).toHaveLength(1)

      // Both of the runner's attempts are still there to use.
      let messages: readonly SessionMessage.Info[] = idle.history
      for (const turn of ["Third", "Fourth"]) {
        messages = [...messages, user(`${turn} question`), answer(`${turn} answer`, 156_000)]
        yield* idle.compaction.precompute(Effect.succeed(loaded(session, messages)))
        yield* settle
      }
      expect(requests).toHaveLength(3)
    }),
  )

  it.effect("leaves a failed summary the runner started", () =>
    Effect.gen(function* () {
      const idle = yield* setup({ input: 156_000 })
      beforeResponse = Effect.die("summary failed")
      const context = loaded((yield* (yield* SessionStore.Service).get(idle.sessionID))!, idle.history)
      yield* idle.compaction.precompute(Effect.succeed(context))
      yield* settle
      expect(yield* idle.compaction.summarizeIdle(context, 0.5)).toBeUndefined()
      // The same request is not repeated: the runner's failure is still on record.
      yield* idle.compaction.precompute(Effect.succeed(context))
      yield* settle
      expect(requests).toHaveLength(1)
    }),
  )
})
