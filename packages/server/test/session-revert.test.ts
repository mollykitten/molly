import { expect, setDefaultTimeout } from "bun:test"
import { Agent } from "@opencode/core/agent"
import { Bus } from "@opencode/core/bus"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { SessionEvent } from "@opencode/core/session/event"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionMessage } from "@opencode/core/session/message"
import { Money } from "@opencode/schema/money"
import { Snapshot } from "@opencode/schema/snapshot"
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Effect, Layer } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

setDefaultTimeout(30_000)

it.live("previews a revert and refuses to stage it while a sub-session of the same folder is working", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-session-revert-")))
    const ids = { user: SessionMessage.ID.create(), assistant: SessionMessage.ID.create(), child: SessionMessage.ID.create() }
    const tree = Snapshot.ID.make("tree")
    const model = { id: Model.ID.make("model"), providerID: Provider.ID.make("provider") }
    const family: { child?: string } = {}
    // Deliver the parent's prompt and one step that changed a.txt the way the runner would, and leave the child's step
    // open, as a background sub-session that is still writing does.
    const execution = Layer.effect(
      SessionExecution.Service,
      Effect.gen(function* () {
        const bus = yield* Bus.Service
        return SessionExecution.Service.of({
          active: Effect.succeed(new Set()),
          isActive: () => Effect.succeed(false),
          hasBackground: () => Effect.succeed(false),
          resume: () => Effect.void,
          wake: (sessionID) =>
            Effect.gen(function* () {
              if (sessionID === family.child) {
                yield* bus.publish(SessionEvent.Step.Started, {
                  sessionID,
                  assistantMessageID: ids.child,
                  agent: Agent.defaultID,
                  model,
                  snapshot: tree,
                  started: Date.now(),
                })
                return
              }
              yield* bus.publish(SessionEvent.InboxDelivered, { sessionID, inboxID: ids.user })
              yield* bus.publish(SessionEvent.Step.Started, {
                sessionID,
                assistantMessageID: ids.assistant,
                agent: Agent.defaultID,
                model,
                snapshot: tree,
                started: 0,
              })
              yield* bus.publish(SessionEvent.Step.Ended, {
                sessionID,
                assistantMessageID: ids.assistant,
                finish: "stop",
                cost: Money.USD.zero,
                tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
                snapshot: tree,
                files: ["a.txt"] as never,
              })
            }),
          interrupt: () => Effect.succeed(false),
          awaitIdle: () => Effect.void,
        })
      }),
    )
    const handler = yield* ServerFetch.make(
      {
        app: { version: "test-version" },
        config: { directory: tmp.path, project: false },
        database: { path: ":memory:" },
        fs: { filewatcher: false },
        models: { fetch: false },
      },
      {
        overrides: [
          SessionExecution.node.replace(
            makeGlobalNode({ service: SessionExecution.Service, layer: execution, deps: [Bus.node] }),
          ),
        ],
      },
    )
    const request = (path: string, body?: unknown) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(`http://opencode.local${path}`, {
            method: body === undefined ? "GET" : "POST",
            headers: body === undefined ? undefined : { "content-type": "application/json" },
            body: body === undefined ? undefined : JSON.stringify(body),
          }),
        )
        return { status: response.status, body: (await response.json()) as Record<string, unknown> }
      })
    const created = yield* request("/api/session", { location: { directory: tmp.path } })
    const sessionID = Session.ID.make((created.body.data as { id: string }).id)
    const preview = (messageID: string, id: string = sessionID) =>
      request(`/api/session/${id}/revert/preview?messageID=${messageID}`)

    expect((yield* request(`/api/session/${sessionID}/prompt`, { id: ids.user, text: "Change a.txt" })).status).toBe(200)
    expect(yield* preview(ids.user)).toEqual({
      status: 200,
      body: { data: { files: ["a.txt"], kept: [], edited: [] } },
    })
    expect(yield* preview(SessionMessage.ID.create())).toMatchObject({
      status: 404,
      body: { _tag: "MessageNotFoundError" },
    })
    expect((yield* preview(ids.user, Session.ID.create())).status).toBe(404)

    // A child in the same folder starts a step and has not ended it: the rewind waits for it.
    const child = yield* request("/api/session", { parentID: sessionID })
    family.child = (child.body.data as { id: string }).id
    expect((yield* request(`/api/session/${family.child}/prompt`, { text: "Work in the background" })).status).toBe(200)
    expect(yield* preview(ids.user)).toEqual({
      status: 200,
      body: { data: { files: [], kept: [], edited: [], blocked: { sessionID: family.child } } },
    })
    expect(yield* request(`/api/session/${sessionID}/revert/stage`, { messageID: ids.user })).toMatchObject({
      body: { _tag: "SessionBusyError", sessionID: family.child },
    })
  }),
)
