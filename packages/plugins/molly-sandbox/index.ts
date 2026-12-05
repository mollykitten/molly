import { Plugin } from "@opencode/plugin"
import { Schema } from "effect"
import { reviewerModel, readSlots } from "./src/auto-model.js"
import { createEngine, PLAN_APPROVE } from "./src/engine.js"
import { buildHistory } from "./src/reviewer.js"
import { Sandbox } from "./src/rpc.js"
import { writeSessionMode } from "./src/session-mode.js"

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
      reviewer: async ({ sessionID, model, prompt, timeoutMs, signal }) => {
        const session = await ctx.session.get({ sessionID: sessionID as never })
        const available = new Set<string>(
          ((await ctx.model.list()).data as ReadonlyArray<{ providerID: string; id: string }>).map((item) => `${item.providerID}/${item.id}`),
        )
        const chosen = reviewerModel({
          configured: model,
          slots: readSlots(),
          available,
          session: session.model ? `${session.model.providerID}/${session.model.id}` : undefined,
        })
        if (!chosen) throw new Error("no model for the Auto reviewer")
        const [providerID, ...rest] = chosen.split("/")
        const result = await withTimeout(
          ctx.experimental.generate.text({ prompt, model: { providerID, id: rest.join("/") } as never }, { signal } as never),
          timeoutMs,
        )
        return result.text
      },
      parent: async (sessionID) => {
        const session = await ctx.session.get({ sessionID: sessionID as never })
        if (session.parentID) return session.parentID as string
        // A sub-session the user can answer on (PR #39) is a root session with a marker in its metadata that names its parent; the
        // marker counts only when it names this very session, as the sub-sessions plugin writes it.
        const marker = (session.metadata as Record<string, any> | undefined)?.["molly.subsession"]
        return marker && marker.sessionID === sessionID && typeof marker.parentID === "string" ? (marker.parentID as string) : undefined
      },
      history: async (sessionID) => {
        // A subagent's user is the session that started it: its typed messages come from the root session.
        let root = sessionID
        for (let depth = 0; depth < 4; depth++) {
          const parent = (await ctx.session.get({ sessionID: root as never })).parentID as string | undefined
          if (!parent) break
          root = parent
        }
        const own = (await ctx.session.context({ sessionID: sessionID as never })) as ReadonlyArray<Record<string, any>>
        const top = root === sessionID ? own : ((await ctx.session.context({ sessionID: root as never })) as ReadonlyArray<Record<string, any>>)
        return buildHistory({ own, root: top, isSubagent: root !== sessionID })
      },
      note: (sessionID, text, metadata) => {
        // Not awaited, and a failure is not the decision's problem: the line is for the person reading the transcript.
        void Promise.resolve(
          ctx.session.synthetic({ sessionID: sessionID as never, text, description: text, metadata, resume: false } as never),
        ).catch(() => {})
      },
    })

    for (const warning of engine.startupWarnings()) console.warn(`[molly-sandbox] ${warning}`)

    await ctx.tool.hook("execute.before", async (event) => {
      await engine.toolBefore(event)
    })
    await ctx.tool.hook("execute.after", (event) => {
      engine.toolAfter(event)
    })
    await ctx.shell.hook("create.before", (invocation) => {
      engine.shellCreate(invocation)
    })
    await ctx.permission.hook("evaluate", (event) => engine.evaluate(event as never))

    await ctx.tool.transform((tools) => {
      tools.add({
        name: "submit_plan",
        options: { codemode: false },
        description:
          "Plan mode only: show the user your plan for approval. In Plan mode you may only read and explore; when you know what to do, write the plan (what you will change, in which files, in what order, how you will check it) and call this. The user approves it, sends it back with comments, or declines. Until it is approved no change is allowed. Do not call it outside Plan mode.",
        input: Schema.Struct({
          plan: Schema.String.annotate({ description: "The plan, in Markdown: steps, files, and how it will be verified" }),
        }),
        output: Schema.Struct({ approved: Schema.Boolean }),
        execute: async ({ plan }, context) => {
          const before = await engine.permissionMode(context.sessionID)
          if (before !== "plan") {
            return {
              output: { approved: false },
              content: "[molly-sandbox] This session is not in Plan mode, so there is no plan to approve. Carry on with the work.",
            }
          }
          // The request is the user's card: Approve and accept edits, Approve (manual), Keep planning. The window changes the
          // session's mode first and then answers it; a send-back arrives here as the user's feedback.
          try {
            await ctx.permission.assert({
              sessionID: context.sessionID,
              agent: context.agent,
              action: PLAN_APPROVE,
              resources: ["plan"],
              metadata: { plan },
            })
          } catch (error) {
            // Kept planning (with the user's comments) or declined: a line in the transcript, and the agent hears why.
            const why = error instanceof Error ? error.message.replace(/\s+/g, " ").slice(0, 300) : ""
            engine.log({ kind: "permission", effect: "deny", reason: "The user sent the plan back.", rule: "mode:plan", action: PLAN_APPROVE, sessionID: context.sessionID, agent: context.agent, source: "mode" })
            void Promise.resolve(
              ctx.session.synthetic({
                sessionID: context.sessionID as never,
                text: why ? `Plan sent back: ${why}` : "Plan sent back",
                description: why ? `Plan sent back: ${why}` : "Plan sent back",
                metadata: { source: "molly.permission", kind: "plan", decision: "deny" },
                resume: false,
              } as never),
            ).catch(() => {})
            throw error
          }
          const after = await engine.permissionMode(context.sessionID)
          engine.log({ kind: "permission", effect: "allow", reason: `The user approved the plan; the session is now in ${after}.`, rule: "mode:plan", action: PLAN_APPROVE, sessionID: context.sessionID, agent: context.agent, source: "mode" })
          void Promise.resolve(
            ctx.session.synthetic({
              sessionID: context.sessionID as never,
              text: `Plan approved: ${MODE_LABEL[after] ?? after}`,
              description: `Plan approved: ${MODE_LABEL[after] ?? after}`,
              metadata: { source: "molly.permission", kind: "plan", decision: "allow", mode: after },
              resume: false,
            } as never),
          ).catch(() => {})
          if (after === "plan")
            return {
              output: { approved: false },
              content: "[molly-sandbox] The plan was approved, but the session is still in Plan mode, so changes are still refused. Tell the user the mode could not be changed and wait.",
            }
          return {
            output: { approved: true },
            content: `The user approved the plan. The session is now in ${MODE_LABEL[after] ?? after} mode. Carry out the plan; if it has several steps, record them first with update_plan.`,
          }
        },
      })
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

    // The window shows how this session's shell commands run and sets its permission mode (the one write here, see rpc.ts).
    // This goes last and cannot fail the plugin: a host that refuses it must not take the hooks above down with it.
    try {
      await ctx.rpc.register(Sandbox.Definition, {
        status: async (input, call) => {
          try {
            const session = await ctx.session.get({ sessionID: input.sessionID })

            return { ...engine.status(session.agent), permissionMode: await engine.permissionMode(input.sessionID) }
          } catch (error) {
            return call.error("notFound", String(error), {})
          }
        },
        setPermissionMode: async (input, call) => {
          try {
            await ctx.session.get({ sessionID: input.sessionID as never })
          } catch (error) {
            return call.error("notFound", String(error), {})
          }
          try {
            writeSessionMode({ sessionID: input.sessionID, mode: input.mode })
          } catch (error) {
            return call.error("invalid", String(error), {})
          }
          engine.log({ kind: "permission", effect: "mode", reason: `The user set this session to ${input.mode}.`, rule: "mode:set", sessionID: input.sessionID, source: "mode" })
          return { permissionMode: input.mode }
        },
      })
    } catch (error) {
      console.warn(`[molly-sandbox] the status RPC is unavailable: ${String(error)}`)
    }
  },
})

const MODE_LABEL: Record<string, string> = { manual: "Manual", acceptEdits: "Accept edits", plan: "Plan", auto: "Auto", bypass: "Bypass permissions" }

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("classifier timed out")), ms)
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}
