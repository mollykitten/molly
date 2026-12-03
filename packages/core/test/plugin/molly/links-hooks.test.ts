import { afterAll, beforeAll, describe, expect } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { SystemPart } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { Location } from "@opencode/core/location"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { LinksPlugin } from "@opencode/core/plugin/molly/links"
import { LinksConfig } from "@opencode/core/plugin/molly/links-config"
import { Provider } from "@opencode/core/provider"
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

const approve = (directory: string, text: string) => {
  mkdirSync(path.dirname(LinksConfig.trustFile()), { recursive: true })
  writeFileSync(LinksConfig.trustFile(), JSON.stringify({ projects: { [directory]: LinksConfig.hash(text) } }))
}

/** The project's link file, approved by the user. */
const linked = (directory: string, entries: ReadonlyArray<LinksConfig.Entry> = [{ path: client, name: "client", role: "client" }]) => {
  const text = LinksConfig.render(entries)
  mkdirSync(path.join(directory, ".molly"), { recursive: true })
  writeFileSync(path.join(directory, ".molly/links.json"), text)
  approve(directory, text)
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
  return { directory: location.directory as string, hooks }
})

type Evaluation = { action: string; resources: string[]; effect: "allow" | "ask" | "deny"; message?: string; source?: unknown; sessionID: string }

const evaluation = (action: string, resources: string[], effect: Evaluation["effect"], call = "call_1"): Evaluation => ({
  sessionID: "ses_links",
  action,
  resources,
  effect,
  source: { type: "tool", messageID: "msg_1", id: call },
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

  it.effect("a read made from Code (execute) is a read; a write or a cd beside it is not", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      linked(directory)
      // The request of a call made from Code names the outer `execute` call; the calls running inside decide.
      const asked = (inside: string[]) =>
        Effect.gen(function* () {
          yield* hooks.trigger("tool", "execute.before", before("execute", "c_exec") as never)
          for (const [index, tool] of inside.entries()) yield* hooks.trigger("tool", "execute.before", before(tool, `c_in_${index}`) as never)
          const event = evaluation("external_directory", [`${client}/*`], "ask", "c_exec")
          yield* hooks.trigger("permission", "evaluate", event as never)
          for (const index of inside.keys()) yield* hooks.trigger("tool", "execute.after", { ...before("x", `c_in_${index}`), status: "completed" } as never)
          yield* hooks.trigger("tool", "execute.after", { ...before("execute", "c_exec"), status: "completed" } as never)
          return event.effect
        })
      expect(yield* asked(["grep"])).toBe("allow")
      expect(yield* asked(["grep", "read", "glob"])).toBe("allow")
      expect(yield* asked(["grep", "write"])).toBe("ask")
      expect(yield* asked(["grep", "cd"])).toBe("ask")
      expect(yield* asked(["shell"])).toBe("ask")
      expect(yield* asked([])).toBe("ask")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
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
