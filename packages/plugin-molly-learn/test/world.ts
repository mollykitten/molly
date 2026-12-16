import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import type { Tool } from "@opencode/schema/tool"
import { Effect, Exit, Scope } from "effect"
import { Home } from "../src/home.js"
import { MollyLearn } from "../src/plugin.js"

/**
 * A scripted world for the plugin: a fake host with sessions, hooks, a model and a window, so the background review,
 * the memory block and the Memory screen's calls run against the real plugin code. No real model is ever called: the
 * model is a function the test supplies.
 */

export type Part = { type: "text"; text: string } | { type: "tool"; id: string; name: string; state: { status: string; input: Record<string, unknown> } }
export type Message = { id: string; type: "user" | "assistant" | "synthetic" | "idle"; text?: string; content?: Part[]; metadata?: Record<string, unknown> }
export type SessionSpec = { parentID?: string; directory?: string; archived?: boolean; title?: string; messages?: Message[] }

type ToolDef = { name: string; execute: (input: any, context: Tool.Context) => Effect.Effect<any, Tool.Error> }

export const user = (id: string, text: string, metadata?: Record<string, unknown>): Message => ({ id, type: "user", text, ...(metadata ? { metadata } : {}) })
export const assistant = (id: string, text: string): Message => ({ id, type: "assistant", content: [{ type: "text", text }] })
export const idle = (id: string): Message => ({ id, type: "idle" })

export async function world(
  options: {
    sessions?: Record<string, SessionSpec>
    /** The review model: gets the prompt, returns the answer text; may be slow (a promise) or throw. */
    model?: (prompt: string, input: { model?: unknown }) => string | Promise<string>
    env?: Record<string, string | undefined>
    config?: Record<string, unknown>
    seed?: (home: Home.Info) => Promise<unknown>
    hookFails?: boolean
    /** IDs of the other tools the host has registered. */
    hostTools?: readonly string[]
  } = {},
) {
  const dir = await mkdtemp(path.join(tmpdir(), "molly-world-"))
  const home = Home.resolve({ MOLLY_HOME: dir })
  // Most tests are about the inbox, so the world asks before applying; a test of the automatic mode says `apply: "auto"`.
  await Bun.write(`${home.root}/config.json`, JSON.stringify({ apply: "ask", ...options.config }))
  await options.seed?.(home)

  const sessions: Record<string, SessionSpec> = { ses_1: { directory: "/work/app", messages: [] }, ...options.sessions }
  const hooks: Record<string, (event: any) => Effect.Effect<void>> = {}
  const toolHooks: ((event: any) => Effect.Effect<void>)[] = []
  const tools = new Map<string, ToolDef>()
  const commands = new Map<string, (input: any) => Effect.Effect<void, unknown>>()
  const instructions = new Map<string, Map<string, string>>()
  const calls: { prompt: string; model?: unknown }[] = []
  const state = { generating: 0, finished: 0, interrupted: 0 }
  const rpc: { handlers?: Record<string, (input: any, call: any) => Effect.Effect<any, any>> } = {}
  const emitted: string[] = []

  const ctx = {
    location: { directory: "/work/app" },
    skill: { transform: () => Effect.void, reload: () => Effect.void },
    tool: {
      transform: (callback: (editor: { add: (tool: ToolDef) => void; namespace: (value: unknown) => void }) => void) =>
        Effect.sync(() => callback({ add: (tool) => void tools.set(tool.name, tool), namespace: () => undefined })),
      hook: (_name: string, callback: (event: any) => Effect.Effect<void>) => Effect.sync(() => void toolHooks.push(callback)),
      list: () => Effect.succeed((options.hostTools ?? []).map((id) => ({ id }))),
    },
    command: {
      transform: (callback: (editor: { add: (command: any) => void }) => void) =>
        Effect.sync(() => callback({ add: (command) => void commands.set(command.name, command.execute) })),
    },
    session: {
      hook: (name: string, callback: (event: any) => Effect.Effect<void>) => Effect.sync(() => void (hooks[name] = callback)),
      get: (input: { sessionID: string }) => {
        const spec = sessions[input.sessionID]
        if (!spec) return Effect.fail(new Error(`no session ${input.sessionID}`))
        return Effect.succeed({
          id: input.sessionID,
          parentID: spec.parentID,
          title: spec.title,
          time: spec.archived ? { archived: 1 } : {},
          location: { directory: spec.directory ?? "/work/app" },
        })
      },
      context: (input: { sessionID: string }) => (options.hookFails ? Effect.die(new Error("context is down")) : Effect.succeed(sessions[input.sessionID]?.messages ?? [])),
      synthetic: () => Effect.void,
      instructions: {
        entry: {
          list: (input: { sessionID: string }) => Effect.succeed([...(instructions.get(input.sessionID) ?? new Map()).entries()].map(([key, value]) => ({ key, value }))),
          put: (input: { sessionID: string; key: string; value: string }) =>
            Effect.sync(() => void instructions.set(input.sessionID, (instructions.get(input.sessionID) ?? new Map()).set(input.key, input.value))),
        },
      },
    },
    rpc: {
      register: (_definition: unknown, handlers: NonNullable<typeof rpc.handlers>) =>
        Effect.sync(() => {
          rpc.handlers = handlers
          return { events: { emit: (name: string) => Effect.sync(() => void emitted.push(name)) } }
        }),
    },
    experimental: {
      generate: {
        text: (input: { prompt: string; model?: unknown }) =>
          Effect.callback<{ text: string }, Error>((resume) => {
            calls.push(input)
            state.generating++
            let live = true
            Promise.resolve()
              .then(() => (options.model ? options.model(input.prompt, input) : '{"candidates": []}'))
              .then(
                (text) => {
                  if (!live) return
                  state.finished++
                  resume(Effect.succeed({ text }))
                },
                (error) => live && resume(Effect.fail(error as Error)),
              )
            // Called when the fiber waiting for the model is interrupted.
            return Effect.sync(() => {
              live = false
              state.interrupted++
            })
          }),
      },
    },
  }

  const scope = Scope.makeUnsafe()
  const plugin = MollyLearn.make({ home, env: options.env ?? {} })
  await Effect.runPromise(plugin.effect(ctx as never).pipe(Scope.provide(scope)))

  const context = (sessionID = "ses_1"): Tool.Context =>
    ({ sessionID, messageID: "msg_call", agent: "build", id: "call_1", codemode: false, progress: () => Effect.void, tool: { call: () => Effect.die("unused") } }) as never
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

  return {
    home,
    dir,
    sessions,
    calls,
    state,
    instructions,
    emitted,
    tools,
    /** The user submits a prompt: counts a turn, refreshes the catalog, and puts the memory block in a new session. */
    prompt: (sessionID = "ses_1", metadata?: Record<string, unknown>) => Effect.runPromise(hooks.prompt!({ sessionID, metadata })),
    /** The session finishes model work and goes idle: the hook that may enqueue a review. */
    idle: (sessionID = "ses_1") => Effect.runPromise(hooks["experimental.idle"]!({ sessionID, background: [] })),
    /** The session read a skill with the `skill` tool, which a patch of it requires. */
    loadSkill: (name: string, sessionID = "ses_1") =>
      Promise.all(toolHooks.map((hook) => Effect.runPromise(hook({ tool: "skill", status: "completed", sessionID, input: { id: name } })))),
    toolDone: (sessionID: string, tool = "read") => Promise.all(toolHooks.map((hook) => Effect.runPromise(hook({ tool, status: "completed", sessionID, input: {} })))),
    call: (name: string, input: unknown, sessionID?: string) => Effect.runPromise(tools.get(name)!.execute(input, context(sessionID))),
    window: (method: string, input: unknown): Promise<{ ok: boolean; value?: any; error?: { name: string; message: string } }> =>
      Effect.runPromise(
        rpc.handlers![method]!(input, { error: (name: string, message: string) => ({ name, message }) }).pipe(
          Effect.match({ onSuccess: (value) => ({ ok: true, value }), onFailure: (error) => ({ ok: false, error }) }),
        ),
      ),
    /** Waits until `check` holds; the review runs in a detached fiber, so tests poll instead of awaiting it. */
    until: async (check: () => boolean | Promise<boolean>, ms = 3000) => {
      for (const start = Date.now(); Date.now() - start < ms; ) {
        if (await check()) return true
        await sleep(10)
      }
      return false
    },
    sleep,
    cleanup: async () => {
      await Effect.runPromise(Scope.close(scope, Exit.void))
      await rm(dir, { recursive: true, force: true })
    },
  }
}
