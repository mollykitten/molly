export * as RoutingPlugin from "./routing.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Agent } from "@opencode/schema/agent"
import { isRunSession } from "@opencode/schema/automation"
import { Model } from "@opencode/schema/model"
import { Provider } from "@opencode/schema/provider"
import { Session } from "@opencode/schema/session"
import { Routing } from "@molly/plugin-team/routing/rpc"
import {
  Ledger,
  RoutingConfig as Config,
  RoutingEscalation as Escalation,
  RoutingRules as Rules,
  RoutingSpend as Spend,
} from "@molly/plugin-team/routing"
import { Cause, DateTime, Deferred, Effect, Exit, Option, Schema, Scope, Stream } from "effect"
import { readFile, stat } from "node:fs/promises"
import path from "node:path"
import { ModelGate } from "../../model-gate.js"
import { SessionTranscriptOnly } from "../../session/transcript-only.js"
import { MollyHome } from "./home.js"

export const PLUGIN_ID = "molly.routing"
/** The permission actions of the two cards. The Quiet approval card recognises them by these names. */
export const ESCALATE_ACTION = "molly.routing.escalate"
export const CAP_ACTION = "molly.routing.cap"

const MAX_DECISIONS = 40
/** The most a settings file may weigh, in bytes. */
const MAX_FILE = 64 * 1024
const ref = (value: Config.Ref) =>
  Model.Ref.make({ providerID: Provider.ID.make(value.providerID), id: Model.ID.make(value.id) })
const text = (value: { readonly providerID: string; readonly id: string }) => `${value.providerID}/${value.id}`
const isAutomation = (id: string) => isRunSession(id as Session.ID)
const decodeDecisions = Schema.decodeUnknownOption(Schema.Array(Routing.Decision))

type Decision = typeof Routing.Decision.Type
type OfferState = "offered" | "accepted" | "declined"

export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const gate = yield* ModelGate.Service
    const scope = yield* Scope.Scope
    const ledger = new Ledger(path.join(MollyHome.routing(), "ledger.jsonl"))

    // ---- configuration -------------------------------------------------------------------------------------------
    // A settings file is a small regular file. A project file is untrusted, and a link to a pipe or a device must not be
    // able to hang every model call of the project, so anything else is read as "no file".
    const read = (file: string) =>
      Effect.tryPromise(async () => {
        const info = await stat(file)
        if (!info.isFile() || info.size > MAX_FILE) throw new Error("not a settings file")
        return readFile(file, "utf8")
      }).pipe(Effect.option)
    const layer = (file: string, warnings: string[]) =>
      read(file).pipe(
        Effect.map((content) =>
          Option.match(content, {
            onNone: () => ({}) as Config.Layer,
            onSome: (value) => {
              const parsed = Config.parse(value)
              if (parsed.warning) warnings.push(`${file}: ${parsed.warning}`)
              return parsed.value
            },
          }),
        ),
      )
    const settings = Effect.fn("RoutingPlugin.settings")(function* (directory: string) {
      const warnings: string[] = []
      const global = yield* layer(path.join(MollyHome.routing(), Config.GLOBAL_FILE), warnings)
      const project = yield* layer(path.join(directory, Config.PROJECT_FILE), warnings)
      const env = Config.fromEnv(process.env)
      // The environment is the user's, like the global file: its caps join the global ones, the lower of each wins.
      const caps = { ...global.caps }
      for (const scopeName of Config.SCOPES) {
        const a = caps[scopeName]
        const b = env.caps?.[scopeName]
        if (b !== undefined) caps[scopeName] = a === undefined ? b : Math.min(a, b)
      }
      return { config: Config.merge({ ...global, caps }, project), warnings }
    })

    // ---- sessions and their roots ---------------------------------------------------------------------------------
    const roots = new Map<string, string>()
    const rootOf = Effect.fn("RoutingPlugin.root")(function* (sessionID: Session.ID) {
      const cached = roots.get(sessionID)
      if (cached) return cached
      const chain: string[] = []
      let current: Session.ID | undefined = sessionID
      for (let hops = 0; current !== undefined && hops < 20; hops++) {
        const known = roots.get(current)
        if (known) {
          for (const id of chain) roots.set(id, known)
          return known
        }
        chain.push(current)
        const info: Session.Info = yield* ctx.session.get({ sessionID: current })
        current = info.parentID
      }
      const root = chain.at(-1) ?? sessionID
      for (const id of chain) roots.set(id, root)
      return root
    })

    // ---- decisions shown in the transcript and the Team section ------------------------------------------------
    const decisionsKey = (root: string) => `decisions:${root}`
    let notify: (sessionID: string) => Effect.Effect<void> = () => Effect.void

    // Accounting and display must never change what a request does: a failure (a full disk, an unreadable home) is
    // logged, and only interruption passes through.
    const safely =
      (label: string) =>
      <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        effect.pipe(
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.failCause(cause)
              : Effect.logWarning(`molly routing: ${label}`, { cause }).pipe(Effect.as(undefined)),
          ),
        ) as Effect.Effect<A | undefined, never, R>

    const decisionsOf = (root: string) =>
      ctx.storage
        .get(decisionsKey(root))
        .pipe(Effect.map((value) => Option.getOrElse(decodeDecisions(value), () => [] as readonly Decision[])))

    // The transcript row. A message written while a session runs is taken into that run and the model answers it, which
    // costs a call, so only an escalation (which the model should know about) is written at once. Everything else waits
    // until the execution ends and is then recorded with `resume: false`: it does not wake the session, and it shows in
    // the transcript from the next turn on. A failure to write a row never changes what the request does.
    //
    // Only an escalation reaches the model. Every other row (a routed or skipped request, a spend note) is for the user:
    // read as user input it misleads the model (a skipped route reads like "that model cannot run here"), so it is
    // marked for the transcript only and no model request includes it.
    const write = (sessionID: Session.ID, line: string, extra: Record<string, unknown>) =>
      ctx.session
        .synthetic({
          sessionID,
          text: `[molly routing] ${line}`,
          description: line,
          metadata: {
            source: "routing",
            ...extra,
            ...(extra.kind === "escalation" ? {} : { [SessionTranscriptOnly.KEY]: true }),
          },
          resume: false,
        })
        .pipe(Effect.ignore, Effect.asVoid)
    const later = new Map<string, Array<{ readonly line: string; readonly extra: Record<string, unknown> }>>()
    const row = (sessionID: Session.ID, line: string, extra: Record<string, unknown>, when: "now" | "later") => {
      if (when === "now") return write(sessionID, line, extra).pipe(Effect.forkIn(scope), Effect.asVoid)
      later.set(sessionID, [...(later.get(sessionID) ?? []), { line, extra }])
      return Effect.void
    }
    yield* ctx.event
      .subscribe({
        types: ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"],
      })
      .pipe(
        Stream.runForEach((event) => {
          const rows = later.get(event.data.sessionID)
          later.delete(event.data.sessionID)
          return Effect.forEach(rows ?? [], (item) => write(event.data.sessionID, item.line, item.extra), {
            discard: true,
          })
        }),
        Effect.forkScoped({ startImmediately: true }),
      )

    const record = Effect.fn("RoutingPlugin.record")(function* (
      sessionID: Session.ID,
      input: Omit<Decision, "at" | "sessionID">,
      options: { readonly transcript?: "now" | "later" | false } = {},
    ) {
      const root = yield* rootOf(sessionID)
      const next: Decision = { ...input, at: Date.now(), sessionID }
      const list = [...(yield* decisionsOf(root)), next].slice(-MAX_DECISIONS)
      yield* ctx.storage.set(decisionsKey(root), list as unknown as Schema.Json)
      if (options.transcript !== false)
        yield* row(sessionID, next.text, { kind: next.kind, outcome: next.outcome }, options.transcript ?? "later")
      yield* notify(root)
    })

    // ---- spend -----------------------------------------------------------------------------------------------------
    const windowsFor = Effect.fn("RoutingPlugin.windows")(function* (root: string | undefined) {
      ledger.refresh()
      const now = Date.now()
      const raisedOf = (scopeName: Config.Scope, key: string) =>
        ctx.storage
          .get(`raised:${scopeName}:${key}`)
          .pipe(Effect.map((value) => (typeof value === "number" ? value : 0)))
      return {
        spent: {
          session: root === undefined ? 0 : ledger.totals.root(root),
          day: ledger.totals.day(now),
          month: ledger.totals.month(now),
        },
        raised: {
          session: root === undefined ? 0 : yield* raisedOf("session", root),
          day: yield* raisedOf("day", Spend.dayKey(now)),
          month: yield* raisedOf("month", Spend.monthKey(now)),
        },
      } satisfies Spend.Windows
    })
    const windowKey = (scopeName: Config.Scope, root: string | undefined) =>
      scopeName === "session"
        ? (root ?? "none")
        : scopeName === "day"
          ? Spend.dayKey(Date.now())
          : Spend.monthKey(Date.now())

    const raiseOnce = (scopeName: Config.Scope, root: string | undefined) =>
      Effect.gen(function* () {
        const key = `raised:${scopeName}:${windowKey(scopeName, root)}`
        const current = yield* ctx.storage.get(key)
        yield* ctx.storage.set(key, (typeof current === "number" ? current : 0) + 1)
      })

    // A user's "No" is a defect in the permission service on purpose (it must not turn into model-facing tool output),
    // and a "No" with feedback is a typed failure. Either way the card was not accepted. Interruption stays interruption.
    const declined = <E, R>(effect: Effect.Effect<boolean, E, R>) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause) ? Effect.failCause(cause) : Effect.succeed(false),
        ),
      ) as Effect.Effect<boolean, never, R>

    // One card per window at a time: parallel subagents that hit the same cap share the answer.
    const asking = new Map<string, Deferred.Deferred<boolean>>()
    const warned = new Set<string>()

    const capCard = Effect.fn("RoutingPlugin.capCard")(function* (
      sessionID: Session.ID,
      root: string,
      state: Spend.ScopeState,
    ) {
      const key = `${state.scope}:${windowKey(state.scope, root)}`
      const pending = asking.get(key)
      if (pending) return yield* Deferred.await(pending)
      const answer = yield* Deferred.make<boolean>()
      asking.set(key, answer)
      return yield* Effect.gen(function* () {
        const granted = yield* ctx.permission
          .assert({
            sessionID,
            action: CAP_ACTION,
            resources: [state.scope],
            metadata: {
              routing: {
                type: "cap",
                scope: state.scope,
                spent: state.spent,
                limit: state.limit,
                cap: state.cap,
                text: Spend.headerText(state),
              },
            },
          })
          .pipe(Effect.as(true), declined)
        // The answer is the user's. Writing it down is accounting: a failure there must not turn "No" into "go on".
        yield* Effect.gen(function* () {
          if (granted) yield* raiseOnce(state.scope, root)
          yield* record(
            sessionID,
            {
              kind: "cap",
              model: null,
              outcome: granted ? "raised" : "stopped",
              text: granted
                ? `Raised the ${state.scope} cap once: ${Spend.money(state.limit + state.cap)}`
                : `Stopped at the ${state.scope} cap: ${Spend.headerText(state)}`,
            },
            { transcript: "later" },
          )
        }).pipe(safely("could not record the cap decision"))
        return granted
      }).pipe(
        // Whatever happens, including the user ending the session with the card open, the window is released and the
        // calls waiting on this card get an answer (no), so none of them waits for ever.
        Effect.onExit((exit) =>
          Effect.suspend(() => {
            asking.delete(key)
            return Deferred.succeed(answer, Exit.isSuccess(exit) ? exit.value : false)
          }),
        ),
      )
    })

    const SOFT_NOTICE_KEY = "spend-warnings-explained"
    const warnSoft = Effect.fn("RoutingPlugin.warnSoft")(function* (
      sessionID: Session.ID,
      root: string | undefined,
      warnAbove: Config.Caps,
    ) {
      for (const item of Spend.notices(warnAbove, yield* windowsFor(root))) {
        const key = `soft:${item.scope}:${windowKey(item.scope, root)}`
        if (warned.has(key)) continue
        warned.add(key)
        // The first one ever says what this is and where to change it; the later ones are one line.
        const explained = (yield* ctx.storage.get(SOFT_NOTICE_KEY)) === true
        if (!explained) yield* ctx.storage.set(SOFT_NOTICE_KEY, true)
        const line = explained
          ? `Spend warning: ${Spend.noticeText(item)} (warning at ${Spend.money(item.amount)}).`
          : `Spend warnings are on by default: ${Spend.noticeText(item)} (warning at ${Spend.money(item.amount)}). Nothing stops; set your own warnings or hard caps in Settings → Models.`
        yield* record(sessionID, { kind: "cap", model: null, outcome: "offered", text: line }, { transcript: "later" })
      }
    })

    yield* gate.guard((request) =>
      Effect.gen(function* () {
        const session =
          request.sessionID === undefined ? undefined : yield* ctx.session.get({ sessionID: request.sessionID })
        const directory = session ? session.location.directory : ctx.location.directory
        const { config, warnings } = yield* settings(directory)
        // A file that could not be read means no cap from it; say so once, so it does not pass as "no cap".
        for (const warning of warnings)
          if (!warned.has(warning)) {
            warned.add(warning)
            yield* Effect.logWarning("molly routing: ignoring a settings file", { warning })
          }
        const root = request.sessionID === undefined ? undefined : yield* rootOf(request.sessionID)
        // Built-in spend warnings (scopes without a cap): a row in the transcript once per window, never a stop.
        if (request.sessionID !== undefined && Object.keys(config.warnAbove).length > 0)
          yield* warnSoft(request.sessionID, root, config.warnAbove).pipe(safely("could not write a spend warning"))
        if (Object.keys(config.caps).length === 0) return
        const check = Effect.gen(function* () {
          return Spend.stoppedBy(Spend.evaluate(config.caps, yield* windowsFor(root), config.warnAt))
        })
        let stopped = yield* check
        if (!stopped) return
        // Only the user's own main turn may ask. Titles, compactions, reviews, learn and automations stop silently:
        // nobody is there to answer, and a card for background work would only interrupt.
        const interactive =
          request.kind === "primary" &&
          request.sessionID !== undefined &&
          root !== undefined &&
          !isAutomation(request.sessionID)
        if (interactive) {
          // Raising one window can leave another (the day, the month) past its limit: ask for each, until the call may go.
          for (let round = 0; stopped; round++) {
            if (round >= Config.SCOPES.length || !(yield* capCard(request.sessionID!, root!, stopped)))
              return yield* new ModelGate.RefusedError({
                reason: `Spend cap reached (${Spend.headerText(stopped)}, ${stopped.scope}). Raise the cap in your molly routing settings, or continue tomorrow.`,
              })
            stopped = yield* check
          }
          return
        }
        // One log line and one note per window and per root session (a call that belongs to no session has its own key,
        // so it cannot use up the note of a session's).
        const key = `bg:${stopped.scope}:${windowKey(stopped.scope, root)}:${root ?? "none"}`
        if (!warned.has(key)) {
          warned.add(key)
          yield* Effect.logWarning("molly routing: background model calls stopped at the spend cap", {
            scope: stopped.scope,
            spent: stopped.spent,
            limit: stopped.limit,
            kind: request.kind,
          })
          if (request.sessionID !== undefined)
            yield* record(
              request.sessionID,
              {
                kind: "cap",
                model: null,
                outcome: "stopped",
                text: `Background work stopped at the ${stopped.scope} cap: ${Spend.headerText(stopped)}. Raise the cap in Settings → Models, or continue in the next window.`,
              },
              { transcript: "later" },
            )
        }
        return yield* new ModelGate.RefusedError({
          reason: `Spend cap reached (${Spend.headerText(stopped)}, ${stopped.scope}); background work is stopped.`,
        })
      }).pipe(
        // A failure inside the guard must not stop work that has nothing to do with the cap.
        Effect.catch((error) =>
          error instanceof ModelGate.RefusedError
            ? Effect.fail(error)
            : Effect.logWarning("molly routing could not check the spend caps", { error }),
        ),
        Effect.catchDefect((defect) => Effect.logWarning("molly routing could not check the spend caps", { defect })),
      ),
    )

    yield* gate.onUsage((usage) =>
      Effect.sync(() => ledger.append({ kind: "background", cost: usage.cost, model: text(usage.model) })).pipe(
        safely("could not record a model call in the ledger"),
        Effect.asVoid,
      ),
    )

    // Cumulative cost of each session, counted into the ledger as it grows. Subagents and automation runs are sessions,
    // so they are counted the same way and roll up into their root.
    yield* ctx.event.subscribe({ types: ["session.usage.updated"] }).pipe(
      Stream.runForEach((event) =>
        Effect.gen(function* () {
          const session = yield* ctx.session.get({ sessionID: event.data.sessionID })
          const root = yield* rootOf(session.id)
          ledger.record({
            session: session.id,
            root,
            cumulative: Number(event.data.cost),
            created: DateTime.toEpochMillis(session.time.created),
            ...(session.model ? { model: text(session.model) } : {}),
          })
          yield* notify(root)
        }).pipe(safely("could not count a session's spend"), Effect.asVoid),
      ),
      Effect.forkScoped({ startImmediately: true }),
    )

    // ---- escalation ------------------------------------------------------------------------------------------------
    const streaks = new Map<string, Escalation.Streak>()
    const offers = new Map<string, OfferState>()
    const streakOf = (id: string) => streaks.get(id) ?? Escalation.FRESH
    const update = (id: string, next: (streak: Escalation.Streak) => Escalation.Streak) => {
      streaks.set(id, next(streakOf(id)))
    }

    yield* ctx.session.hook("prompt", (event) =>
      Effect.sync(() => {
        streaks.delete(event.sessionID)
        offers.delete(event.sessionID)
      }),
    )
    yield* ctx.tool.hook("execute.after", (event) =>
      Effect.sync(() => update(event.sessionID, (streak) => Escalation.onTool(streak, event.status === "completed"))),
    )
    // The judge speaks only when it sends work back, and its message carries its round: the count of "not done"
    // verdicts since the user last wrote. The transcript is the signal, so the judge needs no change and the count
    // survives a restart.
    const judgeRounds = Effect.fn("RoutingPlugin.judgeRounds")(function* (sessionID: Session.ID) {
      const messages = yield* ctx.session.context({ sessionID })
      const fromJudge = (message: (typeof messages)[number]) =>
        message.type === "synthetic" && (message.metadata as { source?: unknown } | undefined)?.source === "judge"
      const user = messages.findLastIndex((message) => message.type === "user")
      let rounds = 0
      for (const message of messages.slice(user + 1)) {
        if (!fromJudge(message)) continue
        const metadata = (message as { metadata?: { round?: unknown; parked?: unknown } }).metadata
        if (metadata?.parked !== true && typeof metadata?.round === "number") rounds = Math.max(rounds, metadata.round)
      }
      return rounds
    })

    const escalate = Effect.fn("RoutingPlugin.escalate")(function* (
      sessionID: Session.ID,
      step: Extract<Escalation.Step, { action: "ask" | "switch" }>,
      current: Model.Ref,
    ) {
      const target = ref(step.model)
      const why = Escalation.reason(step.why, step.count)
      update(sessionID, Escalation.onOffered)
      let accepted = step.action === "switch"
      if (step.action === "ask") {
        offers.set(sessionID, "offered")
        yield* notify(yield* rootOf(sessionID))
        accepted = yield* ctx.permission
          .assert({
            sessionID,
            action: ESCALATE_ACTION,
            resources: [text(step.model)],
            metadata: {
              routing: { type: "escalate", model: text(step.model), from: text(current), why, count: step.count },
            },
          })
          .pipe(Effect.as(true), declined)
      }
      offers.set(sessionID, accepted ? "accepted" : "declined")
      if (accepted)
        // The session's own model switch: persistent, visible in the picker and valid across providers.
        yield* ctx.session.switchModel({ sessionID, model: target }).pipe(Effect.ignore)
      yield* record(
        sessionID,
        {
          kind: "escalation",
          model: text(step.model),
          outcome: accepted ? "accepted" : "declined",
          text: accepted
            ? `Escalated to ${text(step.model)}${step.action === "switch" ? " (automatic)" : ""}: ${why}`
            : `Stayed on ${text(current)}: you declined ${text(step.model)}`,
        },
        { transcript: accepted ? "now" : "later" },
      )
      return accepted ? target : undefined
    })

    // ---- routing by request kind -----------------------------------------------------------------------------------
    const pending = new Map<string, Rules.Decision>()
    const titleModelIsExplicit = ctx.agent.get({ agentID: Agent.ID.make("title") }).pipe(
      Effect.map((agent) => agent.data.model !== undefined),
      Effect.orElseSucceed(() => false),
    )

    yield* ctx.session.hook("experimental.model.resolve", (event) =>
      Effect.gen(function* () {
        const session = yield* ctx.session.get({ sessionID: event.sessionID })
        const { config } = yield* settings(session.location.directory)
        if (event.kind === "primary") {
          // Nothing to offer without a model, or once it was offered: skip reading the transcript on every step.
          if (config.escalation.model === undefined || streakOf(event.sessionID).offered) return
          const rounds = yield* judgeRounds(event.sessionID).pipe(Effect.orElseSucceed(() => 0))
          update(event.sessionID, (streak) => Escalation.onJudge(streak, rounds))
          const step = Escalation.decide(streakOf(event.sessionID), config, event.model)
          if (step.action === "none") return
          // An automation's run has nobody to answer a card; only the user's own `auto` setting may switch it.
          if (step.action === "ask" && isAutomation(event.sessionID)) return
          const target = yield* escalate(event.sessionID, step, event.model)
          // Only the same provider can change this very request; any other takes effect from the next model call.
          if (target && target.providerID === event.model.providerID) event.model = target
          return
        }
        // A rule for another provider is served by the session provider's model of the same line, which only the
        // catalog knows. A catalog that cannot be read means no such model: the session's own model does the work.
        const available = Rules.needsCatalog(config, event.kind, event.model)
          ? yield* ctx.model.list().pipe(
              Effect.map((result): ReadonlyArray<Rules.Listed> => result.data),
              Effect.orElseSucceed(() => [] as ReadonlyArray<Rules.Listed>),
            )
          : undefined
        const decision = Rules.decide({
          kind: event.kind,
          current: event.model,
          config,
          explicit: event.kind === "title" ? yield* titleModelIsExplicit : false,
          ...(available ? { available } : {}),
        })
        pending.set(`${event.sessionID}:${event.kind}`, decision)
        if (decision.type === "routed") event.model = ref(decision.model)
      }).pipe(safely("could not route a request"), Effect.asVoid),
    )

    // The request hooks run once per real request, so a decision is recorded once, even for a title that resolves twice.
    const settled = (kind: "title" | "compaction" | "generate") => (event: { readonly sessionID: Session.ID }) =>
      Effect.gen(function* () {
        const key = `${event.sessionID}:${kind}`
        const decision = pending.get(key)
        pending.delete(key)
        if (!decision || decision.type === "none") return
        const line = Rules.row(decision)
        if (!line) return
        yield* record(
          event.sessionID,
          {
            kind,
            model: text(decision.model),
            outcome: decision.type === "routed" ? "applied" : "skipped",
            text: line,
          },
          // A skip for another provider is listed in the Team section only, not written into every session.
          { transcript: Rules.quiet(decision) ? false : "later" },
        )
      }).pipe(safely("could not record a routing decision"), Effect.asVoid)
    yield* ctx.session.hook("title", settled("title"))
    yield* ctx.session.hook("compaction", settled("compaction"))
    yield* ctx.session.hook("generate", settled("generate"))

    // The cards are always asked, whatever the user's allow rules say: a spend decision is never pre-approved.
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.sync(() => {
        if (event.action !== ESCALATE_ACTION && event.action !== CAP_ACTION) return
        event.effect = "ask"
      }),
    )

    // ---- data for the header and the Team section -------------------------------------------------------------------
    const state = Effect.fn("RoutingPlugin.state")(function* (sessionID: string) {
      const id = sessionID as Session.ID
      const session = yield* ctx.session.get({ sessionID: id })
      const root = yield* rootOf(id)
      const { config, warnings } = yield* settings(session.location.directory)
      const windows = yield* windowsFor(root)
      const evaluation = Spend.evaluate(config.caps, windows, config.warnAt)
      // A built-in warning amount that was passed shows in the header as an amber line when no cap says anything louder.
      const soft = evaluation.level === "ok" ? (Spend.notices(config.warnAbove, windows)[0] ?? null) : null
      const streak = streakOf(id)
      const rules = Config.KINDS.map((kind) => {
        const model = Rules.target(config, kind)
        return {
          kind,
          model: model ? Config.refText(model) : null,
          state:
            model === undefined
              ? ("unset" as const)
              : config.off.includes(kind)
                ? ("off" as const)
                : ("active" as const),
        }
      })
      const configured =
        Object.keys(config.caps).length > 0 ||
        soft !== null ||
        rules.some((rule) => rule.state !== "unset") ||
        config.escalation.model !== undefined
      return {
        sessionID,
        configured,
        rules,
        escalation: {
          model: config.escalation.model ? Config.refText(config.escalation.model) : null,
          judgeFailures: config.escalation.judgeFailures,
          toolFailures: config.escalation.toolFailures,
          auto: config.escalation.auto,
          streak: { judge: streak.judge, tools: streak.tools },
          state: offers.get(id) ?? ("idle" as const),
        },
        caps: evaluation.scopes.map((item) => ({ ...item })),
        level: soft ? ("warn" as const) : evaluation.level,
        header: soft
          ? { scope: soft.scope, text: Spend.noticeText(soft), level: "warn" as const }
          : evaluation.shown
            ? { scope: evaluation.shown.scope, text: Spend.headerText(evaluation.shown), level: evaluation.shown.level }
            : null,
        backgroundToday: ledger.totals.backgroundDay(Date.now()),
        decisions: [...(yield* decisionsOf(root))],
        warnings,
      } satisfies Routing.State
    })

    const rpc = yield* ctx.rpc
      .register(Routing.Definition, {
        state: (input, call) =>
          state(input.sessionID).pipe(Effect.mapError((error) => call.error("notFound", String(error), {}))),
      })
      .pipe(Effect.orDie)
    notify = (sessionID) => rpc.events.emit("changed", { sessionID }).pipe(Effect.ignore)
  }),
})
