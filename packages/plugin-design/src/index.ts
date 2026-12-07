import { Plugin } from "@opencode/plugin/effect"
import { Agent } from "@opencode/schema/agent"
import { Skill } from "@opencode/schema/skill"
import { AbsolutePath } from "@opencode/schema/schema"
import { Tool } from "@opencode/schema/tool"
import { Effect } from "effect"
import { dirname, isAbsolute, join, parse, relative } from "node:path"
import { createInstance } from "../canvas/plugin/instance.js"
import { Design } from "./rpc.js"
import { DesignSkill } from "./skill.js"
import { DesignTools } from "./tools.js"
import { DesignAgent } from "./agent.js"
import { Docs } from "./docs.js"
import { Assets } from "./assets.js"
import { DesignExport } from "./export.js"
import { exportBoards, exportErrors, exportHtml } from "../canvas/src/export.js"

/** Whether `file` is `dir` or lies under it, lexically. */
const inside = (dir: string, file: string) => {
  const rel = relative(dir, file)
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))
}
const parsedRoot = (path: string) => parse(path).root
const posix = (path: string) => path.replaceAll("\\", "/")
/** The tools that write: to the canvas folder, or (`design_export`) the file they save. */
const writes = (definition: DesignTools.Definition) =>
  definition.handler === "init" || definition.handler === "resolve" || definition.handler === "export"

const message = (error: unknown) => String((error as { message?: unknown } | undefined)?.message ?? error)

/** The text parts of a tool result's content, as a list the hook can append to. */
const parts = (result: { content?: unknown; output?: unknown }) => {
  if (Array.isArray(result.content)) return result.content as { type: "text"; text: string }[]
  const base = result.content ?? result.output
  if (base === undefined || base === null) return []
  return [{ type: "text" as const, text: typeof base === "string" ? base : JSON.stringify(base) }]
}

export default Plugin.define({
  id: "molly.design",
  effect: (ctx) =>
    Effect.gen(function* () {
      const directory = ctx.location.directory
      // Render jobs of `design_export`, waiting for a desktop window to take them.
      const renders = DesignExport.queue()
      const support = Assets.viewerAssets.support
      const rpc = yield* ctx.rpc
        .register(Design.Definition, {
          comments: () => Effect.sync(() => ({ items: instance.threads().items })),
          send: (input: { ids: readonly string[] }) =>
            Effect.promise(async () => {
              const notes = instance.notesFor(input.ids)
              if (notes.length === 0) return { queued: 0 }
              await emitNotes(notes)
              return { queued: notes.length }
            }).pipe(Effect.orDie),
          remove: (input: { id: string }) => Effect.sync(() => ({ removed: instance.removeComment(input.id) })),
          state: () =>
            Effect.promise(async (): Promise<Design.State> => {
              const target = await instance.viewerTarget()
              if (target) return { viewerUrl: target.url, root: target.root, demo: false }
              const demo = await instance.demoViewer()
              return { viewerUrl: demo.url, root: null, demo: true }
            }).pipe(Effect.orDie),
          export: (input: { boards?: readonly string[]; html?: boolean }) =>
            Effect.promise(async (): Promise<Design.ExportPlan> => {
              const target = await instance.viewerTarget()
              if (!target) return { title: "", boards: [], issues: ["There is no canvas in this project yet."] }
              try {
                const plan = exportBoards({ canvasDir: target.root, support, boards: input.boards })
                const viewer = input.html
                  ? exportHtml({ canvasDir: target.root, assets: Assets.viewerAssets }).html
                  : undefined
                return {
                  title: plan.title,
                  boards: plan.boards,
                  ...(viewer === undefined ? {} : { viewer }),
                  issues: [],
                }
              } catch (error) {
                return { title: "", boards: [], issues: exportErrors(error) }
              }
            }).pipe(Effect.orDie),
          job: (input: { requestID: string }) => Effect.sync(() => renders.take(input.requestID)),
          rendered: (input: {
            requestID: string
            data?: string
            scale?: number
            errors?: readonly string[]
            error?: string
          }) =>
            Effect.sync(() => {
              const { requestID, ...answer } = input
              return { accepted: renders.answer(requestID, answer) }
            }),
        })
        .pipe(Effect.orDie)

      /** The session that started each canvas, so a comment's chip goes where the agent works. */
      const sessions = new Map<string, string>()
      /** Tells the window to put these notes in the composer. */
      const emitNotes = (notes: readonly { id: string; label: string; subject: string; comment: string }[], root?: string) => {
        const sessionID = root ? sessions.get(root) : undefined
        return Effect.runPromise(
          rpc.events
            .emit("comments", {
              directory,
              ...(sessionID ? { sessionID } : {}),
              notes: notes.map((note) => ({ commentID: note.id, label: note.label, subject: note.subject, comment: note.comment })),
            })
            .pipe(Effect.ignore),
        )
      }
      const instance = createInstance({
        directory,
        assets: Assets.all(),
        log: (text: string) => void Effect.runFork(Effect.logWarning(`[molly-design] ${text}`)),
        // The viewer's "Send to agent" becomes note chips in the chat composer; the user sends them. The comments count as
        // sent when a prompt carrying them goes out (see the `prompt` hook below), not when the chips are attached.
        deliver: async (comments: unknown[], info: { canvasId: string; root: string; title: string }) => {
          const notes = instance.notes(comments, info)
          if (notes.length === 0) return { delivered: false, reason: "nothing the chat can take" }
          await emitNotes(notes, info.root)
          return { delivered: false, queued: true, reason: "added to the message in the chat" }
        },
        // The panel opens and re-points itself when the agent starts a canvas.
        onCanvas: (root: string, info: { sessionID?: string }) => {
          if (info.sessionID) sessions.set(root, info.sessionID)
          void Effect.runPromise(
            rpc.events
              .emit("opened", { directory, ...(info.sessionID ? { sessionID: info.sessionID } : {}) })
              .pipe(Effect.ignore),
          )
        },
      })
      yield* Effect.addFinalizer(() => Effect.promise(() => instance.dispose()).pipe(Effect.ignore))

      /**
       * Asks the permission system before a tool touches a canvas folder, the way the file tools do: `edit` for what
       * writes, `read` for what reads, and `external_directory` first when the folder is outside the project.
       */
      const authorize = (definition: DesignTools.Definition, root: string, context: Tool.Context) =>
        Effect.gen(function* () {
          const project = ctx.location.project.directory
          const outside =
            !inside(directory, root) && (project === parsedRoot(project) || !inside(project, root))
          const invocation = {
            sessionID: context.sessionID,
            agent: context.agent,
            source: { type: "tool" as const, messageID: context.messageID, id: context.id },
            metadata: { input: { root } },
          }
          // The file each tool reads or writes under the canvas folder, so a rule such as `.molly/design/**` matches it.
          // `design_export` only reads the canvas; the file it writes is asked for on its own (`authorizeFile`).
          const file = join(root, definition.handler === "resolve" ? ".state/comments.json" : "canvas.json")
          const action = writes(definition) && definition.handler !== "export" ? "edit" : "read"
          if (outside)
            yield* ctx.permission.assert({
              ...invocation,
              action: "external_directory",
              resources: [posix(join(root, "*"))],
              save: [],
            })
          const resource = outside ? posix(file) : posix(relative(directory, file))
          yield* ctx.permission.assert({ ...invocation, action, resources: [resource], save: outside ? [] : [resource] })
        })

      /** Asks for `edit` on a file a tool writes, and `external_directory` first when it is outside the project. */
      const authorizeFile = (file: string, context: Tool.Context) =>
        Effect.gen(function* () {
          const project = ctx.location.project.directory
          const outside = !inside(directory, file) && (project === parsedRoot(project) || !inside(project, file))
          const invocation = {
            sessionID: context.sessionID,
            agent: context.agent,
            source: { type: "tool" as const, messageID: context.messageID, id: context.id },
            metadata: { input: { path: file } },
          }
          if (outside)
            yield* ctx.permission.assert({
              ...invocation,
              action: "external_directory",
              resources: [posix(join(dirname(file), "*"))],
              save: [],
            })
          const resource = outside ? posix(file) : posix(relative(directory, file))
          yield* ctx.permission.assert({
            ...invocation,
            action: "edit",
            resources: [resource],
            save: outside ? [] : [resource],
          })
        })

      /** `design_export`: renders an artboard through a desktop window, after the permission for the file it writes. */
      const exportTool = (args: Record<string, unknown>, root: string, context: Tool.Context) =>
        Effect.gen(function* () {
          const asked = DesignExport.prepare({ args, root, directory, support })
          if (typeof asked === "string") return { content: asked }
          yield* authorizeFile(asked.file, context)
          // A link among the folders on the way sends the file elsewhere: that place is asked for too, and written.
          // A project folder that is itself reached through a link (`/var` is `/private/var`) is not a detour.
          const [real, home] = yield* Effect.promise(() =>
            Promise.all([DesignExport.realTarget(asked.file), DesignExport.realTarget(join(directory, "x"))]),
          )
          const realDirectory = dirname(home)
          const seen = inside(realDirectory, real) ? join(directory, relative(realDirectory, real)) : real
          if (seen !== asked.file) yield* authorizeFile(seen, context)
          const prepared = { ...asked, file: real }
          // The signal ends a cancelled call's job, so a window that takes it late gets null.
          return yield* Effect.promise(async (signal) => {
            const outcome = await renders.request(
              prepared.job,
              (requestID) =>
                Effect.runPromise(
                  rpc.events
                    .emit("render", {
                      directory,
                      requestID,
                      ...(context.sessionID ? { sessionID: context.sessionID } : {}),
                    })
                    .pipe(Effect.ignore),
                ),
              signal,
            )
            return { content: await DesignExport.complete(prepared, outcome, realDirectory) }
          })
        })

      yield* ctx.tool.transform((editor) => {
        for (const definition of DesignTools.list) {
          editor.add({
            name: definition.name,
            description: definition.description,
            input: definition.input,
            // Listed as native tools, so every model can call them directly. `permission` hides the tool from an agent
            // that may not edit (or read) at all.
            options: { codemode: false, permission: writes(definition) ? "edit" : "read" },
            execute: (input: unknown, context) =>
              Effect.gen(function* () {
                const args = (input ?? {}) as Record<string, unknown>
                const handler = definition.handler
                if (handler === "reference") return { content: Docs.read(String(args.name)) }
                const root = yield* Effect.try({
                  try: () => instance.rootPath(args),
                  catch: (error) => error,
                }).pipe(Effect.option)
                // A root the tool would refuse anyway is answered by the tool, with its own sentence.
                if (root._tag === "Some") yield* authorize(definition, root.value, context)
                if (handler === "export") {
                  if (root._tag === "None") {
                    // The sentence `rootPath` throws, the same one the other design tools answer with.
                    const refusal = Effect.try({ try: () => instance.rootPath(args), catch: (error) => error }).pipe(
                      Effect.flip,
                      Effect.option,
                    )
                    const error = yield* refusal
                    return { content: `ERROR ${error._tag === "Some" ? message(error.value) : "no canvas folder"}` }
                  }
                  return yield* exportTool(args, root.value, context)
                }
                return yield* Effect.promise(async () => {
                  try {
                    return { content: await instance.handlers[handler](args, context) }
                  } catch (error) {
                    return { content: `ERROR ${message(error)}` }
                  }
                })
              }),
          })
        }
      })

      // A prompt that carries a comment's note block is the moment the comment counts as sent.
      yield* ctx.session.hook("prompt", (event) =>
        Effect.sync(() => void instance.markSentFromPrompt(event.prompt.text)).pipe(Effect.ignore),
      )

      // After a write or edit that touched a canvas file, append the check result to the tool's output.
      yield* ctx.tool.hook("execute.after", (event) =>
        Effect.sync(() => {
          if (event.status !== "completed") return
          const summary = instance.afterTool(event.tool, event.input)
          if (!summary) return
          event.result = { ...event.result, content: [...parts(event.result), { type: "text", text: `\n${summary}` }] }
        }),
      )

      yield* ctx.skill.transform((editor) => {
        editor.add(
          Skill.Info.make({
            id: Skill.ID.make(DesignSkill.id),
            name: Skill.Name.make(DesignSkill.name),
            description: DesignSkill.description,
            path: AbsolutePath.make(`skill://${DesignSkill.id}/SKILL.md`),
            content: DesignSkill.content,
          }),
        )
      })
    }),
})

/**
 * The `design` agent: a primary agent that works only on the canvas. Its instructions are added to the base prompt (an
 * `instructions` text, not a `system` prompt), and it is registered before the config agent plugin so `agents.design` in
 * config can still change it.
 */
export const agent = Plugin.define({
  id: "molly.design.agent",
  effect: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.agent.transform((editor) => {
        editor.update(DesignAgent.id, (item) => {
          item.name = Agent.Name.make(DesignAgent.name)
          item.description = DesignAgent.description
          item.mode = "primary"
          item.color = DesignAgent.color
          item.instructions = DesignAgent.instructions
          // The agent's rules replace the generic defaults of a new agent; a user's rules are appended after them by the
          // config plugin (see `agentGuard`).
          item.permissions.splice(0, item.permissions.length, ...DesignAgent.permissions)
        })
        // Receives only the global permissions the config plugin appends to every agent, so the guard can tell them from
        // the agent's own rules. It is removed there and never reaches a session.
        editor.update(DesignAgent.PROBE, (item) => {
          item.mode = "subagent"
          item.hidden = true
          item.permissions.splice(0, item.permissions.length)
        })
      })
    }),
})

/** After the config agent plugin: puts the agent's rules back after any global `allow`, so "only the canvas" stays true. */
export const agentGuard = Plugin.define({
  id: "molly.design.agent.guard",
  effect: (ctx) =>
    Effect.gen(function* () {
      yield* ctx.agent.transform((editor) => {
        const global = editor.get(DesignAgent.PROBE)?.permissions ?? []
        const current = editor.get(DesignAgent.id)
        if (current) {
          const hardened = DesignAgent.harden({ role: DesignAgent.permissions, current: current.permissions, global })
          editor.update(DesignAgent.id, (item) => item.permissions.splice(0, item.permissions.length, ...hardened.permissions))
        }
        editor.remove(DesignAgent.PROBE)
      })
    }),
})
