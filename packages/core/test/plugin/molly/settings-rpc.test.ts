import { afterAll, describe, expect } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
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
import { MollySettings } from "@opencode/schema/molly-settings"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Layer } from "effect"
import { tempGlobalLayer } from "../../fixture/global"
import { offlineModels } from "../../fixture/models"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { testEffect } from "../../lib/effect"

process.env.MOLLY_FLAG_DEFAULTS ??= "0"
// The plugin reads MOLLY_HOME from the environment on every call: point it at a temporary directory, never at ~/.molly.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-settings-rpc-")))
const previousHome = process.env.MOLLY_HOME
const previousJudge = process.env.MOLLY_JUDGE
process.env.MOLLY_HOME = path.join(tmp, "home")
delete process.env.MOLLY_JUDGE
afterAll(() => {
  if (previousHome === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previousHome
  if (previousJudge !== undefined) process.env.MOLLY_JUDGE = previousJudge
  rmSync(tmp, { recursive: true, force: true })
})

const e2e = testEffect(Layer.empty)
const nodes = LayerNode.group([Database.node, Bus.node, Job.node, Session.node, SessionExecution.node, LocationServiceMap.node, SessionStore.node, KV.node])

const harness = Effect.fnUntraced(function* (files: Record<string, string> = {}) {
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
  const rpc = Context.get(services, Rpc.Service).client(MollySettings.Definition)
  return { dir: dir.path, rpc }
})

const PROFILE = JSON.stringify({ commands: [{ name: "typecheck", run: "bun typecheck", timeoutSec: 60 }] })

describe("molly.settings over the real plugin host", () => {
  e2e.effect("safety shows the user's sandbox, the judge and the project's profile, and writes nothing", () =>
    Effect.gen(function* () {
      const h = yield* harness({ ".molly/verify.json": PROFILE })
      const state = yield* h.rpc.safety({})
      expect(state.sandbox.mode).toBe("ask")
      expect(state.sandbox.classes.map((item) => item.class)).toEqual(["brain", "roles", "executors"])
      expect(state.sandbox.file.endsWith("/sandbox/config.json")).toBe(true)
      expect(state.judge.maxRounds).toBeGreaterThan(0)
      expect(state.verify).toMatchObject({
        directory: h.dir,
        file: ".molly/verify.json",
        state: "unapproved",
        commands: [{ name: "typecheck", command: "bun typecheck", required: true, timeoutSec: 60 }],
      })
      expect(state.verify.hash).toHaveLength(64)
      expect(state.decisionsFile.endsWith("/sandbox/decisions.jsonl")).toBe(true)
      expect(state.home).toBe(path.join(tmp, "home"))
      expect((yield* h.rpc.updateJudge({ maxRounds: 2 })).home).toBe(path.join(tmp, "home"))
    }),
  )

  e2e.effect("updateSandbox writes the user's file and returns the new state; a bad patch is the declared invalid error", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const after = yield* h.rpc.updateSandbox({ patch: { class: { name: "executors", mode: "off" } } })
      expect(after.sandbox.mode).toBe("off")
      expect(after.sandbox.classes.map((item) => [item.class, item.mode])).toEqual([
        ["brain", "ask"],
        ["roles", "on"],
        ["executors", "off"],
      ])
      const file = JSON.parse(readFileSync(path.join(tmp, "home", "sandbox", "config.json"), "utf8")) as { mode: string }
      expect(file.mode).toBe("off")
      const failure = yield* Effect.flip(h.rpc.updateSandbox({ patch: { grayCases: true } }))
      expect(failure).toMatchObject({ type: "invalid", data: { reason: expect.stringContaining("classifier.model") } })
    }),
  )

  e2e.effect("updateSandbox gives and withdraws the consent to run without a backend, in the user's file only", () =>
    Effect.gen(function* () {
      const h = yield* harness()
      const file = path.join(tmp, "home", "sandbox", "config.json")
      const before = yield* h.rpc.safety({})
      expect(before.sandbox.supported).toBe(process.platform === "darwin")
      const given = yield* h.rpc.updateSandbox({ patch: { runWithoutBackend: true } })
      expect(given.sandbox.runWithoutBackend).toBe(true)
      expect(JSON.parse(readFileSync(file, "utf8"))).toMatchObject({ runWithoutBackend: true })
      const withdrawn = yield* h.rpc.updateSandbox({ patch: { runWithoutBackend: false } })
      expect(withdrawn.sandbox.runWithoutBackend).toBe(false)
      expect(JSON.parse(readFileSync(file, "utf8"))).not.toHaveProperty("runWithoutBackend")
    }),
  )

  e2e.effect("updateJudge clamps the rounds, and the project's judge file only changes what is shown", () =>
    Effect.gen(function* () {
      const h = yield* harness({ ".molly/judge.json": JSON.stringify({ mode: "off" }) })
      const after = yield* h.rpc.updateJudge({ mode: "always", maxRounds: 99 })
      expect(after.judge).toMatchObject({ mode: "off", userMode: "always", overriddenByProject: true, maxRounds: 10 })
    }),
  )

  e2e.effect("trustProfile approves the profile the page showed, and refuses a changed or missing one", () =>
    Effect.gen(function* () {
      const none = yield* harness()
      expect(yield* Effect.flip(none.rpc.trustProfile({ hash: "absent" }))).toMatchObject({ type: "missing" })

      const h = yield* harness({ ".molly/verify.json": PROFILE })
      const shown = yield* h.rpc.safety({})
      expect(yield* Effect.flip(h.rpc.trustProfile({ hash: "0".repeat(64) }))).toMatchObject({ type: "stale" })
      expect((yield* h.rpc.safety({})).verify.state).toBe("unapproved")

      const trusted = yield* h.rpc.trustProfile({ hash: shown.verify.hash! })
      expect(trusted.verify.state).toBe("trusted")
      writeFileSync(path.join(h.dir, ".molly", "verify.json"), PROFILE.replace("60", "61"))
      expect((yield* h.rpc.safety({})).verify.state).toBe("changed")
    }),
  )

  e2e.effect("decisions and bench read their files from the user's molly home", () =>
    Effect.gen(function* () {
      mkdirSync(path.join(tmp, "home", "sandbox"), { recursive: true })
      writeFileSync(
        path.join(tmp, "home", "sandbox", "decisions.jsonl"),
        [
          JSON.stringify({ time: "2026-12-02T12:00:00.000Z", kind: "permission", effect: "deny", rule: "r1", resources: ["rm -rf /"], agent: "build" }),
          "garbage",
          JSON.stringify({ time: "2026-12-02T12:05:00.000Z", kind: "escape", effect: "granted", resources: ["make install"], agent: "molly" }),
        ].join("\n") + "\n",
      )
      const task = (id: string, pass: boolean) => ({ id, pass, durationMs: 1000, tokens: { input: 1, output: 1, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, cost: 0, toolCalls: 1 })
      for (const [id, pass] of [["20261202-120000", true], ["20261202-130000", false]] as const) {
        mkdirSync(path.join(tmp, "home", "bench", "runs", id), { recursive: true })
        writeFileSync(
          path.join(tmp, "home", "bench", "runs", id, "summary.json"),
          JSON.stringify({ version: 1, config: { label: id, model: "p/m" }, startedAt: `2026-12-02T${id.slice(9, 11)}:00:00.000Z`, tasks: [task("t", pass)] }),
        )
      }

      const h = yield* harness()
      expect((yield* h.rpc.decisions({ filter: "all" })).items.map((item) => [item.verdict, item.command])).toEqual([
        ["escape-allowed", "make install"],
        ["denied", "rm -rf /"],
      ])
      expect((yield* h.rpc.decisions({ filter: "escapes", limit: 5 })).items).toHaveLength(1)

      const runs = yield* h.rpc.benchRuns({})
      expect(runs.dir.endsWith("/bench/runs")).toBe(true)
      expect(runs.runs.map((item) => item.id)).toEqual(["20261202-130000", "20261202-120000"])
      const compared = yield* h.rpc.benchCompare({ a: "20261202-120000", b: "20261202-130000" })
      expect(compared.rows).toMatchObject([{ task: "t", verdict: "a-better" }])
      expect(yield* Effect.flip(h.rpc.benchCompare({ a: "20261202-120000", b: "../.." }))).toMatchObject({ type: "unknown", data: { run: "../.." } })
    }),
  )
})
