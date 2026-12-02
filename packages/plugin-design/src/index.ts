import { Plugin } from "@opencode/plugin/effect"
import { Skill } from "@opencode/schema/skill"
import { AbsolutePath } from "@opencode/schema/schema"
import { Effect } from "effect"
import { createInstance } from "../canvas/plugin/instance.js"
import { Design } from "./rpc.js"
import { DesignSkill } from "./skill.js"
import { DesignTools } from "./tools.js"
import { Docs } from "./docs.js"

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
      const rpc = yield* ctx.rpc
        .register(Design.Definition, {
          state: () =>
            Effect.promise(async (): Promise<Design.State> => {
              const target = await instance.viewerTarget()
              if (target) return { viewerUrl: target.url, root: target.root, demo: false }
              const demo = await instance.demoViewer()
              return { viewerUrl: demo.url, root: null, demo: true }
            }).pipe(Effect.orDie),
        })
        .pipe(Effect.orDie)

      const instance = createInstance({
        directory,
        log: (text: string) => console.warn(`[molly-design] ${text}`),
        // The panel opens and re-points itself when the agent starts a canvas.
        onCanvas: (_root: string, info: { sessionID?: string }) => {
          void Effect.runPromise(
            rpc.events
              .emit("opened", { directory, ...(info.sessionID ? { sessionID: info.sessionID } : {}) })
              .pipe(Effect.ignore),
          )
        },
      })
      yield* Effect.addFinalizer(() => Effect.promise(() => instance.dispose()).pipe(Effect.ignore))

      yield* ctx.tool.transform((editor) => {
        for (const definition of DesignTools.list) {
          editor.add({
            name: definition.name,
            description: definition.description,
            input: definition.input,
            // Listed as native tools, so every model can call them directly.
            options: { codemode: false },
            execute: (input: unknown, context) =>
              Effect.promise(async () => {
                try {
                  const args = (input ?? {}) as Record<string, unknown>
                  if (definition.handler === "reference") return { content: Docs.read(String(args.name)) }
                  return { content: await instance.handlers[definition.handler](args, context) }
                } catch (error) {
                  return { content: `ERROR ${message(error)}` }
                }
              }),
          })
        }
      })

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
