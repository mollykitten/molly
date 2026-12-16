export * as MollyLearn from "./plugin.js"

import { Model } from "@opencode/schema/model"
import { AbsolutePath } from "@opencode/schema/schema"
import { Session } from "@opencode/schema/session"
import type { SessionMessage } from "@opencode/schema/session-message"
import { Skill } from "@opencode/schema/skill"
import { Tool } from "@opencode/schema/tool"
import { Plugin } from "@opencode/plugin/effect"
import { Cause, Duration, Effect, Exit, Fiber, Schema, Scope } from "effect"
import { stat } from "node:fs/promises"
import { Auto } from "./auto.js"
import { Curator } from "./curator.js"
import { Engine } from "./engine.js"
import { Home } from "./home.js"
import { Ledger } from "./ledger.js"
import { Lint } from "./lint.js"
import { Memory } from "./memory.js"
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
const REVIEW_TIMEOUT = Duration.minutes(2)
/** How often an idle server looks whether a curator pass is due. */
const CURATOR_TICK = Duration.minutes(15)

const ProposeInput = Schema.Struct({
  kind: Schema.Literals(["create", "patch", "write_file", "remove_file"]).annotate({
    description:
      '"create" a new class-level skill, "patch" an existing learned skill, or "write_file" / "remove_file" to add, replace or remove one support file of an existing learned skill.',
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
  scope: Schema.optionalKey(Schema.Literals(["global", "project"])).annotate({
    description:
      'For create: "project" when the procedure makes sense in this repository alone, else "global" (the default). A change always goes to the skill you loaded.',
  }),
  file: Schema.optionalKey(Schema.String).annotate({
    description: "For write_file and remove_file: references/<name>, templates/<name> or scripts/<name>.",
  }),
  content: Schema.optionalKey(Schema.String).annotate({ description: "For write_file: the whole text of the file. A script is stored as text and never run." }),
  why: Schema.String.annotate({
    description: "The general lesson and what in this conversation showed it. No quotes of chat, no dates or ticket numbers.",
  }),
})

const LearnInput = Schema.Struct({
  scope: Schema.optionalKey(Schema.Literals(["global", "project"])).annotate({
    description: 'For a new skill: "project" when the user says the rule is for this repository only, else "global" (the default).',
  }),
  action: Schema.Literals(["remember", "forget"]).annotate({
    description: '"remember" saves or extends a skill or saves a fact; "forget" moves a learned skill to the archive; the user can bring it back.',
  }),
  name: Schema.optionalKey(Schema.String).annotate({ description: "Skill name: lowercase-hyphen, a class of task. Required for a skill, not used for a fact." }),
  quote: Schema.String.annotate({
    description: "The user's own words asking for this, copied exactly from one of their messages in this session.",
  }),
  description: Schema.optionalKey(Schema.String).annotate({ description: "One line, at most 100 characters. Required to create a skill." }),
  body: Schema.optionalKey(Schema.String).annotate({ description: "Markdown body. Required to create a skill." }),
  find: Schema.optionalKey(Schema.String).annotate({ description: "To extend an existing skill: exact unique excerpt to replace." }),
  replace: Schema.optionalKey(Schema.String).annotate({ description: "To extend an existing skill: the replacement text." }),
  fact: Schema.optionalKey(Schema.String).annotate({
    description: "To save a fact instead of a skill: one declarative sentence about the user, their machine or their project, at most 240 characters, never an instruction to the assistant.",
  }),
  store: Schema.optionalKey(Schema.Literals(["user", "environment", "project"])).annotate({
    description: 'For a fact: "user" (who they are), "environment" (their machine and tools) or "project" (this repository). Defaults to "user".',
  }),
})

const ReadFileInput = Schema.Struct({
  skill: Schema.String.annotate({ description: "The learned skill, loaded with the skill tool in this session." }),
  file: Schema.String.annotate({ description: "One of the support files the skill lists, such as references/forms.md." }),
})

const PROPOSE_DESCRIPTION = [
  "Propose a lesson to keep as a reusable skill for this user. The user's settings decide whether it is applied at once (they see it and can undo it) or waits in an inbox until they approve it; a proposal the checks flag always waits. The result says which happened.",
  "Use it when the user corrected your style, format or workflow in a way that applies to future tasks of the same kind, or a non-trivial technique was worked out.",
  "In order of preference: patch a learned skill you loaded in this session; patch a learned skill that already covers this class of task; add a support file to it; only then create a new class-level skill. Load a skill with the skill tool before changing it or its files.",
  "Write a lesson, not a log: one general rule plus why, no dates, ticket numbers or quoted chat. Do not propose environment failures, claims that a tool is broken, one-off narratives, or anything about the user's character.",
].join("\n")

const LEARN_DESCRIPTION = [
  'Act on an explicit request from the user to remember or forget how to do a kind of task, or to remember a fact they state, for example "remember to always …", "remember that I use a Mac" or "forget that rule". Pass the user\'s own words, copied from their latest message, in `quote`.',
  "The session itself decides whether it takes effect at once (with an undo) or waits for the user's approval; you cannot influence that, and the result says which happened. If it only staged the change, tell the user to review it with /learn.",
  "Only call it when the user's latest message asks for it. For lessons you worked out yourself use propose instead. For a fact pass `fact` and `store` instead of a skill; a fact is only what the user said about themselves, their machine or their project.",
].join("\n")

const HELP = `/learn            review this session and stage candidates
/learn list [state]       list candidates (default: staged)
/learn show <id>          show a candidate with its diff and checks
/learn approve <id|all>   apply a candidate (all: snapshot first)
/learn reject <id>        discard a candidate
/learn history [n]        recent ledger entries
/learn rollback <entry>   undo one ledger entry
/learn skills             list learned skills and their flags
/learn facts              list saved facts by store
/learn pin|unpin|lock|unlock <skill>
/learn forget <skill>     archive a learned skill (add "into <skill>" when another one absorbed it)
/learn restore <skill|snapshot>  bring an archived skill back, or put the skill tree back as a snapshot saw it
/learn curator [status|run|dry-run]  unused skills and overlaps; run archives now, dry-run only reports`

type Outcome = { readonly text: string; readonly staged: number; readonly reviewed: boolean }

export function make(options: { home?: Home.Info; env?: Record<string, string | undefined>; now?: () => number } = {}) {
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
      const now = options.now ?? Date.now
      // Handlers announce a change through this; it is set once the RPC registration exists.
      const announce: { current: Effect.Effect<void> } = { current: Effect.void }
      const scope = yield* Scope.Scope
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
      // The catalog is this location's: its project's skills shadow global ones of the same name.
      const here = Memory.slug(ctx.location.directory)
      const load = () =>
        Engine.visible(home, here).then((files) =>
          Promise.all(
            files.map(async (file) =>
              Skill.Info.make({
                id: Skill.ID.make(file.name),
                name: Skill.Name.make(file.name),
                description: file.description,
                path: AbsolutePath.make(file.path),
                content: withSupport(file.name, file.body, await Engine.supportFiles(home, file)),
              }),
            ),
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
      // Sessions an automation drives, never learned from. Bounded like the rest.
      const quiet = new Set<string>()
      const counters = new Auto.Counters()
      const queue = new Auto.Queue()
      const cursors = new Map<string, number>()

      yield* ctx.skill.transform((editor) => {
        for (const skill of served) editor.add(skill)
      })

      const refreshCatalog = Effect.gen(function* () {
        const now = yield* run("stamp", stamp)
        if (now === servedStamp) return
        served = yield* run("catalog", load)
        servedStamp = now
        yield* ctx.skill.reload()
      }).pipe(Effect.catchCause((cause) => Effect.logWarning("molly-learn catalog refresh failed", { cause })))

      // The approved facts go into a new session's instructions once, at its first prompt. Later approvals reach the next
      // session: the session keeps what it started with, so its prompt does not change under it. With them goes one line
      // about searching past sessions, when the session has a tool for that.
      const injectMemory = (sessionID: Session.ID, directory: string) =>
        Effect.gen(function* () {
          const settings = yield* run("config", () => Engine.config(home))
          if (!Engine.learnable(settings, directory)) return
          const facts = yield* run("memory", () => Memory.block(home, Memory.slug(directory)))
          // Asked at the prompt, not at startup: the search tools register after this plugin does.
          const searchable = (yield* ctx.tool.list()).some((tool) => tool.id === Memory.SEARCH_TOOL)
          const entries = [
            ...(facts ? [{ key: Memory.KEY, value: facts }] : []),
            ...(searchable ? [{ key: Memory.RECALL_KEY, value: Memory.RECALL }] : []),
          ]
          if (entries.length === 0) return
          const current = yield* ctx.session.instructions.entry.list({ sessionID })
          for (const entry of entries)
            if (!current.some((item) => item.key === entry.key)) yield* ctx.session.instructions.entry.put({ sessionID, ...entry })
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("molly-learn memory block failed", { cause })))

      // --- the curator ------------------------------------------------------------------------------------------------
      // A deterministic pass over unused skills. Nothing waits for it: the idle hook and a slow timer only fork a check.
      let curating = false
      const curate = Effect.gen(function* () {
        if (curating) return
        curating = true
        if (!(yield* run("curator claim", () => Curator.claim(home, now())))) return
        yield* run("curator", () => Curator.run(home, now()))
        yield* refreshCatalog
        yield* announce.current
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("molly-learn curator failed", { cause })),
        Effect.ensuring(Effect.sync(() => void (curating = false))),
      )
      yield* Effect.forkIn(Effect.forever(Effect.sleep(CURATOR_TICK).pipe(Effect.andThen(curate))), scope)

      // --- the background review ------------------------------------------------------------------------------------
      // The idle hook below only counts and enqueues. A detached worker runs the reviews, and a live prompt cancels the one
      // that is running without waiting for it.
      let draining = false
      let running: { fiber: Fiber.Fiber<void>; job: Auto.Job; limits: Auto.Limits } | undefined

      const interruptReview = Effect.gen(function* () {
        const current = running
        if (!current && queue.size === 0) return
        // What was cancelled or dropped is due again at the next idle.
        const settings = yield* run("config", () => Engine.config(home)).pipe(Effect.option)
        const limits = settings._tag === "Some" ? { facts: settings.value.factInterval, skills: settings.value.skillInterval } : { facts: Engine.DEFAULT_INTERVAL, skills: Engine.DEFAULT_INTERVAL }
        for (let job = queue.shift(); job; job = queue.shift()) counters.restore(job, limits)
        if (!current) return
        counters.restore(current.job, current.limits)
        yield* Effect.forkIn(Fiber.interrupt(current.fiber), scope)
      })

      const drain = Effect.gen(function* () {
        for (let job = queue.shift(); job; job = queue.shift()) {
          const settings = yield* run("config", () => Engine.config(home)).pipe(Effect.option)
          const limits = settings._tag === "Some" ? { facts: settings.value.factInterval, skills: settings.value.skillInterval } : { facts: Engine.DEFAULT_INTERVAL, skills: Engine.DEFAULT_INTERVAL }
          const fiber = yield* Effect.forkIn(
            reviewJob(job).pipe(Effect.catchCause((cause) => (Cause.hasInterrupts(cause) ? Effect.void : Effect.logWarning("molly-learn review failed", { cause })))),
            scope,
          )
          running = { fiber, job, limits }
          yield* Fiber.await(fiber)
          running = undefined
        }
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            draining = false
            running = undefined
          }),
        ),
      )

      const kick = Effect.gen(function* () {
        if (draining) return
        draining = true
        yield* Effect.forkIn(drain, scope)
      })

      const enqueue = (sessionID: Session.ID) =>
        Effect.gen(function* () {
          if (quiet.has(sessionID)) return
          if (yield* allowed(sessionID)) return
          const settings = yield* run("config", () => Engine.config(home))
          if (!settings.auto) return
          const job = counters.due(sessionID, { facts: settings.factInterval, skills: settings.skillInterval })
          if (!job) return
          counters.take(job)
          queue.push(job)
          yield* kick
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("molly-learn could not queue a review", { cause })))

      // One prompt hook: counting, the live-prompt interrupt, the catalog and the memory block. A failure in any of them
      // is logged and never reaches the user's prompt.
      yield* ctx.session.hook("prompt", (event) =>
        Effect.gen(function* () {
          yield* interruptReview
          yield* run("activity", () => Curator.markPrompt(home, now())).pipe(Effect.ignore)
          // A skill the user attaches to a prompt is loaded without the `skill` tool; it is a use all the same.
          const attached = event.prompt?.skills ?? []
          if (attached.length > 0) yield* recordUses(attached.map((item) => String(item.id)))
          if (Auto.unattended(event.metadata)) {
            quiet.add(event.sessionID)
            if (quiet.size > SESSIONS_TRACKED) quiet.delete(quiet.values().next().value!)
          } else counters.turn(event.sessionID)
          if (seen.has(event.sessionID)) return
          seen.add(event.sessionID)
          if (seen.size > SESSIONS_TRACKED) seen.delete(seen.values().next().value!)
          const session = yield* ctx.session.get({ sessionID: event.sessionID })
          // A subagent child is not a new conversation; wait for a root session.
          if (session.parentID) return
          // The first prompt of a session we have not seen publishes whatever was approved since the catalog was built.
          yield* refreshCatalog
          if (quiet.has(event.sessionID) || session.time?.archived) return
          yield* injectMemory(event.sessionID, session.location.directory)
        }).pipe(Effect.catchCause((cause) => Effect.logWarning("molly-learn prompt hook failed", { cause }))),
      )

      yield* ctx.session.hook("experimental.idle", (event) =>
        enqueue(event.sessionID).pipe(Effect.andThen(Effect.forkIn(curate, scope)), Effect.asVoid),
      )

      // --- which sessions may teach ---------------------------------------------------------------------------------
      const viewed = new Map<string, Set<string>>()
      yield* ctx.tool.hook("execute.after", (event) => {
        counters.tool(event.sessionID)
        if (event.tool !== "skill" || event.status !== "completed") return Effect.void
        const id = (event.input as { id?: unknown }).id
        if (typeof id !== "string") return Effect.void
        viewed.set(event.sessionID, (viewed.get(event.sessionID) ?? new Set()).add(id))
        if (viewed.size > SESSIONS_TRACKED) viewed.delete(viewed.keys().next().value!)
        return recordUses([id])
      })

      // A load of one of the user's own skills counts as a use: the curator keeps what is still loaded.
      const recordUses = (ids: readonly string[]) =>
        run("usage", async () => {
          const own = await Engine.visible(home, here)
          for (const skill of own) if (ids.includes(skill.name)) await Engine.recordUse(home, skill, now())
        }).pipe(Effect.ignore)

      const allowed = Effect.fnUntraced(function* (sessionID: Session.ID) {
        if (quiet.has(sessionID)) return "Automation sessions do not learn."
        const session = yield* ctx.session.get({ sessionID })
        if (session.parentID) return "Subagent sessions do not learn."
        // Archived sessions are maintenance runs (upstream's memory maintenance is one), not conversations with the user.
        if (session.time?.archived) return "Archived sessions do not learn."
        const loaded = yield* run("config", () => Engine.config(home)).pipe(
          Effect.map((value) => ({ value, problem: undefined as string | undefined })),
          // A config that exists but cannot be read may hold privacy settings, so learning stops until it is fixed.
          Effect.catch((error) => Effect.succeed({ value: undefined, problem: error.message })),
        )
        if (loaded.problem !== undefined || !loaded.value) return `Learning is off: ${loaded.problem}`
        if (!Engine.learnable(loaded.value, session.location.directory)) return "Learning is switched off for this project."
        return undefined
      })

      /** The folder name of the project a session runs in; the Memory screen shows it next to what was learned there. */
      const projectOf = (sessionID: Session.ID) =>
        ctx.session.get({ sessionID }).pipe(
          Effect.map((session) => Memory.projectName(Memory.slug(session.location.directory))),
          Effect.orElseSucceed(() => undefined),
        )

      /** The project key of the folder a session runs in. */
      const keyOf = (sessionID: Session.ID) =>
        ctx.session.get({ sessionID }).pipe(
          Effect.map((session) => Memory.slug(session.location.directory)),
          Effect.orElseSucceed(() => here),
        )

      /**
       * The skill a proposal writes. A new one goes to the scope asked for; a change goes to the skill the session can
       * load under that name, so it cannot reach past a project skill to the global one it shadows.
       */
      const placed = async (input: Engine.Input, project: string, scope: "global" | "project" | undefined): Promise<Engine.Input | { reason: string }> => {
        if (input.kind === "skill_create") return scope === "project" ? { ...input, projectKey: project } : input
        const ref = await Engine.resolveRef(home, input.name, project)
        const found = ref.project ? "project" : "global"
        if (scope !== undefined && scope !== found) return { reason: `The skill \`${input.name}\` you can load here is a ${found} skill.` }
        return ref.project ? { ...input, projectKey: ref.project } : input
      }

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
              const shape = toInput(input.kind, input)
              if ("reason" in shape) return yield* fail(shape.reason)
              const key = yield* keyOf(context.sessionID).pipe(Effect.mapError((error) => fail(String(error))))
              const parsed = yield* run("scope", () => placed(shape, key, input.scope)).pipe(Effect.mapError((error) => fail(error.message)))
              if ("reason" in parsed) return yield* fail(parsed.reason)
              if (parsed.kind !== "skill_create" && !viewed.get(context.sessionID)?.has(parsed.name))
                return yield* fail(`Load skill \`${parsed.name}\` with the skill tool in this session before proposing a change to it.`)
              const project = yield* projectOf(context.sessionID)
              const staged = yield* run("stage", () =>
                Engine.stage(home, parsed, {
                  why: input.why,
                  evidence: [{ sessionID: context.sessionID, messageID: context.messageID, why: input.why }],
                  source: "propose-tool",
                  project,
                }),
              ).pipe(Effect.mapError((error) => fail(error.message)))
              if (!staged.ok) return yield* fail(staged.reason)
              const done = yield* run("apply", () => Engine.autoApply(home, staged)).pipe(Effect.mapError((error) => fail(error.message)))
              if (done) return { content: applied(done.entry.id) }
              return {
                content: `Staged candidate ${staged.candidate.id} for the user to review with /learn. Nothing was changed.${warnings(staged.candidate)}`,
              }
            }),
        })

        editor.add({
          name: "read_file",
          description: "Read one support file of a learned skill that was loaded with the skill tool in this session.",
          input: ReadFileInput,
          options: { namespace: "molly.learn" },
          execute: (input, context) =>
            Effect.gen(function* () {
              if (!viewed.get(context.sessionID)?.has(input.skill))
                return yield* fail(`Load skill \`${input.skill}\` with the skill tool before reading its files.`)
              const key = yield* keyOf(context.sessionID).pipe(Effect.mapError((error) => fail(String(error))))
              const content = yield* run("read", async () =>
                Home.SKILL_NAME.test(input.skill) && Home.isSupportFile(input.file)
                  ? Home.readText(Home.absolute(home, Home.skillTarget(await Engine.resolveRef(home, input.skill, key), input.file)))
                  : undefined,
              ).pipe(Effect.mapError((error) => fail(error.message)))
              if (content === undefined) return yield* fail(`Skill \`${input.skill}\` has no support file \`${input.file}\`.`)
              return { content }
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
              const messages = yield* ctx.session.context({ sessionID: context.sessionID }).pipe(Effect.mapError((e) => fail(String(e))))
              const key = yield* keyOf(context.sessionID).pipe(Effect.mapError((e) => fail(String(e))))
              const own = yield* run("skills", () => Engine.visible(home, key)).pipe(Effect.mapError((e) => fail(e.message)))
              const ownNames = new Set(own.map((skill) => skill.name))

              // A fact: what the user said about themselves, their machine or their project.
              if (input.fact !== undefined) {
                if (input.action === "forget") return yield* fail("A fact is forgotten by the user, in Memory.")
                const store = input.store ?? "user"
                const session = yield* ctx.session.get({ sessionID: context.sessionID }).pipe(Effect.mapError((e) => fail(String(e))))
                const directory = session.location.directory
                const verdict = Trust.explicit(
                  messages,
                  { action: "remember", quote: input.quote, arguments: [input.fact] },
                  { messageID: context.messageID, codemode: context.codemode === true },
                  ownNames,
                )
                const said = messages.flatMap((message) => (Trust.typed(message) ? [{ id: message.id, text: message.text }] : []))
                const grounded = Memory.ground({ text: input.fact, quote: input.quote }, said)
                const fact = { store, project: store === "project" ? Memory.slug(directory) : undefined, text: input.fact, quote: input.quote }
                const evidence = [{ sessionID: context.sessionID, messageID: grounded.ok ? grounded.messageID : context.messageID, why: "explicit request from the user" }]
                const meta = { why: `The user asked for it: ${clip(input.quote, 200)}`, evidence, project: Memory.projectName(Memory.slug(directory)) }
                const risk = Scan.risky(input.fact)
                if (verdict.ok && grounded.ok && risk.length === 0) {
                  const done = yield* run("remember", () => Engine.rememberFact(home, fact, meta)).pipe(Effect.mapError((e) => fail(e.message)))
                  if (!done.ok) return yield* fail(done.reason)
                  return { content: `Saved a fact in the ${store} store. It reaches the next session. To undo: /learn rollback ${done.entry.id}` }
                }
                const why = !verdict.ok ? `The assistant reports an explicit request that could not be verified (${verdict.reason}).` : !grounded.ok ? `The assistant reports an explicit request; ${grounded.reason}` : `The assistant reports an explicit request; the content looks risky (${risk.join(", ")}), so it was not applied at once.`
                const staged = yield* run("stage", () => Engine.stageFact(home, fact, { ...meta, why, source: "propose-tool" })).pipe(Effect.mapError((e) => fail(e.message)))
                if (!staged.ok) return yield* fail(staged.reason)
                // A fact still has to be grounded in words the user typed before it is applied without them.
                const done = grounded.ok
                  ? yield* run("apply", () => Engine.autoApply(home, staged)).pipe(Effect.mapError((e) => fail(e.message)))
                  : undefined
                if (done) return { content: applied(done.entry.id) }
                return {
                  content: `NOT applied. Staged candidate ${staged.candidate.id} instead (${!verdict.ok ? verdict.reason : !grounded.ok ? grounded.reason : "risky content"}). Tell the user to read it with /learn show ${staged.candidate.id} and approve it with /learn approve ${staged.candidate.id}.`,
                }
              }

              if (input.name === undefined) return yield* fail("A skill needs a `name`; to save a fact pass `fact`.")
              const name = input.name
              if (!Home.SKILL_NAME.test(name) || name.length > Lint.NAME_MAX)
                return yield* fail(`Skill name must be lowercase-hyphen, at most ${Lint.NAME_MAX} characters.`)
              // Nothing the model passes is trusted: the session decides whether this is the user's own request.
              const verdict = Trust.explicit(
                messages,
                {
                  action: input.action,
                  quote: input.quote,
                  skill: input.action === "forget" ? name : undefined,
                  arguments: [name, input.description, input.body, input.find, input.replace].filter((value): value is string => typeof value === "string"),
                },
                { messageID: context.messageID, codemode: context.codemode === true },
                ownNames,
              )

              if (input.action === "forget") {
                if (!verdict.ok)
                  return yield* fail(`Not applied: ${verdict.reason}. The user can delete it themselves with \`/learn forget ${name}\`.`)
                const entry = yield* run("forget", async () => Engine.forget(home, await Engine.resolveRef(home, name, key), "agent")).pipe(
                  Effect.mapError((e) => fail(e.message)),
                )
                return { content: `Archived skill \`${name}\`. To undo: /learn restore ${name}, or /learn rollback ${entry.id}` }
              }

              const existing = own.find((skill) => skill.name === name)
              const shape = toInput(existing === undefined ? "create" : "patch", { ...input, name })
              if ("reason" in shape) return yield* fail(shape.reason)
              const parsed = yield* run("scope", () => placed(shape, key, existing ? undefined : input.scope)).pipe(Effect.mapError((e) => fail(e.message)))
              if ("reason" in parsed) return yield* fail(parsed.reason)
              const risk = Scan.risky(parsed.kind === "skill_create"
                  ? `${parsed.description}\n${parsed.body}`
                  : parsed.kind === "skill_patch"
                    ? `${parsed.replace}\n${parsed.description ?? ""}`
                    : "")
              const evidence = [{ sessionID: context.sessionID, messageID: context.messageID, why: "explicit request from the user" }]

              const project = yield* projectOf(context.sessionID)
              if (verdict.ok && risk.length === 0) {
                const done = yield* run("remember", () =>
                  Engine.remember(home, parsed, { why: `The user asked for it: ${clip(input.quote, 200)}`, evidence, project }),
                ).pipe(Effect.mapError((e) => fail(e.message)))
                if (!done.ok) return yield* fail(done.reason)
                return {
                  content: `Saved skill \`${name}\`. It starts working with the next session. To undo: /learn rollback ${done.entry.id}${warnings(done.candidate)}`,
                }
              }

              // Anything the session cannot confirm waits for the user, exactly like a proposal.
              const why = verdict.ok
                ? `The assistant reports an explicit request; the content looks risky (${risk.join(", ")}), so it was not applied at once.`
                : `The assistant reports an explicit request that could not be verified (${verdict.reason}).`
              const staged = yield* run("stage", () => Engine.stage(home, parsed, { why, evidence, source: "propose-tool", project })).pipe(
                Effect.mapError((e) => fail(e.message)),
              )
              if (!staged.ok) return yield* fail(staged.reason)
              const done = yield* run("apply", () => Engine.autoApply(home, staged)).pipe(Effect.mapError((e) => fail(e.message)))
              if (done) return { content: `${applied(done.entry.id)}${warnings(done.candidate)}` }
              return {
                content: `NOT applied. Staged candidate ${staged.candidate.id} instead (${verdict.ok ? "risky content" : verdict.reason}). Tell the user to read it with /learn show ${staged.candidate.id} and approve it with /learn approve ${staged.candidate.id}.${warnings(staged.candidate)}`,
              }
            }),
        })
      })

      // --- /learn and the background review: one pass over a digest ---------------------------------------------
      const say = (sessionID: Session.ID, delivery: "steer" | "queue", text: string, label: string) =>
        ctx.session.synthetic({
          sessionID,
          // Candidate text is model-written; keep it from closing the wrapper and posing as the user's words.
          text: `The user ran a molly-learn command. Show them the result below as it is, without commentary, and do nothing else.\n\n<result>\n${text.replace(/<(\/?)result/gi, "‹$1result")}\n</result>`,
          description: label,
          delivery,
          metadata: { source: "molly-learn" },
        })

      /** The review model: the environment variable wins over the settings file. Absent means the host's default model. */
      const reviewModel = (settings: Engine.Config): { model?: Model.Ref } | { problem: string } => {
        const requested = env.MOLLY_LEARN_MODEL?.trim() || settings.reviewModel
        if (!requested) return {}
        try {
          return { model: Model.Ref.parse(requested) }
        } catch {
          return { problem: `The review model ${JSON.stringify(requested)} is not a valid provider/model reference.` }
        }
      }

      /**
       * Reviews one session once and stages what qualifies; never applies anything. `/learn` runs it for both kinds over the
       * last messages, the background worker for the kinds whose counter was due, over what is new since its last review.
       */
      const reviewSession = Effect.fnUntraced(function* (sessionID: Session.ID, kinds: Review.Kinds, since: number | undefined): Effect.fn.Return<Outcome, unknown, never> {
        const refusal = yield* allowed(sessionID)
        if (refusal) return { text: refusal, staged: 0, reviewed: false }
        yield* run("sweep", () => Engine.sweep(home)).pipe(Effect.ignore)
        const session = yield* ctx.session.get({ sessionID })
        const context = yield* ctx.session.context({ sessionID })
        // Only what the user typed and what the assistant answered; an automation's text is not the user speaking.
        const typed = new Set(context.flatMap((message) => (Trust.typed(message) ? [message.id] : [])))
        const messages = context.flatMap((message): Review.Message[] => {
          if (message.type === "user") return typed.has(message.id) ? [{ id: message.id, role: "user", text: message.text }] : []
          if (message.type !== "assistant") return []
          const text = message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("")
          return text ? [{ id: message.id, role: "assistant", text }] : []
        })
        const fresh = since === undefined ? messages : messages.slice(since)
        if (!fresh.some((message) => message.role === "user")) return { text: "Nothing to review yet.", staged: 0, reviewed: false }
        const settings = yield* run("config", () => Engine.config(home))
        const chosen = reviewModel(settings)
        if ("problem" in chosen) return { text: chosen.problem, staged: 0, reviewed: false }
        const directory = session.location.directory
        const prompt = Review.prompt({
          conversation: Review.digest(fresh),
          skills: kinds.skills
            ? yield* run("skills", async () =>
                Promise.all(
                  (await Engine.visible(home, Memory.slug(directory))).map(async (skill) => ({
                    ...skill,
                    loaded: viewed.get(sessionID)?.has(skill.name) ?? false,
                    files: await Engine.supportFiles(home, skill),
                  })),
                ),
              )
            : [],
          facts: kinds.facts ? yield* run("facts", () => Memory.all(home)) : [],
          kinds,
        })
        const tokens = Engine.estimateTokens(prompt) + OUTPUT_RESERVE_TOKENS
        const rawLimit = env.MOLLY_LEARN_DAILY_TOKENS?.trim() ? env.MOLLY_LEARN_DAILY_TOKENS : settings.dailyTokens?.toString()
        const budget = yield* run("budget", () => Engine.spend(home, tokens, Engine.dailyLimit(rawLimit)))
        if (!budget.ok) {
          yield* run("mark", async () => Engine.markReview(home, { ...(await Engine.reviewState(home)), skipped: "budget" })).pipe(Effect.ignore)
          return { text: `Daily learning budget used (${budget.used}/${budget.limit} tokens). It resets tomorrow.`, staged: 0, reviewed: false }
        }
        const answer = yield* ctx.experimental.generate.text({ prompt, model: chosen.model }).pipe(
          Effect.timeout(REVIEW_TIMEOUT),
          // A request that produced nothing (failed, timed out or was cancelled) gives its tokens back to the day's budget.
          Effect.onExit((exit) => (Exit.isSuccess(exit) ? Effect.void : run("refund", () => Engine.refund(home, tokens)).pipe(Effect.ignore))),
        )
        cursors.set(sessionID, messages.length)
        const proposals = Review.parse(answer.text, kinds)
        const said = messages.filter((message) => message.role === "user")
        const known = new Set(said.map((message) => message.id))
        const project = Memory.projectName(Memory.slug(directory))
        const lines: string[] = []
        let staged = 0
        let waiting = 0
        // Skills first: a lesson that fits both a skill and a fact is kept once, as the skill.
        for (const proposal of [...proposals.filter((item) => item.input), ...proposals.filter((item) => item.fact)]) {
          const cited = proposal.evidence.filter((id) => known.has(id))
          const label = proposal.input?.name ?? proposal.fact?.text ?? ""
          // A lesson needs a pointer to something the user said; assistant-only or invented evidence is dropped.
          if (cited.length === 0) {
            lines.push(`- dropped ${clip(label, 60)}: no evidence from a user message`)
            continue
          }
          if (proposal.input) {
            const result = yield* run("stage", async (): Promise<Engine.Staged> => {
              const input = await placed(proposal.input!, Memory.slug(directory), proposal.scope)
              if ("reason" in input) return { ok: false, reason: input.reason }
              return Engine.stage(home, input, {
                why: proposal.why,
                evidence: cited.map((messageID) => ({ sessionID, messageID, why: proposal.why })),
                source: "review",
                project,
              })
            })
            if (!result.ok) lines.push(`- dropped ${label}: ${result.reason}`)
            else {
              staged++
              const done = yield* run("apply", () => Engine.autoApply(home, result))
              if (!done) waiting++
              lines.push(`- ${result.candidate.id}  ${kindLabel(result.candidate)} \`${result.candidate.name}\`: ${proposal.why}${warnings(result.candidate)}${done ? ` (applied, undo: /learn rollback ${done.entry.id})` : ""}`)
            }
            continue
          }
          const fact = proposal.fact!
          const grounded = Memory.ground(fact, said.filter((message) => cited.includes(message.id)))
          if (!grounded.ok) {
            lines.push(`- dropped fact: ${grounded.reason}`)
            continue
          }
          const result = yield* run("stage", () =>
            Engine.stageFact(
              home,
              { ...fact, project: fact.store === "project" ? Memory.slug(directory) : undefined },
              { why: proposal.why, evidence: [{ sessionID, messageID: grounded.messageID, why: proposal.why }], source: "review", project },
            ),
          )
          if (!result.ok) lines.push(`- dropped fact: ${result.reason}`)
          else {
            staged++
            const done = yield* run("apply", () => Engine.autoApply(home, result))
            if (!done) waiting++
            lines.push(`- ${result.candidate.id}  fact (${fact.store}): ${result.candidate.name}${done ? ` (applied, undo: /learn rollback ${done.entry.id})` : ""}`)
          }
        }
        yield* run("mark", () => Engine.markReview(home, { last: Date.now(), candidates: staged })).pipe(Effect.ignore)
        if (proposals.length === 0) return { text: "Nothing worth keeping from this session.", staged: 0, reviewed: true }
        return {
          text: `Reviewed this session.\n${lines.join("\n")}${waiting > 0 ? "\n\n/learn show <id> to read one, /learn approve <id> to apply it, /learn reject <id> to discard it." : ""}`,
          staged,
          reviewed: true,
        }
      })

      const review = (sessionID: Session.ID) => reviewSession(sessionID, Review.BOTH, undefined).pipe(Effect.map((outcome) => outcome.text))

      const reviewJob = (job: Auto.Job) =>
        Effect.gen(function* () {
          // Skills can come from any review (a correction is a skill signal whichever counter fired); facts only from a due fact counter.
          const outcome = yield* reviewSession(job.sessionID as Session.ID, { facts: job.facts, skills: true }, Math.max(0, (cursors.get(job.sessionID) ?? 0) - 2))
          if (outcome.text.startsWith("Daily learning budget")) {
            // The day's budget is gone: the rest of the queue would only hit it too.
            for (let next = queue.shift(); next; next = queue.shift()) counters.restore(next, { facts: Engine.DEFAULT_INTERVAL, skills: Engine.DEFAULT_INTERVAL })
          }
          if (outcome.staged > 0) yield* announce.current
        }).pipe(
          Effect.onError((cause) =>
            Cause.hasInterrupts(cause)
              ? run("mark", async () => Engine.markReview(home, { ...(await Engine.reviewState(home)), skipped: "interrupted" })).pipe(Effect.ignore)
              : run("mark", async () => Engine.markReview(home, { ...(await Engine.reviewState(home)), skipped: "failed" })).pipe(Effect.ignore),
          ),
        )

      const describe = (candidate: Engine.Candidate) =>
        candidate.fact
          ? `fact (${candidate.fact.store}) \`${clip(candidate.name, 60)}\``
          : candidate.file
            ? `\`${candidate.file}\` of skill \`${candidate.name}\``
            : `skill \`${candidate.name}\``

      const command = Effect.fnUntraced(function* (sessionID: Session.ID, text: string) {
        const [verb = "", arg = "", ...rest] = text.trim().split(/\s+/)
        const key = yield* keyOf(sessionID)
        // A bare name means this project's skill when it has one; `<project key>/<name>` reaches any other.
        const named = (value: string, archived = false) => {
          const [first = "", second] = value.split("/")
          return second === undefined ? Engine.resolveRef(home, first, key, archived) : Promise.resolve({ name: second, project: first })
        }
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
              : items.map((item) => `${item.id}  ${kindLabel(item)} ${clip(item.name, 60)}${item.file ? ` ${item.file}` : ""}  [${item.state}]  ${item.source === "review" ? "" : `(from the assistant) `}${item.checks.scan.length ? `[risky: ${item.checks.scan.join(", ")}] ` : ""}${item.why}`).join("\n")
          }
          case "show": {
            const item = yield* run("get", () => Engine.get(home, arg))
            if (!item) return `No candidate ${arg}.`
            const diff = yield* run("diff", () => Engine.diff(home, item))
            return [
              `${item.id}  ${item.kind}  ${clip(item.name, 60)}${item.file ? ` ${item.remove ? "remove " : ""}${item.file}` : ""}  [${item.state}]  source: ${item.source}`,
              `why: ${item.why}`,
              `evidence: ${item.evidence.map((entry) => `${entry.sessionID ?? "?"}/${entry.messageID ?? "?"}`).join(", ") || "none"}`,
              ...(item.fact ? [`quote: ${item.fact.quote}`] : []),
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
              return [done.snapshot ? `Snapshot ${done.snapshot.id} taken first; /learn restore ${done.snapshot.id} undoes the batch.` : "No snapshot was needed.", ...done.results.map((item) => `${item.id}: ${item.message}`)].join("\n")
            }
            const done = yield* run("approve", () => Engine.approve(home, arg))
            return `Applied ${done.candidate.id}: ${describe(done.candidate)}. ${done.candidate.fact ? "It reaches the next session." : "It starts working with the next session."} To undo: /learn rollback ${done.entry.id}`
          }
          case "reject": {
            const item = yield* run("reject", () => Engine.reject(home, arg, rest.join(" ") || undefined))
            return `Rejected ${item.id}. No file was written.`
          }
          case "history": {
            const entries = (yield* run("ledger", () => Ledger.read(home))).filter((entry) => entry.action !== "applied").slice(-(Number(arg) || 10))
            return entries.length === 0 ? "The ledger is empty." : entries.map((entry) => `${entry.id}  ${entry.action}  ${entry.target || entry.note || "-"}  ${entry.actor}${entry.rules ? `  ${entry.rules.join(",")}` : ""}${entry.note && entry.target ? `  ${entry.note}` : ""}`).join("\n")
          }
          case "forget": {
            const absorbedInto = rest[0] === "into" ? rest[1] : undefined
            if (rest.length > 0 && absorbedInto === undefined) return `Usage: /learn forget <skill> [into <skill>]`
            const entry = yield* run("forget", () => named(arg).then((ref) => Engine.forget(home, ref, "user", { absorbedInto })))
            return `Archived skill \`${arg}\`${absorbedInto ? ` (absorbed into \`${absorbedInto}\`)` : ""}. Bring it back with /learn restore ${arg}, or /learn rollback ${entry.id}`
          }
          case "rollback": {
            const done = yield* run("rollback", () => Engine.takeBack(home, arg))
            return `Rolled back ${arg}; ${done.target} is restored. To undo the rollback: /learn rollback ${done.id}`
          }
          case "restore": {
            // A snapshot ID has an underscore, a skill name never does.
            if (arg.startsWith("s_")) {
              const done = yield* run("restore", () => Engine.restore(home, arg))
              return `Restored snapshot ${arg}: ${done.length} files changed.`
            }
            const entry = yield* run("unarchive", () => named(arg, true).then((ref) => Engine.unarchive(home, ref)))
            return `Restored skill \`${arg}\` from the archive. To undo: /learn rollback ${entry.id}`
          }
          case "curator": {
            if (arg === "run") {
              const done = yield* run("curator", () => Curator.run(home, now()))
              yield* refreshCatalog
              return `${done.snapshot ? `Snapshot ${done.snapshot} taken first; /learn restore ${done.snapshot} undoes the pass.` : "Nothing was archived."}\n\n${Curator.report(done)}`
            }
            if (arg === "dry-run") {
              const found = yield* run("curator", () => Curator.dryRun(home, now()))
              return `Dry run: nothing changed. Written to ${Curator.reportFile(home)}.\n\n${Curator.report(found)}`
            }
            if (arg !== "" && arg !== "status") return `Unknown subcommand.\n${HELP}`
            const [settings, state, found] = yield* Effect.all([
              run("config", () => Engine.config(home)),
              run("curator", () => Curator.state(home)),
              run("plan", () => Curator.plan(home, now())),
            ])
            const day = (ts: number | undefined) => (ts === undefined ? "never" : new Date(ts).toISOString().slice(0, 10))
            return [
              `Curator ${settings.curator.enabled && settings.enabled ? "on" : "off"}: every ${settings.curatorIntervalHours} hours after ${Curator.IDLE_HOURS} idle hours; stale after ${settings.curator.staleDays} unused days, archived after ${settings.curator.archiveDays}.`,
              `Last pass: ${day(state.last)}.`,
              "",
              Curator.report(found),
            ].join("\n")
          }
          case "skills": {
            const [files, archived, set, stale] = yield* Effect.all([
              run("skills", () => Engine.allSkills(home)),
              run("archived", () => Engine.allSkills(home, true)),
              run("flags", () => Engine.flags(home)),
              run("stale", () => Curator.staleKeys(home)),
            ])
            const row = (file: Engine.SkillFile, gone: boolean) => {
              const id = Home.refKey(file)
              return `${file.project && file.project !== key ? id : file.name}${file.project ? " [project]" : ""}${set[id]?.pinned ? " [pinned]" : ""}${set[id]?.locked ? " [locked]" : ""}${gone ? " [archived]" : stale.has(id) ? " [stale]" : ""}  ${file.description}`
            }
            const rows = [...files.map((file) => row(file, false)), ...archived.map((file) => row(file, true))]
            return rows.length === 0 ? "No learned skills yet." : rows.join("\n")
          }
          case "facts": {
            const stores = yield* run("facts", () => Memory.all(home))
            const rows = stores.flatMap((entry) => entry.facts.map((fact) => `[${entry.place.project ? Memory.projectName(entry.place.project) : entry.place.store}] ${fact}`))
            return rows.length === 0 ? "No saved facts yet." : rows.join("\n")
          }
          case "pin":
          case "unpin":
          case "lock":
          case "unlock": {
            const flag = verb.endsWith("pin") ? "pinned" : "locked"
            yield* run("flag", () => named(arg).then((ref) => Engine.setFlag(home, ref, flag, !verb.startsWith("un"))))
            return `Skill \`${arg}\` ${verb}${verb.endsWith("n") ? "ned" : "ed"}.`
          }
          default:
            return `Unknown subcommand.\n${HELP}`
        }
      })

      // --- the window ---------------------------------------------------------------------------------------------
      // Read for a session, and the same decisions `/learn` offers. The user's click in the window is the user's own
      // decision, so it goes through the same engine calls and refusals as the command.
      const titles: View.Titles = (ids) =>
        Effect.runPromise(
          Effect.forEach(ids, (id) =>
            ctx.session.get({ sessionID: Session.ID.make(id) }).pipe(
              Effect.map((info) => [id, info.title] as const),
              Effect.orElseSucceed(() => [id, undefined] as const),
            ),
          ).pipe(Effect.map((pairs) => Object.fromEntries(pairs))),
        )
      // A decision from the window: run it, announce the change, answer with the engine's own refusal.
      const decide = <E>(label: string, work: () => Promise<unknown>, call: { error: (code: "refused", message: string, data: {}) => E }) =>
        run(label, work).pipe(
          Effect.flatMap(() => announce.current),
          Effect.as({}),
          Effect.mapError((error) => call.error("refused", error.message, {})),
        )
      const skillRef = (input: { name: string; projectKey?: string }) => Engine.refOf(input)
      const placeOf = (input: { store: Memory.Store; projectKey?: string }): Memory.Place => ({ store: input.store, project: input.projectKey })
      const rpc = yield* ctx.rpc
        .register(Learn.Definition, {
          state: (input, call) =>
            run("state", () => View.state(home, input.sessionID)).pipe(
              Effect.mapError((error) => call.error("unavailable", error.message, {})),
            ),
          overview: (_input, call) =>
            run("overview", () => View.overview(home, { env, titles })).pipe(
              Effect.mapError((error) => call.error("unavailable", error.message, {})),
            ),
          decide: (input, call) =>
            decide("decide", () => (input.decision === "approve" ? Engine.approve(home, input.id) : Engine.reject(home, input.id)), call),
          undo: (input, call) => decide("undo", () => Engine.undo(home, input.entry), call),
          preferences: (_input, call) =>
            run("preferences", () => Engine.config(home)).pipe(
              Effect.map((config) => ({ apply: config.apply })),
              Effect.mapError((error) => call.error("unavailable", error.message, {})),
            ),
          skill: (input, call) =>
            run("skill", async () => {
              const ref = skillRef(input)
              Engine.assertRef(ref)
              const content = await Home.readText(Home.skillFile(home, ref))
              if (content === undefined) throw new Error(`There is no learned skill \`${input.name}\`.`)
              return { content }
            }).pipe(Effect.mapError((error) => call.error("refused", error.message, {}))),
          edit: (input, call) => decide("edit", () => Engine.editCandidate(home, input.id, input.content), call),
          saveSkill: (input, call) => decide("save-skill", () => Engine.editSkill(home, skillRef(input), input.content), call),
          flag: (input, call) => decide("flag", async () => Engine.setFlag(home, skillRef(input), input.flag, input.value), call),
          forget: (input, call) => decide("forget", () => Engine.forget(home, skillRef(input), "user"), call),
          unarchive: (input, call) => decide("unarchive", async () => Engine.unarchive(home, skillRef(input)), call),
          dismiss: (input, call) => decide("dismiss", async () => Engine.setFlag(home, skillRef(input), "hidden", true), call),
          saveFact: (input, call) => decide("save-fact", () => Engine.editFact(home, placeOf(input), input.old, input.text), call),
          removeFact: (input, call) => decide("remove-fact", () => Engine.removeFact(home, placeOf(input), input.text), call),
          restore: (input, call) => decide("restore", () => Engine.restore(home, input.snapshot), call),
          configure: (input, call) => decide("configure", () => Engine.configure(home, input), call),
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

const applied = (entry: string) =>
  `Applied: the user has automatic changes on. It starts working with the next session, they see a notice with Undo, and \`/learn rollback ${entry}\` takes it back.`

/** The body a load gives, followed by the skill's support files and how to read one. */
const withSupport = (name: string, body: string, files: readonly string[]) =>
  files.length === 0
    ? body
    : `${body}\n\n## Support files\nRead one when a step needs it, with tools.molly.learn.read_file({ skill: "${name}", file }). Scripts are kept as text: nothing runs them for you.\n${files.map((file) => `- ${file}`).join("\n")}`

function toInput(
  kind: "create" | "patch" | "write_file" | "remove_file",
  input: { name: string; description?: string; body?: string; find?: string; replace?: string; file?: string; content?: string },
): Engine.Input | { reason: string } {
  if (kind === "write_file" || kind === "remove_file") {
    if (input.file === undefined) return { reason: "A support file needs `file`." }
    if (kind === "write_file" && !input.content) return { reason: "Writing a support file needs `content`." }
    return { kind: "skill_file", name: input.name, file: input.file, content: kind === "write_file" ? input.content! : null }
  }
  if (kind === "create") {
    if (!input.description || !input.body) return { reason: "Creating a skill needs `description` and `body`." }
    return { kind: "skill_create", name: input.name, description: input.description, body: input.body }
  }
  if (input.find === undefined || input.replace === undefined) return { reason: "Patching a skill needs `find` and `replace`." }
  return { kind: "skill_patch", name: input.name, find: input.find, replace: input.replace, description: input.description }
}

const kindLabel = (candidate: Engine.Candidate) =>
  candidate.fact ? "fact" : candidate.file ? (candidate.remove ? "remove file" : "file") : candidate.kind === "skill_create" ? "new skill" : "patch"

const warnings = (candidate: Engine.Candidate) =>
  candidate.checks.lint.warnings.length === 0 ? "" : `\nLint warnings: ${candidate.checks.lint.warnings.join("; ")}`

export type { SessionMessage }
