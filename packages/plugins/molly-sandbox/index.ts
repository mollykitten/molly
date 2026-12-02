import { Plugin } from "@opencode/plugin"
import { Schema } from "effect"
import { createEngine } from "./src/engine.js"
import { Sandbox } from "./src/rpc.js"

/**
 * molly-sandbox: runs shell commands under a macOS Seatbelt profile and classifies risky permission requests.
 * See docs/molly/sandbox.md. Configuration lives in `$MOLLY_HOME/sandbox/config.json` (default `~/.molly`).
 */
export default Plugin.define({
  id: "molly.sandbox",
  async setup(ctx) {
    const engine = createEngine({
      root: ctx.location.directory,
      classify: async (model, prompt, timeoutMs) => {
        const [providerID, ...rest] = model.split("/")
        const result = await withTimeout(
          ctx.experimental.generate.text({ prompt, model: { providerID, id: rest.join("/") } as never }),
          timeoutMs,
        )
        return result.text
      },
    })

    for (const warning of engine.startupWarnings()) console.warn(`[molly-sandbox] ${warning}`)

    await ctx.tool.hook("execute.before", (event) => {
      engine.toolBefore(event)
    })
    await ctx.tool.hook("execute.after", (event) => {
      engine.toolAfter(event)
    })
    await ctx.shell.hook("create.before", (invocation) => {
      engine.shellCreate(invocation)
    })
    await ctx.permission.hook("evaluate", (event) => engine.evaluate(event))

    await ctx.tool.transform((tools) => {
      tools.add({
        name: "sandbox_escape",
        options: { codemode: false },
        description:
          "Ask the user to let ONE shell command run once without the sandbox. Use it only after the sandbox blocked a command you genuinely need, and pass the exact command you will run next. The user decides; if approved, run that exact command again and it runs unsandboxed once.",
        input: Schema.Struct({
          command: Schema.String.annotate({ description: "The exact shell command you will run next" }),
          reason: Schema.String.annotate({ description: "Why the command needs to leave the sandbox" }),
        }),
        output: Schema.Struct({ approved: Schema.Boolean }),
        execute: async ({ command, reason }, context) => {
          if (!engine.escapeAllowed(context.agent)) {
            engine.log({ kind: "escape", effect: "refused", reason: "mode is not ask", resources: [command], sessionID: context.sessionID, agent: context.agent })
            return {
              output: { approved: false },
              content: "[molly-sandbox] This agent has no sandbox escape. Work inside the worktree or report the limit.",
            }
          }
          await ctx.permission.assert({
            sessionID: context.sessionID,
            agent: context.agent,
            action: "sandbox.escape",
            resources: [command],
            metadata: { reason },
          })
          engine.grantEscape(context.sessionID, command)
          engine.log({ kind: "escape", effect: "granted", reason, resources: [command], sessionID: context.sessionID, agent: context.agent })
          return {
            output: { approved: true },
            content: "Approved. Run exactly this command again: it will run once without the sandbox.",
          }
        },
      })
    })

    // Read only: the window shows how this session's shell commands run. Nothing here changes the mode. This goes last
    // and cannot fail the plugin: a host that refuses it must not take the hooks above down with it.
    try {
      await ctx.rpc.register(Sandbox.Definition, {
        status: async (input, call) => {
          try {
            const session = await ctx.session.get({ sessionID: input.sessionID })

            return engine.status(session.agent)
          } catch (error) {
            return call.error("notFound", String(error), {})
          }
        },
      })
    } catch (error) {
      console.warn(`[molly-sandbox] the status RPC is unavailable: ${String(error)}`)
    }
  },
})

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("classifier timed out")), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}
