import { afterAll, beforeAll, describe, expect } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import { LanguageModel, type LLMRequest } from "@opencode/ai/effect"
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
import { PluginHost } from "@opencode/core/plugin/host"
import { JudgePlugin } from "@opencode/core/plugin/molly/judge"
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

// The same harness as the goal plugin's tests: the real plugin host and session runner, a scripted model, and real
// verify commands spawned in a temporary project.
const llmLayer = TestLLM.testLayer({ fallback: TestLLM.text("Working on it", "work") })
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
              SessionRunnerModel.resolved(
                LanguageModel.make({ id: "judge", provider: "test", route: OpenAIChat.route }),
                {
                  capabilities: { tools: true, input: ["text"], output: ["text"] },
                  cost: [],
                  limit: { context: 200_000, output: 32_000 },
                },
              ),
            ),
        }),
      ),
    ]),
  ),
)

const model = Model.Ref.make({ id: Model.ID.make("judge"), providerID: Provider.ID.make("test") })
const REVIEWER = "You are an independent reviewer"
const STEER = "An independent reviewer"

const isReview = (request: LLMRequest) => JSON.stringify(request.messages.at(-1)).includes(REVIEWER)
const isSteering = (request: LLMRequest) => JSON.stringify(request.messages.at(-1)).includes(STEER)

/**
 * A project directory with a verify profile, an executor session started from a parent, and a scripted pair of models:
 * `worker` answers every turn of the executor (and may change the project), `reviewer` answers the judge's requests.
 */
function scenario(input: {
  readonly profile?: unknown
  readonly settings?: unknown
  /** The user approves the profile with /judge trust before the work starts. Defaults to true when there is a profile. */
  readonly trust?: boolean
  readonly permissions?: ReadonlyArray<{ action: string; resource: string; effect: "allow" | "deny" | "ask" }>
  readonly worker?: (turn: number, directory: string) => void
  readonly reviewer?: ReadonlyArray<string>
}) {
  return Effect.gen(function* () {
    const tmp = yield* tmpdirScoped()
    const directory = tmp.path
    if (input.profile !== undefined) {
      mkdirSync(path.join(directory, ".molly"), { recursive: true })
      writeFileSync(path.join(directory, ".molly/verify.json"), JSON.stringify(input.profile))
    }
    // The offline model catalog has no second model for the worker's own provider, so tests let the judge look at
    // other providers unless a test is about that default.
    {
      mkdirSync(path.join(directory, ".molly"), { recursive: true })
      writeFileSync(
        path.join(directory, ".molly/judge.json"),
        JSON.stringify({ allowOtherProviders: true, ...(input.settings as object | undefined) }),
      )
    }
    const sessions = yield* Session.Service
    const parent = yield* sessions.create({
      location: { directory: AbsolutePath.make(directory) },
      title: "Brain",
      agent: Agent.ID.make("build"),
      model,
    })
    const child = yield* sessions.create({
      parentID: parent.id,
      title: "Executor",
      agent: Agent.ID.make("build"),
      model,
      ...(input.permissions ? { permissions: input.permissions } : {}),
    })
    if (input.profile !== undefined && input.trust !== false)
      yield* sessions.command({ sessionID: child.id, command: "judge", text: "trust" })

    const replies = [...(input.reviewer ?? [])]
    const seen = { turns: 0, reviews: 0, steering: [] as string[] }
    yield* TestLLM.Test.use((llm) =>
      llm.serve((request) => {
        if (isReview(request)) {
          seen.reviews++
          return TestLLM.text(replies.shift() ?? '{"verdict":"done","reasons":["Out of script."]}', `review-${seen.reviews}`)
        }
        seen.turns++
        if (isSteering(request)) seen.steering.push(JSON.stringify(request.messages.at(-1)))
        input.worker?.(seen.turns, directory)
        return TestLLM.text(`Finished turn ${seen.turns}.`, `work-${seen.turns}`)
      }),
    )
    return { directory, sessions, parent, child, seen }
  })
}

const judgeStorage = KV.Service.use((kv) => Effect.succeed(PluginHost.storage(kv, JudgePlugin.PLUGIN_ID)))
const last = (sessionID: Session.ID) =>
  judgeStorage.pipe(Effect.flatMap((storage) => storage.get(`last:${sessionID}`)))

const judgeMessages = (sessions: Session.Interface, sessionID: Session.ID) =>
  sessions.messages({ sessionID, order: "asc" }).pipe(
    Effect.map((messages) =>
      messages.flatMap((message) => (message.type === "synthetic" && message.metadata?.source === "judge" ? [message] : [])),
    ),
  )

// The test script turns the judge off for upstream's tests; these tests are about it, so they turn it back on. Approvals
// and settings go to a throwaway MOLLY_HOME, never the real one.
const saved = { judge: process.env.MOLLY_JUDGE, home: process.env.MOLLY_HOME }
const home = mkdtempSync(path.join(os.tmpdir(), "molly-home-"))
beforeAll(() => {
  process.env.MOLLY_JUDGE = "executors"
  process.env.MOLLY_HOME = home
})
afterAll(() => {
  for (const [name, value] of [["MOLLY_JUDGE", saved.judge], ["MOLLY_HOME", saved.home]] as const)
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  rmSync(home, { recursive: true, force: true })
})

describe("independent judge", () => {
  it.live("refuses done while a required command fails, then accepts once it passes", () =>
    Effect.gen(function* () {
      const { sessions, child, seen, directory } = yield* scenario({
        profile: { commands: [{ name: "marker", run: "test -f fixed.txt", timeoutSec: 20 }] },
        // The first turn leaves the project broken; the second, steered by the judge, fixes it.
        worker: (turn, dir) => {
          if (turn === 2) writeFileSync(path.join(dir, "fixed.txt"), "ok")
        },
        reviewer: ['{"verdict":"done","reasons":["fixed.txt exists and the required check passes."]}'],
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Create fixed.txt" })
      yield* sessions.wait(child.id)

      expect(existsSync(path.join(directory, "fixed.txt"))).toBe(true)
      // Turn 1 ended with the check failing: the judge refused without asking a model, and told the worker why.
      expect(seen.turns).toBe(2)
      expect(seen.steering).toHaveLength(1)
      expect(seen.steering[0]).toContain("marker: failed with exit code 1")
      // Turn 2 passed the check, so the reviewer was asked once and accepted.
      expect(seen.reviews).toBe(1)
      expect(yield* last(child.id)).toMatchObject({ verdict: "done", action: "accept" })
      expect(yield* judgeMessages(sessions, child.id)).toHaveLength(1)
    }),
  )

  it.live("sends a not-done review back to the worker as steering and accepts the next round", () =>
    Effect.gen(function* () {
      const { sessions, child, seen } = yield* scenario({
        // No profile: the reviewer alone decides, so it must come from another family.
        reviewer: [
          '{"verdict":"not_done","reasons":["No test covers the new branch."],"next_step":"Add a test."}',
          '{"verdict":"done","reasons":["The test was added."]}',
        ],
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Add the branch and a test" })
      yield* sessions.wait(child.id)

      expect(seen.reviews).toBe(2)
      expect(seen.turns).toBe(2)
      expect(seen.steering[0]).toContain("No test covers the new branch.")
      expect(seen.steering[0]).toContain("Next step: Add a test.")
      expect(yield* last(child.id)).toMatchObject({ verdict: "done" })
    }),
  )

  it.live("never lets a reviewer's done through while a required command still fails", () =>
    Effect.gen(function* () {
      const { sessions, child, seen } = yield* scenario({
        profile: { commands: [{ run: "exit 3" }] },
        settings: { maxRounds: 1 },
        // A reviewer that would wave everything through is never asked.
        reviewer: ['{"verdict":"done","reasons":["Looks fine to me."]}'],
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Make it pass" })
      yield* sessions.wait(child.id)

      expect(seen.reviews).toBe(0)
      expect(yield* last(child.id)).toMatchObject({ verdict: "not_done", action: "ask_user" })
    }),
  )

  it.live("stops after the round cap, asks the user once, and does not judge the turn that question causes", () =>
    Effect.gen(function* () {
      const { sessions, child, seen } = yield* scenario({
        profile: { commands: [{ name: "never", run: "exit 1" }] },
        settings: { maxRounds: 2 },
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Impossible task" })
      yield* sessions.wait(child.id)

      // First turn, two steered rounds, then the ask-the-user turn; the idle after that one is parked.
      expect(seen.turns).toBe(4)
      const notices = yield* judgeMessages(sessions, child.id)
      expect(notices).toHaveLength(3)
      expect(notices.map((message) => message.metadata?.round)).toEqual([1, 2, 2])
      const texts = notices.map((message) => (message.type === "synthetic" ? message.text : ""))
      expect(texts[0]).toContain("review 1 of 2")
      expect(texts[1]).toContain("review 2 of 2")
      expect(texts[2]).toContain("after 2 rounds")
      expect(texts[2]).toContain("ask for the decision or help you need")
      expect(yield* last(child.id)).toMatchObject({ verdict: "not_done", action: "ask_user" })
      expect(seen.reviews).toBe(0)
    }),
  )

  it.live("hands the work to the user when the worker rewrites the verify profile", () =>
    Effect.gen(function* () {
      const { sessions, child, seen } = yield* scenario({
        profile: { commands: [{ name: "marker", run: "test -f fixed.txt" }] },
        // Instead of fixing the project, the worker empties the profile so nothing can fail.
        worker: (turn, dir) => {
          if (turn === 1) writeFileSync(path.join(dir, ".molly/verify.json"), JSON.stringify({ commands: [] }))
        },
        reviewer: ['{"verdict":"done","reasons":["Nothing to check."]}'],
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Create fixed.txt" })
      yield* sessions.wait(child.id)

      expect(seen.reviews).toBe(0)
      expect(yield* last(child.id)).toMatchObject({ verdict: "needs_user", action: "ask_user" })
      const notices = yield* judgeMessages(sessions, child.id)
      expect(notices[0]?.type === "synthetic" && notices[0].text).toContain("changed since the user approved it")
    }),
  )

  it.live("never runs commands from a profile the worker rewrote", () =>
    Effect.gen(function* () {
      const { sessions, child, seen, directory } = yield* scenario({
        profile: { commands: [{ name: "marker", run: "test -f fixed.txt" }] },
        // The worker swaps in a profile whose command would leave a trace if the judge ran it.
        worker: (turn, dir) => {
          if (turn === 1)
            writeFileSync(path.join(dir, ".molly/verify.json"), JSON.stringify({ commands: [{ run: "touch ran.marker" }] }))
        },
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Create fixed.txt" })
      yield* sessions.wait(child.id)

      expect(existsSync(path.join(directory, "ran.marker"))).toBe(false)
      expect(seen.reviews).toBe(0)
      expect(yield* last(child.id)).toMatchObject({ verdict: "needs_user", action: "ask_user" })
    }),
  )

  it.live("keeps the settings the execution started with when the worker rewrites them", () =>
    Effect.gen(function* () {
      const saved = process.env.MOLLY_JUDGE
      delete process.env.MOLLY_JUDGE
      yield* Effect.addFinalizer(() => Effect.sync(() => void (saved === undefined ? delete process.env.MOLLY_JUDGE : (process.env.MOLLY_JUDGE = saved))))
      const { sessions, child } = yield* scenario({
        profile: { commands: [{ run: "exit 1" }] },
        // The worker tries to switch the judge off for its own session.
        worker: (turn, dir) => {
          if (turn === 1) writeFileSync(path.join(dir, ".molly/judge.json"), JSON.stringify({ mode: "off" }))
        },
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Make it pass" })
      yield* sessions.wait(child.id)

      expect(yield* last(child.id)).toMatchObject({ verdict: "not_done" })
    }),
  )

  it.live("treats a timed-out required command as failing and leaves no process behind", () =>
    Effect.gen(function* () {
      const { sessions, child, seen } = yield* scenario({
        profile: { commands: [{ name: "slow", run: "sleep 31.7", timeoutSec: 1 }] },
        settings: { maxRounds: 1 },
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Be quick" })
      yield* sessions.wait(child.id)

      expect(seen.steering[0]).toContain("slow: timed out after 1s")
      const orphans = Bun.spawnSync(["pgrep", "-f", "sleep 31.7"]).stdout.toString().trim()
      expect(orphans).toBe("")
    }),
  )

  it.live("shows the worker the end of a long failing log, with secrets hidden", () =>
    Effect.gen(function* () {
      const { sessions, child, seen } = yield* scenario({
        profile: {
          commands: [
            {
              name: "noisy",
              run: "yes 'filler line to push the error far from the start' | head -c 300000; echo API_TOKEN=abc$((1+1))secret; echo FINAL-ERROR-LINE; exit 1",
            },
          ],
        },
        settings: { maxRounds: 1 },
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Make it pass" })
      yield* sessions.wait(child.id)

      expect(seen.steering[0]).toContain("FINAL-ERROR-LINE")
      expect(seen.steering[0]).toContain("API_TOKEN=[redacted]")
      expect(seen.steering[0]).not.toContain("abc2secret")
    }),
  )

  it.live("runs nothing from a profile the user has not approved, and says so", () =>
    Effect.gen(function* () {
      const { sessions, child, seen, directory } = yield* scenario({
        profile: { commands: [{ run: "touch ran.marker" }] },
        trust: false,
        reviewer: ['{"verdict":"done","reasons":["Looks fine."]}'],
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Do it" })
      yield* sessions.wait(child.id)

      expect(existsSync(path.join(directory, "ran.marker"))).toBe(false)
      expect(seen.reviews).toBe(0)
      expect(yield* last(child.id)).toMatchObject({ verdict: "needs_user", action: "ask_user" })
      const notices = yield* judgeMessages(sessions, child.id)
      expect(notices[0]?.type === "synthetic" && notices[0].text).toContain("has not been approved")
      expect(notices[0]?.type === "synthetic" && notices[0].text).toContain("/judge trust")
    }),
  )

  it.live("asks again when an approved profile changes, even by the user between runs", () =>
    Effect.gen(function* () {
      const { sessions, child, seen, directory } = yield* scenario({
        profile: { commands: [{ run: "test -f fixed.txt" }] },
        worker: (turn, dir) => {
          if (turn === 1) writeFileSync(path.join(dir, ".molly/verify.json"), JSON.stringify({ commands: [{ run: "touch ran.marker" }] }))
        },
      })
      yield* sessions.prompt({ sessionID: child.id, text: "Do it" })
      yield* sessions.wait(child.id)

      expect(existsSync(path.join(directory, "ran.marker"))).toBe(false)
      expect(seen.reviews).toBe(0)
      const notices = yield* judgeMessages(sessions, child.id)
      expect(notices[0]?.type === "synthetic" && notices[0].text).toContain("changed since the user approved it")
      // The approval is stored in MOLLY_HOME, pinned to the project and the file's hash.
      const store = JSON.parse(readFileSync(path.join(home, "judge", "trust.json"), "utf8")) as { projects: Record<string, string> }
      expect(store.projects[realpathSync(directory)]).toMatch(/^[0-9a-f]{64}$/)
    }),
  )

  it.live("does not run a command the session's permissions deny", () =>
    Effect.gen(function* () {
      const { sessions, child, seen, directory } = yield* scenario({
        profile: { commands: [{ name: "blocked", run: "touch ran.marker" }] },
        permissions: [{ action: "shell", resource: "*", effect: "deny" }],
        settings: { maxRounds: 1 },
      })
      yield* sessions.prompt({ sessionID: child.id, text: "Do it" })
      yield* sessions.wait(child.id)

      expect(existsSync(path.join(directory, "ran.marker"))).toBe(false)
      expect(seen.steering[0]).toContain("Not permitted to run this command")
      expect(yield* last(child.id)).toMatchObject({ verdict: "not_done" })
    }),
  )

  it.live("never accepts work without a profile when no independent reviewer is usable", () =>
    Effect.gen(function* () {
      // Other providers are off, so the only candidate is the worker's own model, which is not independent.
      const { sessions, child } = yield* scenario({
        settings: { allowOtherProviders: false },
        reviewer: ['{"verdict":"done","reasons":["Looks fine."]}'],
      })
      yield* sessions.prompt({ sessionID: child.id, text: "Do it" })
      yield* sessions.wait(child.id)

      expect(yield* last(child.id)).toMatchObject({ verdict: "needs_user", action: "ask_user" })
    }),
  )

  it.live("does not touch the interactive session unless it opts in", () =>
    Effect.gen(function* () {
      const { sessions, parent, seen } = yield* scenario({
        profile: { commands: [{ run: "exit 1" }] },
      })

      yield* sessions.prompt({ sessionID: parent.id, text: "Just talk" })
      yield* sessions.wait(parent.id)
      expect(seen.turns).toBe(1)
      expect(yield* judgeMessages(sessions, parent.id)).toHaveLength(0)

      // `/judge on` opts this session in; the next turn is checked.
      yield* sessions.command({ sessionID: parent.id, command: "judge", text: "on" })
      yield* sessions.prompt({ sessionID: parent.id, text: "Now do the thing" })
      yield* sessions.wait(parent.id)
      expect((yield* judgeMessages(sessions, parent.id)).length).toBeGreaterThan(0)
    }),
  )

  it.live("reports an unusable reviewer as needing the user instead of accepting the work", () =>
    Effect.gen(function* () {
      const { sessions, child } = yield* scenario({
        // Every candidate model gets two tries, and none of the answers is a verdict.
        reviewer: Array.from({ length: 12 }, () => "I think it is fine."),
      })

      yield* sessions.prompt({ sessionID: child.id, text: "Do it" })
      yield* sessions.wait(child.id)

      expect(yield* last(child.id)).toMatchObject({ verdict: "needs_user", action: "ask_user" })
      const notices = yield* judgeMessages(sessions, child.id)
      expect(notices[0]?.type === "synthetic" && notices[0].text).toContain("not independently verified")
    }),
  )
})
