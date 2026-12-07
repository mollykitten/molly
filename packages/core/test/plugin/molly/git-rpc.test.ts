import { afterAll, describe, expect } from "bun:test"
import { execFileSync } from "node:child_process"
import { chmodSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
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
import { Tool } from "@opencode/core/tool"
import { AbsolutePath } from "@opencode/core/schema"
import { Agent } from "@opencode/core/agent"
import { Model } from "@opencode/core/model"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { SessionExecution } from "@opencode/core/session/execution"
import { SessionRunnerModel } from "@opencode/core/session/runner/model"
import { SessionStore } from "@opencode/core/session/store"
import { MollyGit } from "@opencode/schema/molly-git"
import { MollyReview } from "@opencode/schema/molly-review"
import { Plan } from "@opencode/schema/molly-plan"
import { LayerNode } from "@opencode/util/effect/layer-node"
import { Global } from "@opencode/util/global"
import { Context, Effect, Layer } from "effect"
import { tempGlobalLayer } from "../../fixture/global"
import { offlineModels } from "../../fixture/models"
import { tmpdirScoped } from "../../fixture/tmpdir"
import { executeTool, toolIdentity } from "../../lib/tool"
import { testEffect } from "../../lib/effect"

process.env.MOLLY_FLAG_DEFAULTS ??= "0"
// The plugin reads MOLLY_HOME and the home folder (`os.homedir()`) on every call. `bun run test` starts the run with an
// isolated HOME (`OPENCODE_TEST_HOME`), and the home is used only when it is that one: the real ~/.molly and the real
// Application Support of Claude are never read or written.
const tmp = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-git-rpc-")))
const home = os.homedir()
if (!process.env.OPENCODE_TEST_HOME || home !== process.env.OPENCODE_TEST_HOME)
  throw new Error(`os.homedir() is ${home}, not the isolated test home; run this through \`bun run test\``)
const mollyHome = path.join(tmp, "molly-home")
const previousHome = process.env.MOLLY_HOME
process.env.MOLLY_HOME = mollyHome
afterAll(() => {
  if (previousHome === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = previousHome
  rmSync(path.join(home, "dev"), { recursive: true, force: true })
  rmSync(path.join(home, "Library"), { recursive: true, force: true })
  rmSync(tmp, { recursive: true, force: true })
})

const e2e = testEffect(Layer.empty)
const nodes = LayerNode.group([Database.node, Bus.node, Job.node, Session.node, SessionExecution.node, LocationServiceMap.node, SessionStore.node, KV.node])

// What the scripted model says to the review. Nothing here is paid for: the model is a test double.
let llmReply = "fallback"

const harness = Effect.fnUntraced(function* (files: Record<string, string> = {}) {
  // Each test starts from an empty molly home and an empty user home.
  rmSync(mollyHome, { recursive: true, force: true })
  rmSync(path.join(home, "dev"), { recursive: true, force: true })
  rmSync(path.join(home, "Library"), { recursive: true, force: true })
  const dir = yield* tmpdirScoped()
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir.path, name)), { recursive: true })
    writeFileSync(path.join(dir.path, name), text)
  }
  // Folders an environment can use, inside the temporary user home.
  for (const name of ["api", "plain"]) mkdirSync(path.join(home, "dev", name), { recursive: true })
  mkdirSync(path.join(home, "dev", "api", ".git"))
  const location = Location.Ref.make({ directory: AbsolutePath.make(dir.path) })
  const scope = yield* Effect.scope
  const global = yield* Layer.buildWithScope(tempGlobalLayer, scope)
  const llmContext = yield* Layer.buildWithScope(TestLLM.testLayer({ fallback: TestLLM.text(llmReply, "fallback") }), scope)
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
  const rpc = Context.get(services, Rpc.Service).client(MollyGit.Definition)
  const sessions = Context.get(context, Session.Service)
  const model = Model.Ref.make({ id: Model.ID.make("x"), providerID: Provider.ID.make("test") })
  /** A real session in the harness's database: what `bind` must refuse to give folders to. */
  const session = () =>
    sessions.create({ location: { directory: AbsolutePath.make(dir.path) }, title: "Existing", agent: Agent.ID.make("build"), model })
  return { dir: dir.path, rpc, sessions, session, tools: Context.get(services, Tool.Service) }
})




// A fake `gh` in a PATH of its own: nothing here reaches a host. The fakes and fixtures are the app e2e's.
const fixtures = path.resolve(import.meta.dir, "../../../../schema/test/fixtures/git")
const bin = path.join(tmp, "bin")
const state = path.join(tmp, "state")
mkdirSync(bin, { recursive: true })
for (const name of ["gh", "glab"]) {
  copyFileSync(path.join(fixtures, "bin", name), path.join(bin, name))
  chmodSync(path.join(bin, name), 0o755)
}
const savedPath = process.env.PATH
const savedFake = process.env.FAKE_GH_DIR
afterAll(() => {
  process.env.PATH = savedPath
  if (savedFake === undefined) delete process.env.FAKE_GH_DIR
  else process.env.FAKE_GH_DIR = savedFake
})

const fixture = (name: string) => readFileSync(path.join(fixtures, name), "utf8")
const put = (name: string, text: string) => writeFileSync(path.join(state, name), text)
const view = (patch: Record<string, unknown>) => put("view.json", JSON.stringify({ ...JSON.parse(fixture("gh-view.json")), ...patch }))
const calls = () =>
  readFileSync(path.join(state, "calls.log"), "utf8")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.split("\t").filter(Boolean))
const reset = () => {
  rmSync(state, { recursive: true, force: true })
  mkdirSync(state, { recursive: true })
  process.env.FAKE_GH_DIR = state
  process.env.PATH = `${bin}${path.delimiter}${savedPath}`
  put("view.json", fixture("gh-view.json"))
  put("checks.json", fixture("gh-checks.pending.json"))
  cpSync(path.join(fixtures, "gitlab"), path.join(state, "gitlab"), { recursive: true })
  rmSync(path.join(mollyHome, "git", "hosts.json"), { force: true })
  writeFileSync(path.join(state, "calls.log"), "")
}

/** The session's folder becomes a git repository whose `origin` is `url`. */
const withOrigin = (dir: string, url: string) => {
  execFileSync("git", ["init", "-q", dir])
  // Again on the same folder: the address is replaced.
  try {
    execFileSync("git", ["-C", dir, "remote", "add", "origin", url], { stdio: "pipe" })
  } catch {
    execFileSync("git", ["-C", dir, "remote", "set-url", "origin", url])
  }
}

const gitFile = () => path.join(mollyHome, "git", "prs.json")
const LINK = "https://github.com/mollykitten/molly/pull/57"
const MR = "https://git.corp.example/group/sub/repo/-/merge_requests/212"
const hostsFile = () => path.join(mollyHome, "git", "hosts.json")

describe("molly.git over the real plugin host", () => {
  e2e.live("bind ties a session to a pull request it has seen, and list reads the file without running anything", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      expect(yield* h.rpc.list({})).toEqual({ bindings: [] })

      const bound = yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      expect(bound).toMatchObject({ sessionID: session.id, autoFix: false, ref: { repo: "mollykitten/molly", number: 57 }, snapshot: { state: "draft", ci: { state: "pending" } } })
      const before = calls().length
      expect((yield* h.rpc.list({})).bindings).toHaveLength(1)
      expect(calls().length).toBe(before)
      expect(JSON.parse(readFileSync(gitFile(), "utf8"))).toMatchObject({ version: 1, bindings: { [session.id]: { autoFix: false } } })

      yield* h.rpc.unbind({ sessionID: session.id })
      expect((yield* h.rpc.list({})).bindings).toEqual([])
    }),
  )

  e2e.live("bind is refused as invalid for a number with no remote, for a stranger's link text, and when gh is not signed in", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: "57" }))).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("remote") } })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: "https://example.com/x" }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: "../../etc/passwd", target: LINK }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: "ses_nobody", target: LINK }))).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("does not exist") } })
      put("auth.fail", "")
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: LINK }))).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("gh auth login") } })
      expect((yield* h.rpc.list({})).bindings).toEqual([])
    }),
  )

  e2e.live("refresh says a failing CI is news once, Auto-fix only when the person turned it on", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      expect(yield* h.rpc.refresh({ sessionID: session.id })).toMatchObject({ events: [] })

      put("checks.json", fixture("gh-checks.failing.json"))
      put("checks.exit", "1")
      const failing = yield* h.rpc.refresh({ sessionID: session.id })
      expect(failing.events).toEqual([{ kind: "ci-failed" }])
      expect(failing.binding.snapshot?.ci).toMatchObject({ state: "failing", failed: 2 })
      // A second window asking at once gets nothing to announce.
      expect((yield* h.rpc.refresh({ sessionID: session.id })).events).toEqual([])

      const on = yield* h.rpc.setAutoFix({ sessionID: session.id, enabled: true })
      expect(on.autoFix).toBe(true)
      view({ headRefOid: "ffffffffffffffffffffffffffffffffffffffff" })
      expect((yield* h.rpc.refresh({ sessionID: session.id })).events).toEqual([{ kind: "ci-failed", autoFix: true }])
    }),
  )

  e2e.live("a look that fails keeps the last snapshot, says why, and the next good look clears it", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      put("auth.fail", "")
      const failed = yield* h.rpc.refresh({ sessionID: session.id })
      expect(failed.binding).toMatchObject({ error: expect.stringContaining("gh auth login"), snapshot: { state: "draft" } })
      rmSync(path.join(state, "auth.fail"))
      const ok = yield* h.rpc.refresh({ sessionID: session.id })
      expect(ok.binding.error).toBeUndefined()
      expect(yield* Effect.flip(h.rpc.refresh({ sessionID: "ses_unbound" }))).toMatchObject({ type: "invalid" })
    }),
  )

  e2e.live("merge only an open, mergeable pull request whose checks passed, pinned to the commit seen; never auto-merge", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      const HEAD = "9f2c1a7e5b0d4c33a1f8e6d2b7a90c4e1d5f6a38"
      const merge = (method: "squash" | "merge" | "rebase" = "squash", seen: { url?: string; headSha?: string } = {}) =>
        h.rpc.merge({ sessionID: session.id, method, url: seen.url ?? LINK, headSha: seen.headSha ?? HEAD })
      const refused = (message: string) =>
        Effect.flip(merge()).pipe(
          Effect.tap((error) => Effect.sync(() => expect(error).toMatchObject({ type: "invalid", data: { message: expect.stringContaining(message) } }))),
        )
      yield* refused("draft")
      view({ isDraft: false, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" })
      yield* refused("conflicts")
      view({ isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED" })
      yield* refused("not ready")
      view({ isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" })
      put("checks.json", fixture("gh-checks.failing.json"))
      yield* refused("checks")
      expect(calls().some((line) => line.includes("merge"))).toBe(false)

      put("checks.json", fixture("gh-checks.passing.json"))
      const merged = yield* merge()
      expect(merged.sessionID).toBe(session.id)
      const call = calls().find((line) => line[1] === "merge")!
      expect(call).toEqual(["pr", "merge", "57", "--repo", "github.com/mollykitten/molly", "--squash", "--match-head-commit", HEAD])
      expect(call.some((arg) => arg.includes("auto") || arg.includes("admin"))).toBe(false)

      put("merge.exit", "1")
      expect(yield* Effect.flip(merge("merge"))).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("could not merge") } })
    }),
  )

  e2e.live("Auto-fix is refused for a finished pull request, and a binding goes with its session", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      view({ state: "MERGED", isDraft: false })
      yield* h.rpc.refresh({ sessionID: session.id })
      expect(yield* Effect.flip(h.rpc.setAutoFix({ sessionID: session.id, enabled: true }))).toMatchObject({ type: "invalid" })
      expect((yield* h.rpc.setAutoFix({ sessionID: session.id, enabled: false })).autoFix).toBe(false)
    }),
  )

  e2e.live("a merge is only for what the person confirmed: the same pull request at the same commit", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      view({ isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" })
      put("checks.json", fixture("gh-checks.passing.json"))
      const HEAD = "9f2c1a7e5b0d4c33a1f8e6d2b7a90c4e1d5f6a38"
      // Another pull request, or a commit pushed since the dialog opened: refused, and nothing is merged.
      expect(yield* Effect.flip(h.rpc.merge({ sessionID: session.id, method: "squash", url: "https://github.com/mollykitten/molly/pull/9", headSha: HEAD }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("not the one you confirmed") },
      })
      expect(yield* Effect.flip(h.rpc.merge({ sessionID: session.id, method: "squash", url: LINK, headSha: "1".repeat(40) }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("new commit") },
      })
      expect(calls().some((line) => line[1] === "merge")).toBe(false)
    }),
  )

  e2e.live("only github.com, gitlab.com and the folder's own remote can be linked; a number-like id is no session", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: "https://ghe.evil.example/o/r/pull/1" }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("github.com, gitlab.com") },
      })
      // Nothing was asked of that host.
      expect(calls()).toEqual([])
      for (const id of ["constructor", "__proto__", "toString"]) {
        expect(yield* Effect.flip(h.rpc.setAutoFix({ sessionID: id, enabled: true }))).toMatchObject({ type: "invalid" })
        expect(yield* Effect.flip(h.rpc.merge({ sessionID: id, method: "squash", url: LINK, headSha: "a".repeat(40) }))).toMatchObject({ type: "invalid" })
      }
      expect(existsSync(gitFile())).toBe(false)
    }),
  )

  e2e.live("a tie the window makes for a pull request the agent opened needs the session's branch and never replaces a tie", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      withOrigin(h.dir, "https://github.com/mollykitten/molly.git")
      // The fixture's pull request is from `dd-git`.
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: LINK, branch: "main" }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("another branch") },
      })
      expect((yield* h.rpc.list({})).bindings).toEqual([])
      // From a fork whose branch has the same name: not this repository's branch.
      view({ isCrossRepository: true })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: LINK, branch: "dd-git" }))).toMatchObject({ type: "invalid" })
      view({ isCrossRepository: false })
      yield* h.rpc.bind({ sessionID: session.id, target: LINK, branch: "dd-git" })
      expect((yield* h.rpc.list({})).bindings).toHaveLength(1)
      // The person's own tie is theirs: an automatic one does not replace it, and the Auto-fix choice stays.
      yield* h.rpc.setAutoFix({ sessionID: session.id, enabled: true })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: "https://github.com/mollykitten/molly/pull/58", branch: "dd-git" }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("already") },
      })
      expect((yield* h.rpc.list({})).bindings[0]).toMatchObject({ ref: { number: 57 }, autoFix: true })
    }),
  )

  e2e.live("a pull request the person unlinked is not tied again by the agent's own command, and linking it by hand forgets that", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      withOrigin(h.dir, "https://github.com/mollykitten/molly.git")
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      yield* h.rpc.unbind({ sessionID: session.id })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: LINK, branch: "dd-git" }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("unlinked") },
      })
      // It holds across restarts of the window: it is in the file.
      expect(JSON.parse(readFileSync(gitFile(), "utf8")).dismissed[session.id]).toEqual([LINK])
      expect((yield* h.rpc.list({})).bindings).toEqual([])
      // Linking it by hand is the person changing their mind.
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      yield* h.rpc.unbind({ sessionID: session.id })
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      expect(JSON.parse(readFileSync(gitFile(), "utf8")).dismissed[session.id]).toEqual([])
    }),
  )

  e2e.live("a host other than github.com and gitlab.com is linked only by the person, only where the tool is signed in; an automatic tie is only for this folder's repository", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      const own = "https://ghe.corp.example/o/r/pull/57"
      withOrigin(h.dir, "https://ghe.corp.example/o/r.git")
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: own, branch: "dd-git" }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("Only a person") },
      })
      put("auth.fail", "")
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: own }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("not signed in on ghe.corp.example") },
      })
      rmSync(path.join(state, "auth.fail"))
      expect(yield* h.rpc.bind({ sessionID: session.id, target: own })).toMatchObject({ ref: { hostname: "ghe.corp.example", number: 57 } })
      expect(calls().some((line) => line.join(" ").includes("auth status --hostname ghe.corp.example"))).toBe(true)
      // The forge is the remote's: a GitLab-shaped link on a GitHub-kind host is refused.
      yield* h.rpc.unbind({ sessionID: session.id })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: "https://ghe.corp.example/o/r/-/merge_requests/5" }))).toMatchObject({ type: "invalid" })
    }),
  )

  e2e.live("an automatic tie is for the repository the folder pushes to, not another one on the same host", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      withOrigin(h.dir, "https://github.com/someone/else.git")
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: LINK, branch: "dd-git" }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("repository this folder pushes to") },
      })
      expect((yield* h.rpc.list({})).bindings).toEqual([])
    }),
  )

  e2e.live("Auto-fix: an attempt counts when the window says its message went, not when it is offered; three at most", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      yield* h.rpc.setAutoFix({ sessionID: session.id, enabled: true })
      put("checks.json", fixture("gh-checks.failing.json"))
      put("checks.exit", "1")
      const heads = ["a".repeat(40), "b".repeat(40), "c".repeat(40), "d".repeat(40)]
      const offered: (boolean | undefined)[] = []
      for (const head of heads) {
        view({ headRefOid: head })
        const { events } = yield* h.rpc.refresh({ sessionID: session.id })
        offered.push(events[0]?.autoFix)
        // Not counted yet: only the first three heads' messages "went".
        if (events[0]?.autoFix) yield* h.rpc.autoFixStarted({ sessionID: session.id })
      }
      expect(offered).toEqual([true, true, true, undefined])
      // A send that did not go is not counted: a fresh binding with Auto-fix on still offers it again for another head.
      yield* h.rpc.setAutoFix({ sessionID: session.id, enabled: true })
      view({ headRefOid: "e".repeat(40) })
      expect((yield* h.rpc.refresh({ sessionID: session.id })).events).toEqual([{ kind: "ci-failed", autoFix: true }])
      view({ headRefOid: "f".repeat(40) })
      expect((yield* h.rpc.refresh({ sessionID: session.id })).events).toEqual([{ kind: "ci-failed", autoFix: true }])
    }),
  )

  e2e.live("checks that were all skipped are not a pass: no merge", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      view({ isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" })
      put("checks.json", JSON.stringify([{ name: "docs", state: "SKIPPED", bucket: "skipping", link: "", workflow: "ci" }]))
      expect((yield* h.rpc.refresh({ sessionID: session.id })).binding.snapshot?.ci.state).toBe("skipped")
      expect(yield* Effect.flip(h.rpc.merge({ sessionID: session.id, method: "squash", url: LINK, headSha: "9f2c1a7e5b0d4c33a1f8e6d2b7a90c4e1d5f6a38" }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("skipped or cancelled") },
      })
      expect(calls().some((line) => line[1] === "merge")).toBe(false)
    }),
  )

  e2e.live("a damaged file is moved aside, not overwritten", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      writeFileSync(gitFile(), "{ not json")
      expect((yield* h.rpc.list({})).bindings).toEqual([])
      expect(readdirSync(path.dirname(gitFile())).some((name) => name.startsWith("prs.json.damaged-"))).toBe(true)
    }),
  )

  e2e.live("wrap_up ends the turn's plan: open steps become skipped, never completed; a refused card leaves the plan alone", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      const wrap = (input: unknown) =>
        executeTool(h.tools, { sessionID: session.id, ...toolIdentity, call: { type: "tool-call", id: "call-wrap", name: "wrap_up", input } })
      const stored = () => h.sessions.get(session.id).pipe(Effect.map((current) => Plan.read(current)))
      const started = Plan.apply([], { items: [{ content: "Read" }, { content: "Edit" }, { content: "Test" }] })
      if (!started.ok) return yield* Effect.die(new Error(started.error))
      const advanced = Plan.apply(started.plan, { advance: true })
      if (!advanced.ok) return yield* Effect.die(new Error(advanced.error))
      const current = yield* h.sessions.get(session.id)
      yield* h.sessions.setMetadata({ sessionID: session.id, metadata: Plan.write(current, advanced.plan) })
      expect((yield* stored()).map((step) => step.status)).toEqual(["completed", "in_progress", "pending"])

      // A card the tool refuses (a button that words a merge) is not shown, so the turn is not over: the plan stays as it is.
      const refused = yield* wrap({ recap: "Done.", ask: "Next?", actions: [{ label: "Merge it" }] })
      expect(JSON.stringify(refused)).toContain("Nothing was shown")
      expect((yield* stored()).map((step) => step.status)).toEqual(["completed", "in_progress", "pending"])

      // A card that is shown closes the plan with the turn: what was not done is skipped, and what was done stays done.
      const shown = yield* wrap({ recap: "Read the code; the rest is for next time.", ask: "Go on?", actions: [{ label: "Go on" }] })
      expect(JSON.stringify(shown)).toContain("is shown to the user")
      expect((yield* stored()).map((step) => step.status)).toEqual(["completed", "skipped", "skipped"])

      // A session with no plan is left alone.
      const bare = yield* h.session()
      yield* executeTool(h.tools, { sessionID: bare.id, ...toolIdentity, call: { type: "tool-call", id: "call-wrap2", name: "wrap_up", input: { recap: "Hi." } } })
      expect(Plan.read(yield* h.sessions.get(bare.id))).toEqual([])
    }),
  )

  e2e.live("wrap_up is a registered tool that says the user, not the agent, merges", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const tool = (yield* h.tools.list()).find((item) => item.id === "wrap_up")
      expect(tool).toBeDefined()
      expect(tool?.description).toContain("merge")
      expect(tool?.description).toContain("you never merge")
    }),
  )

  e2e.live("self-hosted hosts: added by the person, kept in a file of their own, public ones are built in, a bad name is refused", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      expect(yield* h.rpc.hosts({})).toEqual({ hosts: [] })
      expect(yield* h.rpc.addHost({ hostname: "Git.Corp.Example:8443", forge: "gitlab" })).toEqual({ hosts: [{ hostname: "git.corp.example:8443", forge: "gitlab" }] })
      // The same name again changes its forge instead of listing it twice, and `08443` is `8443`.
      expect((yield* h.rpc.addHost({ hostname: "git.corp.example:08443", forge: "gitlab" })).hosts).toEqual([{ hostname: "git.corp.example:8443", forge: "gitlab" }])
      expect((yield* h.rpc.addHost({ hostname: "ghe.corp.example", forge: "github" })).hosts).toEqual([
        { hostname: "git.corp.example:8443", forge: "gitlab" },
        { hostname: "ghe.corp.example", forge: "github" },
      ])
      expect((yield* h.rpc.addHost({ hostname: "ghe.corp.example", forge: "gitlab" })).hosts.at(-1)).toEqual({ hostname: "ghe.corp.example", forge: "gitlab" })
      expect(JSON.parse(readFileSync(hostsFile(), "utf8"))).toEqual({ version: 1, hosts: [{ hostname: "git.corp.example:8443", forge: "gitlab" }, { hostname: "ghe.corp.example", forge: "gitlab" }] })
      for (const bad of ["gitlab.com", "GitHub.com:443", "bad host", "-x.example", "git.corp.example:99999", ""])
        expect(yield* Effect.flip(h.rpc.addHost({ hostname: bad, forge: "gitlab" }))).toMatchObject({ type: "invalid" })
      // GitHub's `gh` takes a bare name: a GitHub host with a port cannot be called, so it is refused here, not listed to fail later.
      expect(yield* Effect.flip(h.rpc.addHost({ hostname: "ghe.corp.example:8443", forge: "github" }))).toMatchObject({ type: "invalid" })
      expect((yield* h.rpc.removeHost({ hostname: "ghe.corp.example" })).hosts).toEqual([{ hostname: "git.corp.example:8443", forge: "gitlab" }])
      expect((yield* h.rpc.removeHost({ hostname: "GIT.corp.example:08443" })).hosts).toEqual([])
      expect((yield* h.rpc.removeHost({ hostname: "never.added.example" })).hosts).toEqual([])
      // The limit counts a name once, however it is spelt: `08443` is the entry that is there, not a new one.
      for (let index = 0; index < MollyGit.MAX_FORGE_HOSTS - 1; index++) yield* h.rpc.addHost({ hostname: `h${index}.corp.example`, forge: "gitlab" })
      yield* h.rpc.addHost({ hostname: "last.corp.example:8443", forge: "gitlab" })
      expect((yield* h.rpc.addHost({ hostname: "LAST.corp.example:08443", forge: "gitlab" })).hosts.length).toBe(MollyGit.MAX_FORGE_HOSTS)
      expect(yield* Effect.flip(h.rpc.addHost({ hostname: "one.more.example", forge: "gitlab" }))).toMatchObject({ type: "invalid" })
    }),
  )

  e2e.live("a GitHub remote on a port is not lost quietly: detect finds no remote and says why", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      withOrigin(h.dir, "https://ghe.corp.example:8443/o/r.git")
      expect(yield* h.rpc.detect({ sessionID: session.id })).toEqual({ problem: { kind: "port", forge: "github" } })
      withOrigin(h.dir, "https://github.com/o/r.git")
      expect(yield* h.rpc.detect({ sessionID: session.id })).toEqual({ remote: { host: "github", hostname: "github.com", repo: "o/r" } })
    }),
  )

  e2e.live("checkHost runs the forge's tool only for a host in the list or a public one, and reads no secret", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      expect(yield* Effect.flip(h.rpc.checkHost({ hostname: "git.corp.example", forge: "gitlab" }))).toMatchObject({ type: "invalid" })
      expect(calls()).toEqual([])
      yield* h.rpc.addHost({ hostname: "git.corp.example", forge: "gitlab" })
      expect(yield* h.rpc.checkHost({ hostname: "git.corp.example", forge: "gitlab" })).toEqual({ auth: "signed-in" })
      put("auth.fail", "")
      expect(yield* h.rpc.checkHost({ hostname: "git.corp.example", forge: "gitlab" })).toEqual({ auth: "signed-out" })
      expect(yield* h.rpc.checkHost({ hostname: "gitlab.com", forge: "gitlab" })).toEqual({ auth: "signed-out" })
      // The tool is the list's, not the caller's word: a GitLab host asked about as GitHub is still asked through `glab`, which is the
      // only fake that sees GITLAB_HOST.
      expect(yield* h.rpc.checkHost({ hostname: "git.corp.example", forge: "github" })).toEqual({ auth: "signed-out" })
    }),
  )

  e2e.live("a merge request on a host the person added is linked and looked at; the agent's own is tied on it, and not on a host that is not in the list", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      withOrigin(h.dir, "git@git.corp.example:group/sub/repo.git")
      // Not in the list: an agent's tie is refused, the person's link needs glab signed in there (it is, in this fake).
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: MR, branch: "fix-tunnel" }))).toMatchObject({
        type: "invalid",
        data: { message: expect.stringContaining("Only a person") },
      })
      yield* h.rpc.addHost({ hostname: "git.corp.example", forge: "gitlab" })
      expect((yield* h.rpc.detect({ sessionID: session.id })).remote).toEqual({ host: "gitlab", hostname: "git.corp.example", repo: "group/sub/repo" })
      const bound = yield* h.rpc.bind({ sessionID: session.id, target: MR, branch: "fix-tunnel" })
      expect(bound).toMatchObject({ ref: { host: "gitlab", number: 212, repo: "group/sub/repo" }, snapshot: { ci: { state: "failing" }, threads: { open: 1, total: 2 } } })
      // The forge of a configured host is the one the person said: a GitHub-shaped link there is refused.
      yield* h.rpc.unbind({ sessionID: session.id })
      expect(yield* Effect.flip(h.rpc.bind({ sessionID: session.id, target: "https://git.corp.example/group/sub/repo/pull/5" }))).toMatchObject({ type: "invalid" })
      // A number alone is read against the remote, on the right forge.
      expect(yield* h.rpc.bind({ sessionID: session.id, target: "!212".replace("!", "") })).toMatchObject({ ref: { host: "gitlab", number: 212 } })
    }),
  )

  e2e.live("a host taken out of the list unties the sessions that were tied on it, and leaves the ones on a public host", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.addHost({ hostname: "git.corp.example", forge: "gitlab" })
      expect(yield* h.rpc.bind({ sessionID: session.id, target: MR })).toMatchObject({ ref: { hostname: "git.corp.example" } })
      expect((yield* h.rpc.list({})).bindings).toHaveLength(1)
      yield* h.rpc.removeHost({ hostname: "git.corp.example" })
      expect((yield* h.rpc.list({})).bindings).toEqual([])
    }),
  )

  e2e.live("find offers the open merge request of a branch only where molly may ask on its own", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      withOrigin(h.dir, "git@git.corp.example:group/sub/repo.git")
      expect(yield* h.rpc.find({ sessionID: session.id, branch: "fix-tunnel" })).toEqual({})
      expect(calls()).toEqual([])
      yield* h.rpc.addHost({ hostname: "git.corp.example", forge: "gitlab" })
      expect(yield* h.rpc.find({ sessionID: session.id, branch: "fix-tunnel" })).toMatchObject({ ref: { host: "gitlab", number: 212 } })
      expect(yield* h.rpc.find({ sessionID: session.id, branch: "--head" })).toEqual({})
    }),
  )

  e2e.live("the merge of a GitLab merge request goes only through what the project allows, with the commit the person confirmed", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.addHost({ hostname: "git.corp.example", forge: "gitlab" })
      put("gitlab/mr.json", JSON.stringify({ ...JSON.parse(readFileSync(path.join(fixtures, "gitlab", "mr.json"), "utf8")), detailed_merge_status: "mergeable", head_pipeline: { id: 9001, status: "success" } }))
      put("gitlab/jobs.json", JSON.stringify([{ id: 5001, name: "lint", stage: "test", status: "success" }]))
      const bound = yield* h.rpc.bind({ sessionID: session.id, target: MR })
      expect(bound.snapshot).toMatchObject({ merge: "mergeable", ci: { state: "passing" } })
      const sha = bound.snapshot!.headSha
      // A look at a different commit is refused before anything is sent.
      expect(yield* Effect.flip(h.rpc.merge({ sessionID: session.id, method: "squash", url: MR, headSha: "ffffffffffffffffffffffffffffffffffffffff" }))).toMatchObject({ type: "invalid" })
      expect(calls().some((line) => line.includes("PUT"))).toBe(false)
      // "rebase" is not a way this project merges.
      expect(yield* Effect.flip(h.rpc.merge({ sessionID: session.id, method: "rebase", url: MR, headSha: sha }))).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("does not merge that way") } })
      yield* h.rpc.merge({ sessionID: session.id, method: "squash", url: MR, headSha: sha })
      expect(calls().filter((line) => line.includes("PUT"))).toHaveLength(1)
    }),
  )

  // ---- the background review of the pull request ---------------------------------------------------------------------------

  const reviewFile = () => path.join(mollyHome, "review", "reviews.json")
  const HEAD = "9f2c1a7e5b0d4c33a1f8e6d2b7a90c4e1d5f6a38"
  const seed = (sessionID: string, patch: Record<string, unknown> = {}, review: Record<string, unknown> = {}) => {
    mkdirSync(path.dirname(reviewFile()), { recursive: true })
    const entry = {
      sessionID,
      review: {
        url: LINK,
        headSha: HEAD,
        status: "done",
        model: "deepseek/deepseek-chat",
        startedAt: 1,
        finishedAt: 2,
        findings: [
          { id: "f1", severity: "important", file: "src/a.ts", line: 3, title: "Off by one", body: "The loop runs one step too far." },
          { id: "f2", severity: "nit", title: "Name", body: "" },
        ],
        ...review,
      },
      dismissed: [],
      posted: [],
      ...patch,
    }
    writeFileSync(reviewFile(), JSON.stringify({ version: 1, entries: { [sessionID]: entry } }))
  }
  const withReviewOn = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        const before = process.env.MOLLY_PR_REVIEW
        delete process.env.MOLLY_PR_REVIEW
        return before
      }),
      () => effect,
      (before) => Effect.sync(() => (before === undefined ? delete process.env.MOLLY_PR_REVIEW : (process.env.MOLLY_PR_REVIEW = before))),
    )

  e2e.live("the review: a bound pull request is read once for its commit by a scripted model, and unlinking takes the review with it", () =>
    withReviewOn(
      Effect.gen(function* () {
        reset()
        llmReply = JSON.stringify({ findings: [{ severity: "important", file: "src/a.ts", line: 3, title: "Off by one", body: "The loop runs one step too far." }] })
        copyFileSync(path.join(fixtures, "diff.txt"), path.join(state, "diff.txt"))
        const h = yield* harness()
        const session = yield* h.session()
        // Off until the person turns it on with a model they picked: this one is theirs, from Settings.
        yield* h.rpc.setReviewSettings({ model: "opencode/deepseek-v4.1-flash-free", enabled: true })
        yield* h.rpc.bind({ sessionID: session.id, target: LINK })
        let found: readonly { review: { status: string; reason?: string; headSha: string; findings: readonly unknown[] } }[] = []
        for (let tries = 0; tries < 200 && !found.some((entry) => entry.review.status !== "running"); tries++) {
          yield* Effect.sleep("20 millis")
          found = (yield* h.rpc.reviews({})).reviews
        }
        expect(found).toHaveLength(1)
        expect(found[0]!.review).toMatchObject({ status: "done", headSha: HEAD, findings: [{ severity: "important", title: "Off by one" }] })
        // The diff was read once, and nothing was written to the pull request.
        expect(calls().filter((line) => line.includes("diff"))).toHaveLength(1)
        expect(calls().some((line) => line.includes("comment"))).toBe(false)
        // The window looks again at the same commit: no second review.
        yield* h.rpc.refresh({ sessionID: session.id })
        yield* Effect.sleep("100 millis")
        expect(calls().filter((line) => line.includes("diff"))).toHaveLength(1)
        // The person asks for it again.
        yield* h.rpc.reviewNow({ sessionID: session.id })
        for (let tries = 0; tries < 200 && calls().filter((line) => line.includes("diff")).length < 2; tries++) yield* Effect.sleep("20 millis")
        expect(calls().filter((line) => line.includes("diff"))).toHaveLength(2)
        // Unlinking the pull request takes its review with it, but not the daily runs: the automatic review was one, the click
        // was not.
        yield* h.rpc.unbind({ sessionID: session.id })
        expect((yield* h.rpc.reviews({})).reviews).toEqual([])
        const unlinked = JSON.parse(readFileSync(reviewFile(), "utf8"))
        expect(unlinked.entries).toEqual({})
        expect(unlinked.held[session.id]).toHaveLength(1)
        // Linking it again does not reset the daily limit: the held run comes back with the new review's own.
        yield* h.rpc.bind({ sessionID: session.id, target: LINK })
        const relinked = () => JSON.parse(readFileSync(reviewFile(), "utf8")) as { entries: Record<string, MollyReview.Entry>; held?: Record<string, number[]> }
        for (let tries = 0; tries < 200 && relinked().entries[session.id]?.review.status !== "done"; tries++) yield* Effect.sleep("20 millis")
        expect(relinked().entries[session.id]?.runs).toHaveLength(2)
        expect(relinked().held).toBeUndefined()
      }).pipe(Effect.ensuring(Effect.sync(() => (llmReply = "fallback")))),
    ),
  )

  e2e.live("the review is off for every other test: binding stores nothing", () =>
    Effect.gen(function* () {
      reset()
      rmSync(path.dirname(reviewFile()), { recursive: true, force: true })
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      yield* Effect.sleep("150 millis")
      expect((yield* h.rpc.reviews({})).reviews).toEqual([])
      expect(yield* h.rpc.reviewSettings({})).toMatchObject({ off: "environment", settings: { enabled: false } })
      expect(yield* Effect.flip(h.rpc.reviewNow({ sessionID: session.id }))).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("off") } })
    }),
  )

  e2e.live("Post writes one comment for the chosen findings, only for the commit that was read, and never twice", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      view({ isDraft: false })
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      seed(session.id)
      const post = (patch: Partial<{ ids: string[]; url: string; headSha: string }> = {}) =>
        h.rpc.reviewPost({ sessionID: session.id, ids: ["f1"], url: LINK, headSha: HEAD, ...patch })
      const none = () => calls().filter((line) => line.includes("comment")).length

      // Another pull request, another commit, a finding that is not there, a session with nothing: refused before anything is sent.
      expect(yield* Effect.flip(post({ url: "https://github.com/mollykitten/molly/pull/1" }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(post({ headSha: "e".repeat(40) }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(post({ ids: ["nope"] }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.reviewPost({ sessionID: "ses_nobody", ids: ["f1"], url: LINK, headSha: HEAD }))).toMatchObject({ type: "invalid" })
      // The pull request moved on since the person looked.
      view({ isDraft: false, headRefOid: "f".repeat(40) })
      expect(yield* Effect.flip(post())).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("new commit") } })
      expect(none()).toBe(0)

      view({ isDraft: false })
      yield* post()
      expect(none()).toBe(1)
      const written = readFileSync(path.join(state, "comment.txt"), "utf8")
      expect(written).toContain("Off by one")
      expect(written).not.toContain("**Name**")
      expect(written).toContain("automated reviewer")
      expect((yield* h.rpc.reviews({})).reviews[0]).toMatchObject({ posted: ["f1"] })
      // A second click on the same finding writes nothing.
      expect(yield* Effect.flip(post())).toMatchObject({ type: "invalid" })
      expect(none()).toBe(1)
      // A comment the forge refuses is an error and the finding stays unposted.
      put("comment.exit", "1")
      expect(yield* Effect.flip(post({ ids: ["f2"] }))).toMatchObject({ type: "invalid" })
      expect((yield* h.rpc.reviews({})).reviews[0]).toMatchObject({ posted: ["f1"] })
    }),
  )

  e2e.live("Dismiss keeps a finding dismissed, and ignores an id that is not a finding", () =>
    Effect.gen(function* () {
      reset()
      const h = yield* harness()
      const session = yield* h.session()
      yield* h.rpc.bind({ sessionID: session.id, target: LINK })
      seed(session.id)
      yield* h.rpc.reviewDismiss({ sessionID: session.id, ids: ["f2", "nope", "constructor"] })
      expect((yield* h.rpc.reviews({})).reviews[0]).toMatchObject({ dismissed: ["f2"] })
      // A review of a pull request the session is no longer tied to is not listed.
      seed("ses_elsewhere")
      expect((yield* h.rpc.reviews({})).reviews).toEqual([])
    }),
  )

  e2e.live("the review's settings are the person's own file: bounded, never a Claude subscription, and the file stays readable", () =>
    Effect.gen(function* () {
      reset()
      rmSync(path.join(mollyHome, "review"), { recursive: true, force: true })
      const h = yield* harness()
      expect(yield* Effect.flip(h.rpc.setReviewSettings({ maxCost: 100 }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.setReviewSettings({ maxCost: 0 }))).toMatchObject({ type: "invalid" })
      expect(yield* Effect.flip(h.rpc.setReviewSettings({ model: "claude-agent/opus" }))).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("subscription") } })
      expect(yield* Effect.flip(h.rpc.setReviewSettings({ model: "nonsense" }))).toMatchObject({ type: "invalid" })
      // The other seats and the models that think are refused the same way, and the switch needs a picked model.
      expect(yield* Effect.flip(h.rpc.setReviewSettings({ model: "github-copilot/gpt-5" }))).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("subscription") } })
      expect(yield* Effect.flip(h.rpc.setReviewSettings({ model: "deepseek/deepseek-reasoner" }))).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("thinks") } })
      expect(yield* Effect.flip(h.rpc.setReviewSettings({ enabled: true }))).toMatchObject({ type: "invalid", data: { message: expect.stringContaining("Pick a model") } })
      expect((yield* h.rpc.setReviewSettings({ enabled: true, model: "zai/glm-4.6" })).settings).toEqual({ enabled: true, model: "zai/glm-4.6", maxCost: MollyReview.DEFAULT_MAX_COST })
      const set = yield* h.rpc.setReviewSettings({ enabled: false, model: "zai/glm-4.6", maxCost: 0.2 })
      expect(set.settings).toEqual({ enabled: false, model: "zai/glm-4.6", maxCost: 0.2 })
      expect((yield* h.rpc.setReviewSettings({ model: null })).settings).toEqual({ enabled: false, maxCost: 0.2 })
      expect(JSON.parse(readFileSync(path.join(mollyHome, "review", "settings.json"), "utf8"))).toEqual({ enabled: false, maxCost: 0.2 })
    }),
  )

})
