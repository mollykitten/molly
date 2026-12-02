export * as MollyLearn from "./plugin.js"

import { Model } from "@opencode/schema/model"
import { AbsolutePath } from "@opencode/schema/schema"
import type { Session } from "@opencode/schema/session"
import type { SessionMessage } from "@opencode/schema/session-message"
import { Skill } from "@opencode/schema/skill"
import { Tool } from "@opencode/schema/tool"
import { Plugin } from "@opencode/plugin/effect"
import { Cause, Effect, Schema } from "effect"
import { stat } from "node:fs/promises"
import { Engine } from "./engine.js"
import { Home } from "./home.js"
import { Ledger } from "./ledger.js"
import { Lint } from "./lint.js"
import { Review } from "./review.js"
import { Learn } from "./rpc.js"
import { Scan } from "./scan.js"
import { Trust } from "./trust.js"
import { View } from "./view.js"

export const ID = "molly.learn"

const fail = (message: string) => new Tool.Error({ message })
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)
const SESSIONS_TRACKED = 200
const OUTPUT_RESERVE_TOKENS = 4_000

const ProposeInput = Schema.Struct({
  kind: Schema.Literals(["create", "patch"]).annotate({
    description: '"create" a new class-level skill, or "patch" an existing learned skill.',
  }),
  name: Schema.String.annotate({ description: "Skill name: lowercase-hyphen, a class of task, never one incident." }),
  description: Schema.optionalKey(Schema.String).annotate({
    description: "One line, at most 100 characters, saying when to use the skill. Required for create.",
  }),
  body: Schema.optionalKey(Schema.String).annotate({ description: "The skill's markdown body. Required for create." }),
  find: Schema.optionalKey(Schema.String).annotate({
    description: "For patch: an exact, unique excerpt of the skill's current text to replace.",
  }),
  replace: Schema.optionalKey(Schema.String).annotate({ description: "For patch: the replacement text." }),
  why: Schema.String.annotate({
    description: "The general lesson and what in this conversation showed it. No quotes of chat, no dates or ticket numbers.",
  }),
})

const LearnInput = Schema.Struct({
  action: Schema.Literals(["remember", "forget"]).annotate({
    description: '"remember" saves or extends a skill; "forget" deletes a learned skill.',
  }),
  name: Schema.String.annotate({ description: "Skill name: lowercase-hyphen, a class of task." }),
  quote: Schema.String.annotate({
    description: "The user's own words asking for this, copied exactly from one of their messages in this session.",
  }),
  description: Schema.optionalKey(Schema.String).annotate({ description: "One line, at most 100 characters. Required to create." }),
  body: Schema.optionalKey(Schema.String).annotate({ description: "Markdown body. Required to create." }),
  find: Schema.optionalKey(Schema.String).annotate({ description: "To extend an existing skill: exact unique excerpt to replace." }),
  replace: Schema.optionalKey(Schema.String).annotate({ description: "To extend an existing skill: the replacement text." }),
})

const PROPOSE_DESCRIPTION = [
  "Propose a lesson to keep as a reusable skill for this user. This never changes anything by itself: the proposal waits in an inbox until the user approves it with /learn.",
  "Use it when the user corrected your style, format or workflow in a way that applies to future tasks of the same kind, or a non-trivial technique was worked out. Prefer patching an existing learned skill over creating one, and load that skill with the skill tool first.",
  "Write a lesson, not a log: one general rule plus why, no dates, ticket numbers or quoted chat. Do not propose environment failures, claims that a tool is broken, one-off narratives, or anything about the user's character.",
].join("\n")

const LEARN_DESCRIPTION = [
  'Act on an explicit request from the user to remember or forget how to do a kind of task, for example "remember to always …" or "forget that rule". Pass the user\'s own words, copied from their latest message, in `quote`.',
  "The session itself decides whether it takes effect at once (with an undo) or waits for the user's approval; you cannot influence that, and the result says which happened. If it only staged the change, tell the user to review it with /learn.",
  "Only call it when the user's latest message asks for it. For lessons you worked out yourself use propose instead. Never use it for facts about the user.",
].join("\n")

const HELP = `/learn            review this session and stage candidates
/learn list [state]       list candidates (default: staged)
/learn show <id>          show a candidate with its diff and checks
/learn approve <id|all>   apply a candidate (all: snapshot first)
/learn reject <id>        discard a candidate
/learn history [n]        recent ledger entries
/learn rollback <entry>   undo one ledger entry
/learn skills             list learned skills and their flags
/learn pin|unpin|lock|unlock <skill>
/learn forget <skill>     delete a learned skill (undo with rollback)
/learn restore <snapshot> put the skill tree back as a snapshot saw it`

export function make(options: { home?: Home.Info; env?: Record<string, string | undefined> } = {}) {
  return Plugin.define({
    id: ID,
    effect: Effect.fn("MollyLearn")(function* (ctx) {
      const env = options.env ?? process.env
      const resolved = yield* Effect.try({ try: () => options.home ?? Home.resolve(env), catch: (error) => error as Error }).pipe(
        Effect.catch((error) => Effect.as(Effect.logWarning(`molly-learn is off: ${error.message}`), undefined)),
      )
      // A MOLLY_HOME that cannot name one stable directory switches the plugin off; nothing is written anywhere.
      if (!resolved) return
      const home = resolved
      const run = <A>(label: string, work: () => Promise<A>) =>
        Effect.tryPromise({ try: work, catch: (error) => (error instanceof Error ? error : new Error(`${label} failed`)) })

      // Finish any write that crashed between its ledger entry and its file.
      yield* run("recovery", () => Ledger.recover(home)).pipe(
        Effect.tap((result) =>
          result.repaired.length + result.drift.length === 0
            ? Effect.void
            : Effect.logWarning("molly-learn recovery", { repaired: result.repaired.map((entry) => entry.id), drift: result.drift }),
        ),
        Effect.ignore,
      )
      // Staged candidates expire after 30 days and long-decided ones are dropped; the ledger itself is never pruned.
      yield* run("sweep", () => Engine.sweep(home)).pipe(Effect.ignore)

      // --- catalog: approved skills start working with the next session ---------------------------------------------
      const load = () =>
        Engine.skills(home).then((files) =>
          files.map((file) =>
            Skill.Info.make({
              id: Skill.ID.make(file.name),
              name: Skill.Name.make(file.name),
              description: file.description,
              path: AbsolutePath.make(file.path),
              content: file.body,
            }),
          ),
        )
      // The ledger grows with every approval, rollback and restore, from this process or another, so its size and mtime
      // say whether anything changed since the catalog was last built.
      const stamp = () =>
        stat(Home.ledger(home)).then(
          (info) => `${info.size}:${info.mtimeMs}`,
          () => "none",
        )
      // The stamp is taken before the load, so a write that lands in between shows up as a change next time.
      let servedStamp = yield* run("stamp", stamp).pipe(Effect.orElseSucceed(() => "none"))
      let served = yield* run("catalog", load).pipe(Effect.orElseSucceed(() => [] as Skill.Info[]))
      const seen = new Set<string>()

      yield* ctx.skill.transform((editor) => {
        for (const skill of served) editor.add(skill)
      })
      // The first prompt of a session we have not seen publishes whatever was approved since the catalog was built.
      yield* ctx.session.hook("prompt", (event) =>
        Effect.gen(function* () {
          if (seen.has(event.sessionID)) return
          seen.add(event.sessionID)
          if (seen.size > SESSIONS_TRACKED) seen.delete(seen.values().next().value!)
          // A subagent child is not a new conversation; wait for a root session.
          if ((yield* ctx.session.get({ sessionID: event.sessionID })).parentID) return
          const now = yield* run("stamp", stamp)
          if (now === servedStamp) return
          served = yield* run("catalog", load)
          servedStamp = now
          yield* ctx.skill.reload()
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("molly-learn catalog refresh failed", { cause }))),
      )

      // --- which sessions may teach ---------------------------------------------------------------------------------
      const viewed = new Map<string, Set<string>>()
      yield* ctx.tool.hook("execute.after", (event) => {
        if (event.tool !== "skill" || event.status !== "completed") return Effect.void
        const id = (event.input as { id?: unknown }).id
        if (typeof id === "string") {
          viewed.set(event.sessionID, (viewed.get(event.sessionID) ?? new Set()).add(id))
          if (viewed.size > SESSIONS_TRACKED) viewed.delete(viewed.keys().next().value!)
        }
        return Effect.void
      })

      const allowed = Effect.fnUntraced(function* (sessionID: Session.ID) {
        const session = yield* ctx.session.get({ sessionID })
        if (session.parentID) return "Subagent sessions do not learn."
        const loaded = yield* run("config", () => Engine.config(home)).pipe(
          Effect.map((value) => ({ value, problem: undefined as string | undefined })),
          // A config that exists but cannot be read may hold privacy settings, so learning stops until it is fixed.
          Effect.catch((error) => Effect.succeed({ value: undefined, problem: error.message })),
        )
        if (loaded.problem !== undefined || !loaded.value) return `Learning is off: ${loaded.problem}`
        if (!Engine.learnable(loaded.value, session.location.directory)) return "Learning is switched off for this project."
        return undefined
      })

      // --- tools ----------------------------------------------------------------------------------------------------
      yield* ctx.tool.transform((editor) => {
        editor.namespace({
          name: "molly.learn",
          description: "Tools for keeping lessons as reusable skills: propose one for the user to review, or apply an explicit remember or forget request.",
        })
        editor.add({
          name: "propose",
          description: PROPOSE_DESCRIPTION,
          input: ProposeInput,
          options: { namespace: "molly.learn" },
          execute: (input, context) =>
            Effect.gen(function* () {
              const refusal = yield* allowed(context.sessionID).pipe(Effect.mapError((error) => fail(String(error))))
              if (refusal) return yield* fail(refusal)
              const parsed = toInput(input.kind, input)
              if ("reason" in parsed) return yield* fail(parsed.reason)
              if (parsed.kind === "skill_patch" && !viewed.get(context.sessionID)?.has(parsed.name))
                return yield* fail(`Load skill \`${parsed.name}\` with the skill tool in this session before proposing a patch to it.`)
              const staged = yield* run("stage", () =>
                Engine.stage(home, parsed, {
                  why: input.why,
                  evidence: [{ sessionID: context.sessionID, messageID: context.messageID, why: input.why }],
                  source: "propose-tool",
                }),
              ).pipe(Effect.mapError((error) => fail(error.message)))
              if (!staged.ok) return yield* fail(staged.reason)
              return {
                content: `Staged candidate ${staged.candidate.id} for the user to review with /learn. Nothing was changed.${warnings(staged.candidate)}`,
              }
            }),
        })

        editor.add({
          name: "learn",
          description: LEARN_DESCRIPTION,
          input: LearnInput,
          // Pinned so the model sees it when the user says "remember …" without having to search for it.
          options: { namespace: "molly.learn", codemode: { pinned: true } },
          execute: (input, context) =>
            Effect.gen(function* () {
              const refusal = yield* allowed(context.sessionID).pipe(Effect.mapError((error) => fail(String(error))))
              if (refusal) return yield* fail(refusal)
              if (!Home.SKILL_NAME.test(input.name) || input.name.length > Lint.NAME_MAX)
                return yield* fail(`Skill name must be lowercase-hyphen, at most ${Lint.NAME_MAX} characters.`)
              // Nothing the model passes is trusted: the session decides whether this is the user's own request.
              const messages = yield* ctx.session.context({ sessionID: context.sessionID }).pipe(Effect.mapError((e) => fail(String(e))))
              const own = yield* run("skills", () => Engine.skills(home)).pipe(Effect.mapError((e) => fail(e.message)))
              const verdict = Trust.explicit(
                messages,
                {
                  action: input.action,
                  quote: input.quote,
                  skill: input.action === "forget" ? input.name : undefined,
                  arguments: [input.name, input.description, input.body, input.find, input.replace].filter((value): value is string => typeof value === "string"),
                },
                { messageID: context.messageID, codemode: context.codemode === true },
                new Set(own.map((skill) => skill.name)),
              )

              if (input.action === "forget") {
                if (!verdict.ok)
                  return yield* fail(`Not applied: ${verdict.reason}. The user can delete it themselves with \`/learn forget ${input.name}\`.`)
                const entry = yield* run("forget", () => Engine.forget(home, input.name, "agent")).pipe(Effect.mapError((e) => fail(e.message)))
                return { content: `Forgot skill \`${input.name}\`. To undo: /learn rollback ${entry.id}` }
              }

              const existing = yield* run("read", () => Home.readText(Home.skillFile(home, input.name))).pipe(Effect.mapError((e) => fail(e.message)))
              const parsed = toInput(existing === undefined ? "create" : "patch", input)
              if ("reason" in parsed) return yield* fail(parsed.reason)
              const risk = Scan.risky(parsed.kind === "skill_create" ? `${parsed.description}\n${parsed.body}` : `${parsed.replace}\n${parsed.description ?? ""}`)
              const evidence = [{ sessionID: context.sessionID, messageID: context.messageID, why: "explicit request from the user" }]

              if (verdict.ok && risk.length === 0) {
                const done = yield* run("remember", () =>
                  Engine.remember(home, parsed, { why: `The user asked for it: ${clip(input.quote, 200)}`, evidence }),
                ).pipe(Effect.mapError((e) => fail(e.message)))
                if (!done.ok) return yield* fail(done.reason)
                return {
                  content: `Saved skill \`${input.name}\`. It starts working with the next session. To undo: /learn rollback ${done.entry.id}${warnings(done.candidate)}`,
                }
              }

              // Anything the session cannot confirm waits for the user, exactly like a proposal.
              const why = verdict.ok
                ? `The assistant reports an explicit request; the content looks risky (${risk.join(", ")}), so it was not applied at once.`
                : `The assistant reports an explicit request that could not be verified (${verdict.reason}).`
              const staged = yield* run("stage", () => Engine.stage(home, parsed, { why, evidence, source: "propose-tool" })).pipe(
                Effect.mapError((e) => fail(e.message)),
              )
              if (!staged.ok) return yield* fail(staged.reason)
              return {
                content: `NOT applied. Staged candidate ${staged.candidate.id} instead (${verdict.ok ? "risky content" : verdict.reason}). Tell the user to read it with /learn show ${staged.candidate.id} and approve it with /learn approve ${staged.candidate.id}.${warnings(staged.candidate)}`,
              }
            }),
        })
      })

      // --- /learn ---------------------------------------------------------------------------------------------------
      const say = (sessionID: Session.ID, delivery: "steer" | "queue", text: string, label: string) =>
        ctx.session.synthetic({
          sessionID,
          // Candidate text is model-written; keep it from closing the wrapper and posing as the user's words.
          text: `The user ran a molly-learn command. Show them the result below as it is, without commentary, and do nothing else.\n\n<result>\n${text.replace(/<(\/?)result/gi, "‹$1result")}\n</result>`,
          description: label,
          delivery,
          metadata: { source: "molly-learn" },
        })

      const review = Effect.fnUntraced(function* (sessionID: Session.ID) {
        const refusal = yield* allowed(sessionID)
        if (refusal) return refusal
        yield* run("sweep", () => Engine.sweep(home)).pipe(Effect.ignore)
        const messages = (yield* ctx.session.context({ sessionID })).flatMap((message): Review.Message[] => {
          if (message.type === "user") return [{ id: message.id, role: "user", text: message.text }]
          if (message.type !== "assistant") return []
          const text = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")
          return text ? [{ id: message.id, role: "assistant", text }] : []
        })
        if (!messages.some((message) => message.role === "user")) return "Nothing to review yet."
        const conversation = Review.digest(messages)
        const prompt = Review.prompt({ conversation, skills: yield* run("skills", () => Engine.skills(home)) })
        // Parse the model reference before any budget is spent: a malformed MOLLY_LEARN_MODEL is a setting, not a crash.
        const requested = env.MOLLY_LEARN_MODEL?.trim()
        let model: Model.Ref | undefined
        if (requested) {
          try {
            model = Model.Ref.parse(requested)
          } catch {
            return `MOLLY_LEARN_MODEL=${JSON.stringify(requested)} is not a valid provider/model reference.`
          }
        }
        const tokens = Engine.estimateTokens(prompt) + OUTPUT_RESERVE_TOKENS
        const budget = yield* run("budget", () => Engine.spend(home, tokens, Engine.dailyLimit(env.MOLLY_LEARN_DAILY_TOKENS)))
        if (!budget.ok) return `Daily learning budget used (${budget.used}/${budget.limit} tokens). It resets tomorrow.`
        const answer = yield* ctx.experimental.generate.text({ prompt, model }).pipe(
          // A failed request produced nothing, so its tokens go back into the day's budget.
          Effect.tapCause(() => run("refund", () => Engine.refund(home, tokens)).pipe(Effect.ignore)),
        )
        const known = new Set(messages.filter((message) => message.role === "user").map((message) => message.id))
        const proposals = Review.parse(answer.text)
        if (proposals.length === 0) return "Nothing worth keeping from this session."

        const lines = yield* Effect.forEach(proposals, (proposal) =>
          Effect.gen(function* () {
            const cited = proposal.evidence.filter((id) => known.has(id))
            // A lesson needs a pointer to something the user said; assistant-only or invented evidence is dropped.
            if (cited.length === 0) return `- dropped ${proposal.input.name}: no evidence from a user message`
            const staged = yield* run("stage", () =>
              Engine.stage(home, proposal.input, {
                why: proposal.why,
                evidence: cited.map((messageID) => ({ sessionID, messageID, why: proposal.why })),
                source: "review",
              }),
            )
            return staged.ok
              ? `- ${staged.candidate.id}  ${staged.candidate.kind === "skill_create" ? "new skill" : "patch"} \`${staged.candidate.name}\`: ${proposal.why}${warnings(staged.candidate)}`
              : `- dropped ${proposal.input.name}: ${staged.reason}`
          }),
        )
        return `Reviewed this session.\n${lines.join("\n")}\n\n/learn show <id> to read one, /learn approve <id> to apply it, /learn reject <id> to discard it.`
      })

      const command = Effect.fnUntraced(function* (sessionID: Session.ID, text: string) {
        const [verb = "", arg = "", ...rest] = text.trim().split(/\s+/)
        switch (verb.toLowerCase()) {
          case "":
          case "review":
            return yield* review(sessionID)
          case "help":
            return HELP
          case "list": {
            const state = (arg || "staged") as Engine.State
            const items = yield* run("list", () => Engine.list(home, state))
            return items.length === 0
              ? `No ${state} candidates.`
              : items.map((item) => `${item.id}  ${item.kind === "skill_create" ? "new" : "patch"} ${item.name}  [${item.state}]  ${item.source === "review" ? "" : `(from the assistant) `}${item.checks.scan.length ? `[risky: ${item.checks.scan.join(", ")}] ` : ""}${item.why}`).join("\n")
          }
          case "show": {
            const item = yield* run("get", () => Engine.get(home, arg))
            if (!item) return `No candidate ${arg}.`
            const diff = yield* run("diff", () => Engine.diff(home, item))
            return [
              `${item.id}  ${item.kind}  ${item.name}  [${item.state}]  source: ${item.source}`,
              `why: ${item.why}`,
              `evidence: ${item.evidence.map((entry) => `${entry.sessionID ?? "?"}/${entry.messageID ?? "?"}`).join(", ") || "none"}`,
              `lint warnings: ${item.checks.lint.warnings.join("; ") || "none"}`,
              `risk flags: ${item.checks.scan.join(", ") || "none"}`,
              "```diff",
              diff,
              "```",
            ].join("\n")
          }
          case "approve": {
            if (arg === "all") {
              const done = yield* run("approve-all", () => Engine.approveAll(home))
              if (done.results.length === 0) return "Nothing staged."
              return [`Snapshot ${done.snapshot?.id} taken first; /learn restore ${done.snapshot?.id} undoes the batch.`, ...done.results.map((item) => `${item.id}: ${item.message}`)].join("\n")
            }
            const done = yield* run("approve", () => Engine.approve(home, arg))
            return `Applied ${done.candidate.id}: skill \`${done.candidate.name}\`. It starts working with the next session. To undo: /learn rollback ${done.entry.id}`
          }
          case "reject": {
            const item = yield* run("reject", () => Engine.reject(home, arg, rest.join(" ") || undefined))
            return `Rejected ${item.id}. No file was written.`
          }
          case "history": {
            const entries = (yield* run("ledger", () => Ledger.read(home))).filter((entry) => entry.action !== "applied").slice(-(Number(arg) || 10))
            return entries.length === 0 ? "The ledger is empty." : entries.map((entry) => `${entry.id}  ${entry.action}  ${entry.target || "-"}  ${entry.actor}${entry.rules ? `  ${entry.rules.join(",")}` : ""}${entry.note ? `  ${entry.note}` : ""}`).join("\n")
          }
          case "forget": {
            const entry = yield* run("forget", () => Engine.forget(home, arg, "user"))
            return `Forgot skill \`${arg}\`. To undo: /learn rollback ${entry.id}`
          }
          case "rollback": {
            const done = yield* run("rollback", () => Engine.rollback(home, arg))
            return `Rolled back ${arg}; ${done.target} is restored. To undo the rollback: /learn rollback ${done.id}`
          }
          case "restore": {
            const done = yield* run("restore", () => Engine.restore(home, arg))
            return `Restored snapshot ${arg}: ${done.length} files changed.`
          }
          case "skills": {
            const [files, set] = yield* Effect.all([run("skills", () => Engine.skills(home)), run("flags", () => Engine.flags(home))])
            return files.length === 0 ? "No learned skills yet." : files.map((file) => `${file.name}${set[file.name]?.pinned ? " [pinned]" : ""}${set[file.name]?.locked ? " [locked]" : ""}  ${file.description}`).join("\n")
          }
          case "pin":
          case "unpin":
          case "lock":
          case "unlock": {
            const flag = verb.endsWith("pin") ? "pinned" : "locked"
            yield* run("flag", () => Engine.setFlag(home, arg, flag, !verb.startsWith("un")))
            return `Skill \`${arg}\` ${verb}${verb.endsWith("n") ? "ned" : "ed"}.`
          }
          default:
            return `Unknown subcommand.\n${HELP}`
        }
      })

      // --- the window ---------------------------------------------------------------------------------------------
      // Read for a session, and the same decisions `/learn` offers. The user's click in the window is the user's own
      // decision, so it goes through the same engine calls and refusals as the command.
      // The handlers announce a change through this; it is set once the registration exists.
      const announce: { current: Effect.Effect<void> } = { current: Effect.void }
      const rpc = yield* ctx.rpc
        .register(Learn.Definition, {
          state: (input, call) =>
            run("state", () => View.state(home, input.sessionID)).pipe(
              Effect.catch((error) => Effect.fail(call.error("unavailable", error.message, {}))),
            ),
          decide: (input, call) =>
            run("decide", () =>
              input.decision === "approve" ? Engine.approve(home, input.id).then(() => undefined) : Engine.reject(home, input.id).then(() => undefined),
            ).pipe(
              Effect.flatMap(() => announce.current),
              Effect.as({}),
              Effect.catch((error) => Effect.fail(call.error("refused", error.message, {}))),
            ),
          undo: (input, call) =>
            run("undo", () => Engine.rollback(home, input.entry).then(() => undefined)).pipe(
              Effect.flatMap(() => announce.current),
              Effect.as({}),
              Effect.catch((error) => Effect.fail(call.error("refused", error.message, {}))),
            ),
        })
        .pipe(Effect.orDie)
      announce.current = rpc.events.emit("changed", {}).pipe(Effect.ignore)

      // A proposal, a remembered rule or a command changes what the window shows; Code Mode runs the learn tools inside `execute`.
      yield* ctx.tool.hook("execute.after", (event) =>
        event.tool.startsWith("molly.learn") || event.tool === "execute" ? announce.current : Effect.void,
      )

      yield* ctx.command.transform((editor) => {
        editor.add({
          name: "learn",
          description: "review this session and manage what molly learned [list|show|approve|reject|forget|history|rollback|help]",
          execute: (input) =>
            command(input.sessionID, input.prompt.text).pipe(
              // Defects too: a provider that throws must end in a message for the user, not a dead command.
              Effect.catchCause((cause) => {
                const error = Cause.squash(cause)
                return Effect.succeed(`learn failed: ${error instanceof Error ? error.message : String(error)}`)
              }),
              Effect.flatMap((text) => say(input.sessionID, input.delivery, text, "learn")),
              Effect.tap(() => announce.current),
              Effect.asVoid,
            ),
        })
      })
    }),
  })
}

function toInput(
  kind: "create" | "patch",
  input: { name: string; description?: string; body?: string; find?: string; replace?: string },
): Engine.Input | { reason: string } {
  if (kind === "create") {
    if (!input.description || !input.body) return { reason: "Creating a skill needs `description` and `body`." }
    return { kind: "skill_create", name: input.name, description: input.description, body: input.body }
  }
  if (input.find === undefined || input.replace === undefined) return { reason: "Patching a skill needs `find` and `replace`." }
  return { kind: "skill_patch", name: input.name, find: input.find, replace: input.replace, description: input.description }
}

const warnings = (candidate: Engine.Candidate) =>
  candidate.checks.lint.warnings.length === 0 ? "" : `\nLint warnings: ${candidate.checks.lint.warnings.join("; ")}`

export type { SessionMessage }
