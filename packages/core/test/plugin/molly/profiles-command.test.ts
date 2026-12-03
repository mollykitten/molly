import { afterAll, beforeAll, describe, expect } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import { LanguageModel } from "@opencode/ai/effect"
import { OpenAIChat } from "@opencode/ai/protocols/openai-chat"
import { TestLLM } from "@opencode/ai/testing"
import { Agent } from "@opencode/core/agent"
import { AppNodeBuilder } from "@opencode/core/effect/app-node-builder"
import { LayerNodePlatform } from "@opencode/core/effect/app-node-platform"
import { Watcher } from "@opencode/core/filesystem/watcher"
import { Job } from "@opencode/core/job"
import { KV } from "@opencode/core/kv"
import { LocationServiceMap } from "@opencode/core/location-service-map"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { tempGlobalLayer } from "../../fixture/global"
import { offlineModels } from "../../fixture/models"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"

// The real plugin host with the built-in plugins, commands run the way a user types them.
const llmLayer = TestLLM.testLayer({ fallback: TestLLM.text("ok", "ok") })
const it = testEffect(
  Layer.merge(
    llmLayer,
    AppNodeBuilder.build(LayerNode.group([Session.node, LocationServiceMap.node, Job.node, KV.node]), [
      Global.node.replace(tempGlobalLayer),
      offlineModels,
      Watcher.node.replace(Watcher.configured({ enabled: false })),
      LayerNodePlatform.aiClient.replace(llmLayer),
      SessionRunnerModel.node.replace(
        Layer.succeed(SessionRunnerModel.Service, {
          select: (session) => Effect.fail(new SessionRunnerModel.ModelNotSelectedError({ sessionID: session.id })),
          resolve: () =>
            Effect.succeed(
              SessionRunnerModel.resolved(LanguageModel.make({ id: "profiles", provider: "test", route: OpenAIChat.route }), {
                capabilities: { tools: true, input: ["text"], output: ["text"] },
                cost: [],
                limit: { context: 200_000, output: 32_000 },
              }),
            ),
        }),
      ),
    ]),
  ),
)

const model = Model.Ref.make({ id: Model.ID.make("profiles"), providerID: Provider.ID.make("test") })

// Approvals go to a throwaway MOLLY_HOME, never the real one.
const saved = process.env.MOLLY_HOME
const molly = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-profiles-")))
beforeAll(() => {
  process.env.MOLLY_HOME = molly
})
afterAll(() => {
  if (saved === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = saved
  rmSync(molly, { recursive: true, force: true })
})

const scenario = Effect.gen(function* () {
  const tmp = yield* tmpdirScoped()
  const base = realpathSync(tmp.path)
  const project = path.join(base, "project")
  mkdirSync(project)
  const sessions = yield* Session.Service
  const session = yield* sessions.create({
    location: { directory: AbsolutePath.make(project) },
    title: "Profiles",
    agent: Agent.ID.make("build"),
    model,
  })
  const run = (command: string, text: string) => sessions.command({ sessionID: session.id, command, text })
  // A command that fails ends in a message for the user; this is that message.
  const failure = (command: string, text: string) =>
    run(command, text).pipe(
      Effect.flip,
      Effect.map((error) => (error instanceof Error ? error.message : JSON.stringify(error))),
    )
  return { project, session, sessions, run, failure }
})

describe("/profiles", () => {
  it.live("/profiles status and its trust code go to the user as the command's answer; none of it is written into the conversation the model reads", () =>
    Effect.gen(function* () {
      const { project, session, sessions, failure } = yield* scenario
      mkdirSync(path.join(project, ".molly"), { recursive: true })
      writeFileSync(path.join(project, ".molly/profiles.json"), JSON.stringify({ profiles: { "glm-5": { options: { temperature: 0.2 }, prompt: "x" } } }))
      const status = yield* failure("profiles", "status")
      const code = /\/profiles trust ([0-9a-f]{16})\b/.exec(status)?.[1] ?? ""
      expect(code).toHaveLength(16)
      // Control: a message that does enter the conversation is found by the same look, so the check can fail.
      yield* sessions.prompt({ sessionID: session.id, text: `control ${code}` })
      yield* sessions.wait(session.id)
      const messages = yield* sessions.messages({ sessionID: session.id })
      const everything = JSON.stringify(messages)
      expect(everything).toContain(`control ${code}`)
      expect(everything.split(code)).toHaveLength(2)
      expect(everything).not.toContain("/profiles trust")
      expect(everything).not.toContain("not approved yet")
    }),
  )

  it.live("a short or wrong code is refused through the real command path, and the right one approves", () =>
    Effect.gen(function* () {
      const { project, failure, run } = yield* scenario
      mkdirSync(path.join(project, ".molly"), { recursive: true })
      writeFileSync(path.join(project, ".molly/profiles.json"), JSON.stringify({ profiles: { "glm-5": { options: { temperature: 0.2 } } } }))
      const code = /\/profiles trust ([0-9a-f]{16})\b/.exec(yield* failure("profiles", "status"))?.[1] ?? ""
      expect(yield* failure("profiles", `trust ${code.slice(0, 8)}`)).toContain("does not match")
      expect(yield* failure("profiles", "trust")).toContain("Run /profiles status first")
      // A success ends the command without a message for the user.
      yield* run("profiles", `trust ${code}`).pipe(Effect.flip, Effect.map((error) => expect(error instanceof Error ? error.message : "").toContain("Approved")))
    }),
  )
})
