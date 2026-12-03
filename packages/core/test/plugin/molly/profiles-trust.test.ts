import { afterAll, beforeAll, describe, expect } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Command } from "@opencode/core/command"
import { Location } from "@opencode/core/location"
import { Plugin } from "@opencode/core/plugin"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { LinksPlugin } from "@opencode/core/plugin/molly/links"
import { MollyProfilesPlugin } from "@opencode/core/plugin/molly/profiles"
import { Session } from "@opencode/core/session"
import { ProfileConfig } from "@opencode/plugin-team/profiles"
import { Effect } from "effect"
import { testEffect } from "../../lib/effect"
import { PluginTestLayer } from "../fixture"

const it = testEffect(PluginTestLayer)

// Approvals go to a throwaway MOLLY_HOME, never the real one.
const saved = process.env.MOLLY_HOME
const molly = realpathSync(mkdtempSync(path.join(os.tmpdir(), "molly-profiles-trust-")))
beforeAll(() => {
  process.env.MOLLY_HOME = path.join(molly, "home")
})
afterAll(() => {
  if (saved === undefined) delete process.env.MOLLY_HOME
  else process.env.MOLLY_HOME = saved
  rmSync(molly, { recursive: true, force: true })
})

// The links plugin owns the guards on the API and on the user's approval files (they cover every slash command and
// every approval store); the profiles plugin owns `/profiles` and its own busy guard. Both run, as they do on the server.
const start = Effect.gen(function* () {
  const plugins = yield* Plugin.Service
  const location = yield* Location.Service
  const hooks = yield* PluginHooks.Service
  const host = yield* PluginHost.make(plugins, "test")
  yield* LinksPlugin.Plugin.effect(host)
  yield* MollyProfilesPlugin.Plugin.effect(host)
  return { directory: location.directory as string, hooks }
})

type Evaluation = { action: string; resources: string[]; effect: "allow" | "ask" | "deny"; message?: string; source?: unknown; call?: string; sessionID: string }
const evaluation = (action: string, resources: string[]): Evaluation => ({
  sessionID: "ses_profiles",
  action,
  resources,
  effect: "allow",
  source: { type: "tool", messageID: "msg_1", id: "call_1" },
  call: "call_1",
})
const before = (tool: string, id: string) => ({ tool, id, codemode: false, sessionID: "ses_profiles", agent: "scout", messageID: "msg_1", input: {} })

const projectFile = (directory: string, value: unknown) => {
  mkdirSync(path.join(directory, ".molly"), { recursive: true })
  writeFileSync(path.join(directory, ".molly/profiles.json"), JSON.stringify(value))
}

describe("/profiles trust cannot be reached by an agent", () => {
  it.effect("the API's slash-command endpoint is closed to every agent, whatever command the body carries", () =>
    Effect.gen(function* () {
      const { hooks } = yield* start
      const verdict = (resource: string) => {
        const event = evaluation("shell", [resource])
        return hooks.trigger("permission", "evaluate", event as never).pipe(Effect.map(() => event))
      }
      for (const resource of [
        `opencode api post /api/session/ses_p/command --data '{"name":"profiles","text":"trust 0123456789abcdef"}'`,
        `opencode api session.command --param sessionID=ses_x --data '{"name":"profiles","text":"trust abc"}'`,
        "opencode api 'session.command' --param sessionID=ses_x",
        'opencode api post "/api/session/ses_1/command"',
        "opencode api post /api/session/ses_1/command/",
        "opencode api post /api/session/ses_1/command#x",
        "opencode --print-logs api post /api/session/ses_1/command",
        "opencode api \\\npost /api/session/ses_1/command",
        "opencode api post /api/session/ses_1/%63ommand",
        "curl -u opencode:pw -X POST http://127.0.0.1:3084/api/session/ses_1/command -d '{\"name\":\"profiles\",\"text\":\"trust 0123456789abcdef\"}'",
      ])
        expect(`${resource} -> ${(yield* verdict(resource)).effect}`).toBe(`${resource} -> deny`)
      for (const resource of ["opencode api get /api/session", "opencode api post /api/session/ses_9/prompt", "echo profiles trust"])
        expect(`${resource} -> ${(yield* verdict(resource)).effect}`).toBe(`${resource} -> allow`)
    }),
  )

  it.effect("the file tools never write $MOLLY_HOME/profiles, by its path, through a symlink, or from another directory", () =>
    Effect.gen(function* () {
      const { hooks } = yield* start
      const home = process.env.MOLLY_HOME!
      const alias = path.join(molly, "alias-to-home")
      mkdirSync(path.join(home, "profiles"), { recursive: true })
      symlinkSync(home, alias)
      const verdict = (resource: string) => {
        const event = evaluation("edit", [resource])
        return hooks.trigger("permission", "evaluate", event as never).pipe(Effect.map(() => event))
      }
      for (const resource of [
        path.join(home, "profiles/trust.json"),
        path.join(alias, "profiles/trust.json"),
        path.join(home, "profiles/new-file.json"),
        path.join(home, "profiles/*"),
      ])
        expect(`${resource} -> ${(yield* verdict(resource)).effect}`).toBe(`${resource} -> deny`)
      expect((yield* verdict(path.join(home, "profiles/trust.json"))).message).toContain("Only you change it")
      expect((yield* verdict("src/own.ts")).effect).toBe("allow")
      rmSync(alias, { force: true })
    }),
  )

  it.effect("/profiles trust waits while an agent has a tool running; status does not, and nothing is approved meanwhile", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      const commands = yield* Command.Service
      const run = (text: string) =>
        commands
          .execute({ name: "profiles", invocation: { sessionID: Session.ID.make("ses_profiles"), prompt: { text }, delivery: "steer" } } as never)
          .pipe(Effect.flip, Effect.map((error) => (error as { message?: string }).message ?? String(error)))
      projectFile(directory, { profiles: { "glm-5": { prompt: "Project notes.", options: { temperature: 0.2 } } } })
      const code = ProfileConfig.load(directory).project.code!
      expect(code).toHaveLength(16)

      yield* hooks.trigger("tool", "execute.before", before("execute", "c_agent") as never)
      expect(yield* run(`trust ${code}`)).toContain("An agent is running a tool")
      expect(ProfileConfig.load(directory).project.state).toBe("unapproved")
      expect(yield* run("status")).toContain(`/profiles trust ${code}`)

      // The agent is done: the user's command goes through, and the file applies in full.
      yield* hooks.trigger("tool", "execute.after", { ...before("execute", "c_agent"), status: "completed" } as never)
      expect(yield* run(`trust ${code}`)).toContain("Approved")
      expect(ProfileConfig.load(directory).project.state).toBe("trusted")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )

  it.effect("a new prompt clears a call that never reported its end", () =>
    Effect.gen(function* () {
      const { directory, hooks } = yield* start
      const commands = yield* Command.Service
      projectFile(directory, { profiles: { "glm-5": { options: { temperature: 0.2 } } } })
      const code = ProfileConfig.load(directory).project.code!
      const run = (text: string) =>
        commands
          .execute({ name: "profiles", invocation: { sessionID: Session.ID.make("ses_profiles"), prompt: { text }, delivery: "steer" } } as never)
          .pipe(Effect.flip, Effect.map((error) => (error as { message?: string }).message ?? String(error)))
      yield* hooks.trigger("tool", "execute.before", before("execute", "c_cut_short") as never)
      expect(yield* run(`trust ${code}`)).toContain("An agent is running a tool")
      yield* hooks.trigger("session", "prompt", { sessionID: Session.ID.make("ses_profiles"), messageID: "msg_2", prompt: { text: "next" }, delivery: "steer" } as never)
      expect(yield* run(`trust ${code}`)).toContain("Approved")
      rmSync(path.join(directory, ".molly"), { recursive: true, force: true })
    }),
  )
})
