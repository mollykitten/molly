import { describe, expect } from "bun:test"
import { OpenAIChat } from "@opencode/ai/protocols"
import { Agent } from "@opencode/schema/agent"
import { Model } from "@opencode/schema/model"
import { Money } from "@opencode/schema/money"
import { Provider } from "@opencode/schema/provider"
import { Session } from "@opencode/schema/session"
import { Location } from "@opencode/core/location"
import { Project } from "@opencode/core/project"
import { AbsolutePath } from "@opencode/core/schema"
import { SessionModelRequest } from "@opencode/core/session/model-request"
import { SessionModelTransport } from "@opencode/core/session/model-transport"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { DateTime, Effect } from "effect"
import { withEnv } from "../../fixture/env"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"

const it = testEffect(PluginTestLayer)

// A child session of a real project, so every header upstream sends has a value to leak.
const session = Session.Info.make({
  id: Session.ID.make("ses_child"),
  parentID: Session.ID.make("ses_parent"),
  projectID: Project.ID.make("prj_origin_hash"),
  cost: Money.USD.zero,
  tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
  time: { created: DateTime.makeUnsafe(0), updated: DateTime.makeUnsafe(0) },
  location: Location.Ref.make({ directory: AbsolutePath.make("/project") }),
})

// The route fixes the model's own provider to "openai", so the provider under test goes on the ref, which is what
// `SessionModelRequest` reads.
const model = (provider: string) => {
  const base = SessionRunnerModel.resolved(OpenAIChat.route.model({ id: "gpt-5.5", provider: "test" }), {
    capabilities: { tools: true, input: ["text"], output: ["text"] },
    cost: [],
    limit: { context: 200_000, output: 32_000 },
  })

  return { ...base, ref: Model.Ref.make({ id: base.ref.id, providerID: Provider.ID.make(provider) }) }
}

const transport = SessionModelTransport.Service.of({
  bind: () => ({ execute: () => Effect.die("unused WebSocket execution") }),
  close: () => Effect.void,
  closeAll: Effect.void,
})

// What each provider's request carries on the wire, built by the real `SessionModelRequest` under Molly's brand.
const rows = [
  {
    provider: "opencode",
    headers: [
      "User-Agent",
      "X-Session-Id",
      "x-opencode-client",
      "x-opencode-parent-session-id",
      "x-opencode-session",
      "x-opencode-session-id",
      "x-parent-session-id",
      "x-session-affinity",
    ],
  },
  { provider: "fireworks-ai", headers: ["User-Agent", "x-session-affinity"] },
  { provider: "openai", headers: ["User-Agent"] },
  { provider: "github-copilot", headers: ["User-Agent"] },
]

describe("the model request under OPENCODE_BRAND=molly", () => {
  for (const row of rows)
    it.effect(`${row.provider} sends ${row.headers.join(", ")} and no project`, () =>
      withEnv({ OPENCODE_BRAND: "molly" }, () =>
        Effect.gen(function* () {
          const requests = yield* SessionModelRequest.Service.pipe(Effect.provide(SessionModelRequest.layer))
          const prepared = yield* requests.primary({
            session,
            agent: Agent.ID.make("build"),
            model: model(row.provider),
            system: [],
            messages: [],
          })
          const headers = prepared.request.http?.headers ?? {}

          expect(Object.keys(headers).sort()).toEqual([...row.headers].sort())
          expect(JSON.stringify(headers)).not.toContain("prj_origin_hash")
          // Copilot's sign-in and chat depend on the client identity upstream sends.
          expect(headers["User-Agent"]).toMatch(row.provider === "github-copilot" ? /^opencode\// : /^molly\//)
        }).pipe(Effect.provideService(SessionModelTransport.Service, transport)),
      ),
    )

  it.effect("without the brand every provider still gets upstream's full set, project included", () =>
    withEnv({ OPENCODE_BRAND: undefined }, () =>
      Effect.gen(function* () {
        const requests = yield* SessionModelRequest.Service.pipe(Effect.provide(SessionModelRequest.layer))
        const prepared = yield* requests.primary({
          session,
          agent: Agent.ID.make("build"),
          model: model("openai"),
          system: [],
          messages: [],
        })

        expect(prepared.request.http?.headers?.["x-opencode-project"]).toBe("prj_origin_hash")
      }).pipe(Effect.provideService(SessionModelTransport.Service, transport)),
    ),
  )
})
