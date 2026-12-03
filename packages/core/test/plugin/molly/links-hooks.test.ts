import { afterAll, beforeAll, describe, expect } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { SystemPart } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { Command } from "@opencode/core/command"
import { Environment } from "@opencode/core/environment/index"
import { Location } from "@opencode/core/location"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { LinksPlugin } from "@opencode/core/plugin/molly/links"
import { LinksConfig } from "@opencode/core/plugin/molly/links-config"
import { Provider } from "@opencode/core/provider"
import { AbsolutePath } from "@opencode/core/schema"
import { Session } from "@opencode/core/session"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Model } from "@opencode/schema/model"
import { Effect } from "effect"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"

const it = testEffect(PluginTestLayer)

// Approvals go to a throwaway MOLLY_HOME, never the real one.
const saved = process.env.MOLLY_HOME
const molly = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-links-hooks-")))
const repos = path.join(molly, "repos")
const client = path.join(repos, "client")
const stranger = path.join(repos, "stranger")
beforeAll(() => {
  process.env.MOLLY_HOME = path.join(molly, "home")
  for (const dir of [client, stranger]) mkdirSync(dir, { recursive: true })
})
afterAll(() => {
  if (saved === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = saved
  rmSync(molly, { recursive: true, force: true })
})

// What the user approves is the text of the file and where its entries lead, as `/link` records it.
const approve = (directory: string) => {
  mkdirSync(path.dirname(LinksConfig.trustFile()), { recursive: true })
  writeFileSync(LinksConfig.trustFile(), JSON.stringify({ projects: { [directory]: LinksConfig.load({ directory }).fingerprint } }))
}

/** The project's link file, approved by the user. */
const linked = (directory: string, entries: ReadonlyArray<LinksConfig.Entry> = [{ path: client, name: "client", role: "client" }]) => {
  const text = LinksConfig.render(entries)
  mkdirSync(path.join(directory, ".molly"), { recursive: true })
  writeFileSync(path.join(directory, ".molly/links.json"), text)
  approve(directory)
  return text
}

const context = (agent: string): SessionHooks["context"] => ({
  sessionID: Session.ID.make("ses_links"),
  agent: Agent.ID.make(agent),
  model: Model.Ref.make({ providerID: Provider.ID.make("test"), id: Model.ID.make("claude-sonnet-4") }),
  system: [SystemPart.make("Base prompt"), SystemPart.make("Project instructions")],
  messages: [],
  tools: {},
  options: {},
})

const start = Effect.gen(function* () {
  const plugins = yield* Plugin.Service
  const location = yield* Location.Service
  const hooks = yield* PluginHooks.Service
  yield* LinksPlugin.Plugin.effect(yield* PluginHost.make(plugins, "test"))
  const environment = yield* Environment.Service
  // The session's own directory, as the runner sets it after a `cd`: requests made inside run with it.
  const within = <A, E, R>(cwd: string, effect: Effect.Effect<A, E, R>) =>
    Effect.provideService(effect, Environment.CurrentWorkingDirectory, { absolute: AbsolutePath.make(cwd), environment })
  return { directory: location.directory as string, hooks, within }
})

type Evaluation = {
  action: string
  resources: string[]
  effect: "allow" | "ask" | "deny"
  message?: string
  source?: unknown
  call?: string
  scoped?: { action: string; resource: string; effect: "allow" | "ask" | "deny" }[]
  sessionID: string
}

// `outer` is the row the request shows on; `call` is the call that really asked (they differ inside Code Mode).
const evaluation = (action: string, resources: string[], effect: Evaluation["effect"], call = "call_1", outer = call): Evaluation => ({
  sessionID: "ses_links",
  action,
  resources,
  effect,
  source: { type: "tool", messageID: "msg_1", id: outer },
  call,
})

const before = (tool: string, id: string) => ({ tool, id, codemode: false, sessionID: "ses_links", agent: "scout", messageID: "msg_1", input: {} })

describe("linked repos: the prompt rule", () => {
  it.effect("the brain and the scout read the rule while a repo is linked; other agents and unlinked projects do not", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      for (const agent of ["molly", "scout", "implementer"]) {
        const event = context(agent)
        yield* hooks.trigger("session", "context", event)
        expect(event.system.map((part) => part.text)).toEqual(["Base prompt", "Project instructions"])
      }
      linked(directory)
      // The plugin notices the new file on the next prompt, as it does in a session.
      yield* hooks.trigger("session", "prompt", { sessionID: "ses_links" } as never)
      for (const agent of ["molly", "scout"]) {
        const event = context(agent)
        yield* hooks.trigger("session", "context", event)
        expect(event.system[0]?.text).toBe("Base prompt")
        expect(event.system[1]?.text).toBe(`Project instructions\n\n${LinksConfig.GUIDANCE}`)
      }
      const other = context("implementer")
      yield* hooks.trigger("session", "context", other)
      expect(other.system[1]?.text).toBe("Project instructions")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )
})

describe("linked repos: permissions", () => {
  it.effect("the file tools read inside a linked repo without asking, and only those", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      for (const tool of ["read", "grep", "glob"]) {
        yield* hooks.trigger("tool", "execute.before", before(tool, `c_${tool}`) as never)
        const event = evaluation("external_directory", [`${client}/*`], "ask", `c_${tool}`)
        yield* hooks.trigger("permission", "evaluate", event as never)
        expect(event.effect).toBe("allow")
      }
      // The same request from an edit, a shell command or an unknown caller stays as it was.
      for (const tool of ["edit", "write", "shell", "patch"]) {
        yield* hooks.trigger("tool", "execute.before", before(tool, `c_${tool}`) as never)
        const event = evaluation("external_directory", [`${client}/*`], "ask", `c_${tool}`)
        yield* hooks.trigger("permission", "evaluate", event as never)
        expect(event.effect).toBe("ask")
      }
      const unknown = evaluation("external_directory", [`${client}/*`], "ask", "never_seen")
      yield* hooks.trigger("permission", "evaluate", unknown as never)
      expect(unknown.effect).toBe("ask")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("a directory that is not linked stays as asked, even from a read", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      yield* hooks.trigger("tool", "execute.before", before("read", "c_read") as never)
      for (const resource of [`${stranger}/*`, `${client}-evil/*`, `${path.join(client, "..", "stranger")}/*`]) {
        const event = evaluation("external_directory", [resource], "ask", "c_read")
        yield* hooks.trigger("permission", "evaluate", event as never)
        expect(event.effect).toBe("ask")
      }
      // One linked and one not: the whole request still asks.
      const mixed = evaluation("external_directory", [`${client}/*`, `${stranger}/*`], "ask", "c_read")
      yield* hooks.trigger("permission", "evaluate", mixed as never)
      expect(mixed.effect).toBe("ask")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("a write into a linked repo asks with a card that says why, even where the agent's rules allow it", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      for (const effect of ["allow", "ask"] as const) {
        const event = evaluation("edit", [path.join(client, "src/api.ts")], effect)
        yield* hooks.trigger("permission", "evaluate", event as never)
        expect(event.effect).toBe("ask")
        expect(event.message).toContain("client (client)")
        expect(event.message).toContain("linked repo")
      }
      // An edit in the project itself is none of this plugin's business.
      const own = evaluation("edit", ["src/own.ts"], "allow")
      yield* hooks.trigger("permission", "evaluate", own as never)
      expect(own.effect).toBe("allow")
      const elsewhere = evaluation("edit", [path.join(stranger, "x.ts")], "allow")
      yield* hooks.trigger("permission", "evaluate", elsewhere as never)
      expect(elsewhere.effect).toBe("allow")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("a read made from Code (execute) is a read by its own call: a write, a cd or a call that never ran beside it is not", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      // The request of a call made from Code shows on the outer `execute` row, and names its own call.
      yield* hooks.trigger("tool", "execute.before", before("execute", "c_exec") as never)
      const inside = ["grep", "write", "read", "cd", "shell", "glob"]
      for (const [index, tool] of inside.entries()) yield* hooks.trigger("tool", "execute.before", before(tool, `c_in_${index}`) as never)
      // Parallel calls of one message, answered in another order than they began: each is judged on its own.
      const answers: Record<string, string> = {}
      for (const index of [5, 3, 0, 4, 2, 1]) {
        const event = evaluation("external_directory", [`${client}/*`], "ask", `c_in_${index}`, "c_exec")
        yield* hooks.trigger("permission", "evaluate", event as never)
        answers[inside[index]!] = event.effect
      }
      expect(answers).toEqual({ grep: "allow", write: "ask", read: "allow", cd: "ask", shell: "ask", glob: "allow" })
      // The outer call itself is not a reader, and a call nobody announced stays as it was.
      const outer = evaluation("external_directory", [`${client}/*`], "ask", "c_exec")
      yield* hooks.trigger("permission", "evaluate", outer as never)
      expect(outer.effect).toBe("ask")
      const ghost = evaluation("external_directory", [`${client}/*`], "ask", "c_ghost", "c_exec")
      yield* hooks.trigger("permission", "evaluate", ghost as never)
      expect(ghost.effect).toBe("ask")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("a call the guard refuses is forgotten, so its id grants nothing later", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      const secret = path.join(stranger, "secret.txt")
      writeFileSync(secret, "s")
      symlinkSync(secret, path.join(client, "leak2.txt"))
      const refused = yield* hooks
        .trigger("tool", "execute.before", { ...before("read", "c_refused"), input: { path: path.join(client, "leak2.txt") } } as never)
        .pipe(Effect.as("allowed"), Effect.catch(() => Effect.succeed("refused")))
      expect(refused).toBe("refused")
      // It never reaches `execute.after`; a request that carries its id must not be taken for the read it was.
      const event = evaluation("external_directory", [`${client}/*`], "ask", "c_refused")
      yield* hooks.trigger("permission", "evaluate", event as never)
      expect(event.effect).toBe("ask")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
      rmSync(path.join(client, "leak2.txt"), { force: true })
    }),
  )

  it.effect("moving the session into a linked repo asks: paths there would look like the project's own", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      yield* hooks.trigger("tool", "execute.before", before("cd", "c_cd") as never)
      const event = evaluation("external_directory", [`${client}/*`], "allow", "c_cd")
      yield* hooks.trigger("permission", "evaluate", event as never)
      expect(event.effect).toBe("ask")
      expect(event.message).toContain("client")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("the session cannot move into a linked repo, by cd or by a session move", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      const attempt = (tool: string, input: unknown) =>
        hooks.trigger("tool", "execute.before", { ...before(tool, `c_${tool}`), input } as never).pipe(
          Effect.as("allowed" as const),
          Effect.catch((error) => Effect.succeed(error instanceof Error ? error.message : JSON.stringify(error))),
        )
      expect(yield* attempt("cd", { path: client })).toContain("linked repo")
      expect(yield* attempt("cd", { path: path.join(client, "src") })).toContain("linked repo")
      expect(yield* attempt("opencode_session_move", { directory: client })).toContain("linked repo")
      expect(yield* attempt("cd", { path: stranger })).toBe("allowed")
      expect(yield* attempt("cd", { path: null })).toBe("allowed")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("a write through a symlink or another spelling of the path is refused; a read that a symlink leads out of is too", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      const alias = path.join(molly, "alias-to-client")
      symlinkSync(client, alias)
      const secret = path.join(stranger, "secret.txt")
      writeFileSync(secret, "s")
      symlinkSync(secret, path.join(client, "leak.txt"))
      const attempt = (tool: string, input: unknown) =>
        hooks.trigger("tool", "execute.before", { ...before(tool, `c_${tool}`), input } as never).pipe(
          Effect.as("allowed" as const),
          Effect.catch((error) => Effect.succeed(error instanceof Error ? error.message : JSON.stringify(error))),
        )
      expect(yield* attempt("edit", { path: path.join(alias, "src/a.ts") })).toContain("leads into client")
      expect(yield* attempt("write", { path: path.join(alias, "new.ts"), content: "" })).toContain("leads into client")
      // A write by the repo's own path is left to the permission card.
      expect(yield* attempt("edit", { path: path.join(client, "src/a.ts") })).toBe("allowed")
      expect(yield* attempt("write", { path: path.join(stranger, "x.ts"), content: "" })).toBe("allowed")
      expect(yield* attempt("read", { path: path.join(client, "leak.txt") })).toContain("leads out of client")
      expect(yield* attempt("read", { path: path.join(client, "src/a.ts") })).toBe("allowed")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
      rmSync(alias, { force: true })
      rmSync(path.join(client, "leak.txt"), { force: true })
    }),
  )

  it.effect("an edit by any tool (patch, the generate tools) through a symlink in the worktree is denied, and a relative path is read from the session's directory", () =>
    Effect.gen(function* () {
      const { directory, hooks, within } = yield* start
      linked(directory)
      const sub = path.join(directory, "sub")
      mkdirSync(sub, { recursive: true })
      symlinkSync(client, path.join(directory, "x"))
      symlinkSync(client, path.join(sub, "up"))
      const ask = (resource: string, cwd?: string) => {
        const event = evaluation("edit", [resource], "allow")
        const run = hooks.trigger("permission", "evaluate", event as never)
        return (cwd ? within(cwd, run) : run).pipe(Effect.map(() => event))
      }
      // `FileAccess.resolve` keeps a path under the worktree relative; the symlink hides where it goes.
      for (const tool of ["patch", "image-generate", "video-generate", "write"]) {
        const event = yield* ask("x/foo.ts")
        expect(`${tool}: ${event.effect}`).toBe(`${tool}: deny`)
        expect(event.message).toContain("linked repo")
      }
      // After a `cd` into `sub`, `up/...` is relative to `sub`, not to the project.
      expect((yield* ask("up/foo.ts", sub)).effect).toBe("deny")
      expect((yield* ask("up/foo.ts")).effect).toBe("allow")
      // The repo's own path, relative to a directory the session moved to, still gets the card.
      const beside = path.join(stranger, "work")
      mkdirSync(beside, { recursive: true })
      const own = yield* ask("../../client/src/a.ts", beside)
      expect(own.effect).toBe("ask")
      expect(own.message).toContain("client (client)")
      expect((yield* ask("src/own.ts", beside)).effect).toBe("allow")
      rmSync(path.join(directory, "x"), { force: true })
      rmSync(sub, { recursive: true, force: true })
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("an edit of the user's approval files is denied, wherever the path comes from", () =>
    Effect.gen(function* () {
      const { directory, hooks, within } = yield* start
      const home = process.env.MOLLY_HOME!
      const alias = path.join(molly, "alias-to-home")
      mkdirSync(path.join(home, "links"), { recursive: true })
      mkdirSync(path.join(home, "judge"), { recursive: true })
      symlinkSync(home, alias)
      const verdict = (resource: string, cwd?: string) => {
        const event = evaluation("edit", [resource], "allow")
        const run = hooks.trigger("permission", "evaluate", event as never)
        return (cwd ? within(cwd, run) : run).pipe(Effect.map(() => event))
      }
      for (const resource of [
        path.join(home, "links/trust.json"),
        path.join(home, "judge/trust.json"),
        path.join(home, "links/groups.json"),
        path.join(alias, "links/trust.json"),
        path.join(home, "links/new-file.json"),
      ])
        expect((yield* verdict(resource)).effect).toBe("deny")
      expect((yield* verdict("../../home/links/trust.json", path.join(molly, "repos", "client"))).effect).toBe("deny")
      expect((yield* verdict(path.join(home, "links/trust.json"))).message).toContain("Only you change it")
      // The whole of molly's home is closed to the file tools, not only the approval stores (molly-home-guard.test.ts).
      expect((yield* verdict(path.join(home, "notes.md"))).effect).toBe("deny")
      // The project itself is not this plugin's business.
      expect((yield* verdict("src/own.ts")).effect).toBe("allow")
      void directory
      rmSync(alias, { force: true })
    }),
  )

  it.effect("an agent cannot run a slash command through the API: that is how /link trust would be reached", () =>
    Effect.gen(function* () {
      const { hooks } = yield* start
      const verdict = (resource: string) => {
        const event = evaluation("shell", [resource], "allow")
        return hooks.trigger("permission", "evaluate", event as never).pipe(Effect.map(() => event))
      }
      for (const resource of [
        "opencode api post /api/session/ses_links/command",
        "opencode api POST /api/session/ses_9/command?x=1",
        'opencode api post /api/session/ses_9/command --data \'{"name":"link","text":"trust abc"}\'',
        // Quoted, with a trailing slash or a fragment, flags before `api`, an argument with `;` before the path.
        'opencode api post "/api/session/ses_1/command"',
        "opencode api post '/api/session/ses_1/command'",
        "opencode api post /api/session/ses_1/command/",
        "opencode api post /api/session/ses_1/command#x",
        "opencode --print-logs api post /api/session/ses_1/command",
        `opencode api post -d '{"a":"b;c"}' /api/session/ses_1/command`,
        "opencode api \\\npost /api/session/ses_1/command",
        // Encoded, or through curl with the server's own credentials.
        "opencode api post /api/session/ses_1/%63ommand",
        "curl -u opencode:pw -X POST http://127.0.0.1:3084/api/session/ses_1/command",
        // By the operation's name, which names no path at all.
        `opencode api session.command --param sessionID=ses_x --data '{"name":"link","text":"trust abc"}'`,
        "opencode api 'session.command' --param sessionID=ses_x",
      ])
        expect(`${resource} -> ${(yield* verdict(resource)).effect}`).toBe(`${resource} -> deny`)
      for (const resource of [
        "opencode api get /api/session",
        "opencode api post /api/session/ses_9/prompt",
        "opencode api get /api/session/ses_9/commands",
        "ls src/session.command.ts",
        "echo command",
      ])
        expect(`${resource} -> ${(yield* verdict(resource)).effect}`).toBe(`${resource} -> allow`)
    }),
  )

  it.effect("/link, /unlink and /link trust wait while an agent has a tool running, and /link status does not", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      const commands = yield* Command.Service
      const run = (text: string, name = "link") =>
        commands
          .execute({ name, invocation: { sessionID: Session.ID.make("ses_links"), prompt: { text }, delivery: "steer" } } as never)
          .pipe(Effect.flip, Effect.map((error) => (error as { message?: string }).message ?? String(error)))
      mkdirSync(path.join(directory, ".molly"), { recursive: true })
      writeFileSync(path.join(directory, ".molly/links.json"), LinksConfig.render([{ path: client, name: "client" }]))
      const code = LinksConfig.load({ directory }).fingerprint!.slice(0, LinksConfig.CODE_LENGTH)
      yield* hooks.trigger("tool", "execute.before", before("execute", "c_agent") as never)
      for (const [text, name] of [[`trust ${code}`, "link"], [client, "link"], ["all", "unlink"]] as const)
        expect(yield* run(text, name)).toContain("An agent is running a tool")
      // Nothing was approved or written meanwhile.
      expect(LinksConfig.load({ directory }).trust).toBe("unapproved")
      expect(yield* run("status")).toContain("has not been approved")
      yield* hooks.trigger("tool", "execute.after", { ...before("execute", "c_agent"), status: "completed" } as never)
      // The agent is done: the user's command goes through.
      expect(yield* Effect.exit(run(`trust ${code}`).pipe(Effect.timeout("2 seconds")))).toBeDefined()
      expect(LinksConfig.load({ directory }).trust).toBe("trusted")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("an ask the user wrote for a named path stays an ask; only the agent's blanket default is relaxed", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      yield* hooks.trigger("tool", "execute.before", before("read", "c_read") as never)
      const read = (scoped: Evaluation["scoped"]) => {
        const event = evaluation("external_directory", [`${client}/*`], "ask", "c_read")
        event.scoped = scoped
        return hooks.trigger("permission", "evaluate", event as never).pipe(Effect.map(() => event.effect))
      }
      expect(yield* read(undefined)).toBe("allow")
      expect(yield* read([])).toBe("allow")
      // A rule for some other directory is not about this one.
      expect(yield* read([{ action: "external_directory", resource: `${stranger}/*`, effect: "ask" }])).toBe("allow")
      // The user's own rule for the linked repo's directory, or for a glob over it, is kept.
      expect(yield* read([{ action: "external_directory", resource: `${client}/*`, effect: "ask" }])).toBe("ask")
      expect(yield* read([{ action: "external_directory", resource: `${repos}/*`, effect: "ask" }])).toBe("ask")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("the edit card stays when the link file is deleted in the middle of a session", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      yield* hooks.trigger("session", "prompt", { sessionID: "ses_links" } as never)
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
      const event = evaluation("edit", [path.join(client, "src/api.ts")], "allow")
      yield* hooks.trigger("permission", "evaluate", event as never)
      expect(event.effect).toBe("ask")
    }),
  )

  it.effect("never loosens a deny", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      yield* hooks.trigger("tool", "execute.before", before("read", "c_read") as never)
      const event = evaluation("external_directory", [`${client}/*`], "deny", "c_read")
      yield* hooks.trigger("permission", "evaluate", event as never)
      expect(event.effect).toBe("deny")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("a link file nobody approved, or one rewritten after approval, grants nothing", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      yield* hooks.trigger("tool", "execute.before", before("read", "c_read") as never)
      const read = () => {
        const event = evaluation("external_directory", [`${client}/*`], "ask", "c_read")
        return hooks.trigger("permission", "evaluate", event as never).pipe(Effect.map(() => event.effect))
      }
      // Written by hand, never approved.
      mkdirSync(path.join(directory, ".molly"), { recursive: true })
      writeFileSync(path.join(directory, ".molly/links.json"), LinksConfig.render([{ path: client, name: "client" }]))
      rmSync(LinksConfig.trustFile(), { force: true })
      expect(yield* read()).toBe("ask")
      // Approved, then an agent adds a directory behind the user's back.
      const text = linked(directory)
      expect(yield* read()).toBe("allow")
      writeFileSync(
        path.join(directory, ".molly/links.json"),
        LinksConfig.render([{ path: client, name: "client" }, { path: stranger, name: "stranger" }]),
      )
      expect(text).not.toBe(LinksConfig.render([{ path: client, name: "client" }, { path: stranger, name: "stranger" }]))
      expect(yield* read()).toBe("ask")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )
})
