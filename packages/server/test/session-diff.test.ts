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
import { makeGlobalNode } from "@opencode/util/effect/app-node"
import { Effect, Layer } from "effect"
import { tmpdir } from "../../core/test/fixture/tmpdir"
import { it } from "../../core/test/lib/effect"
import { ServerFetch } from "../src/fetch"

setDefaultTimeout(30_000)

it.live("serves turn diffs by user message with range validation", () =>
  Effect.gen(function* () {
    const tmp = yield* Effect.acquireDisposable(Effect.promise(() => tmpdir("opencode-session-diff-")))
    const ids = { user: SessionMessage.ID.create(), assistant: SessionMessage.ID.create() }
    // Deliver the prompt and one step the way the runner would, without a model.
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
              yield* bus.publish(SessionEvent.InboxDelivered, { sessionID, inboxID: ids.user })
              yield* bus.publish(SessionEvent.Step.Started, {
                sessionID,
                assistantMessageID: ids.assistant,
                agent: Agent.defaultID,
                model: { id: Model.ID.make("model"), providerID: Provider.ID.make("provider") },
                started: 0,
              })
              yield* bus.publish(SessionEvent.Step.Ended, {
                sessionID,
                assistantMessageID: ids.assistant,
                finish: "stop",
                cost: Money.USD.zero,
                tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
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
    const diff = (query = "") => request(`/api/session/${sessionID}/diff${query}`)

    expect(yield* diff()).toEqual({ status: 200, body: { data: [] } })
    expect((yield* request(`/api/session/${sessionID}/prompt`, { id: ids.user, text: "prompt" })).status).toBe(200)
    // Not a git repository, so steps record no snapshots and the turn has no diff.
    expect(yield* diff(`?from=${ids.user}&context=3`)).toEqual({ status: 200, body: { data: [] } })
    expect(yield* diff(`?from=${ids.assistant}`)).toMatchObject({
      status: 400,
      body: { _tag: "InvalidRequestError", field: "from" },
    })
    expect(yield* diff(`?from=${SessionMessage.ID.create()}`)).toMatchObject({
      status: 404,
      body: { _tag: "MessageNotFoundError" },
    })
    expect((yield* request(`/api/session/${Session.ID.create()}/diff`)).status).toBe(404)

    // The whole session is read with `scope`, which takes no range.
    expect(yield* diff("?scope=session")).toEqual({ status: 200, body: { data: [] } })
    expect(yield* diff("?scope=session&until=working")).toEqual({ status: 200, body: { data: [] } })
    expect((yield* diff("?until=sometime")).status).toBe(400)
    expect(yield* diff(`?scope=session&from=${ids.user}`)).toMatchObject({
      status: 400,
      body: { _tag: "InvalidRequestError", field: "from" },
    })

    // Restoring files takes the same range, answers 204, and refuses what the diff refuses.
    const restore = (body: unknown, id: string = sessionID) =>
      Effect.promise(async () => {
        const response = await handler(
          new Request(`http://opencode.local/api/session/${id}/restore`, {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
        )

        return { status: response.status, body: response.status === 204 ? undefined : ((await response.json()) as unknown) }
      })

    expect(yield* restore({ scope: "session", files: [] })).toEqual({ status: 204, body: undefined })
    // A file the range did not change is refused, so a path cannot be removed just because it is absent from a snapshot.
    expect(yield* restore({ scope: "session", files: ["a.txt"] })).toMatchObject({
      status: 400,
      body: { _tag: "InvalidRequestError", field: "files" },
    })
    expect(yield* restore({ scope: "session", from: ids.user, files: ["a.txt"] })).toMatchObject({
      status: 400,
      body: { _tag: "InvalidRequestError", field: "from" },
    })
    expect(yield* restore({ from: SessionMessage.ID.create(), files: ["a.txt"] })).toMatchObject({
      status: 404,
      body: { _tag: "MessageNotFoundError" },
    })
    expect((yield* restore({ files: ["a.txt"] }, Session.ID.create())).status).toBe(404)
    expect((yield* restore({ files: "a.txt" })).status).toBe(400)
  }),
)
