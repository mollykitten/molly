export * as IdleCompactionPlugin from "./idle-compaction.js"

import { define } from "@opencode/plugin/effect/plugin"
import type { Session } from "@opencode/schema/session"
import { withoutParentSpan } from "@opencode/util/observability/tracing"
import { Cause, Clock, DateTime, Effect, FiberMap, Stream } from "effect"
import { Database } from "../../database/database.js"
import { Flag } from "../../flag.js"
import { SessionCompaction } from "../../session/compaction.js"
import { SessionContext } from "../../session/context.js"
import { SessionExecution } from "../../session/execution.js"
import { SessionHistory } from "../../session/history.js"
import type { SessionMessage } from "../../session/message.js"

/** The share of the automatic compaction threshold a context has to reach to be compacted while idle. */
export const IDLE_CONTEXT_SHARE = 0.5
/**
 * How long before the prompt cache of the latest response expires the summary request goes out: 4 minutes after it for
 * a model without `cache.ttl`. Above compaction's own margin, below which it starts no background summary.
 */
export const IDLE_CACHE_MARGIN = 60_000

/**
 * Compacts a root session's context while it sits idle: once per idle period, shortly before the prompt cache expires,
 * it writes the summary in the background and then applies it while the session is held idle. No turn runs, so the
 * session does not turn busy or unread, and a prompt that arrives meanwhile drops the summary. Timers live in memory, so
 * a restarted server arms none until a session's next turn ends.
 */
export const Plugin = define({
  id: "molly.idle-compaction",
  effect: Effect.fn(function* (ctx) {
    const flags = yield* Flag.Service
    const compaction = yield* SessionCompaction.Service
    const contexts = yield* SessionContext.Service
    const execution = yield* SessionExecution.Service
    const db = (yield* Database.Service).db
    const timers = yield* FiberMap.make<Session.ID>()

    // What the next step would send, read without admitting instruction updates to the history.
    const load = Effect.fnUntraced(function* (sessionID: Session.ID) {
      const selected = yield* contexts.select(sessionID)
      // The primary model, as for a step: the cached prefix was written for it.
      const model = yield* contexts.resolveModel(selected.session, { kind: "primary", agent: selected.agent.id })
      const history = yield* SessionHistory.preview(db, sessionID, selected.instructions, model.ref)
      return {
        session: selected.session,
        agent: selected.agent,
        tools: selected.tools,
        model,
        initial: history.initial,
        messages: history.messages,
      }
    })

    // A subagent reports to its parent and is done, and a staged revert is about to drop part of the history.
    const eligible = Effect.fnUntraced(function* (sessionID: Session.ID) {
      const session = yield* ctx.session.get({ sessionID }).pipe(Effect.orDie)
      return !session.parentID && !session.time.archived && !session.revert
    })

    const compactIdle = Effect.fnUntraced(function* (sessionID: Session.ID) {
      if (!(yield* eligible(sessionID))) return
      const ended = yield* load(sessionID)
      const latest = ended.messages.findLast((message) => message.type === "assistant" && message.tokens !== undefined)
      if (!latest) return
      // The cache's lifetime runs from the latest request, not from the end of the turn.
      const due =
        DateTime.toEpochMillis(latest.time.created) +
        SessionCompaction.cacheLifetime(ended.model.cache?.ttl) -
        IDLE_CACHE_MARGIN
      yield* Effect.sleep(Math.max(0, due - (yield* Clock.currentTimeMillis)))

      if ((yield* execution.isActive(sessionID)) || !(yield* eligible(sessionID))) return
      const context = yield* load(sessionID)
      if (!(yield* compaction.summarizeIdle(context, IDLE_CONTEXT_SHARE))) return

      // Only quick reads and writes here: a prompt that arrives meanwhile waits for them.
      const apply = Effect.gen(function* () {
        if (!(yield* eligible(sessionID))) return
        const messages = yield* SessionHistory.load(db, sessionID, context.model.ref)
        if (!sameMessages(context.messages, messages)) return
        yield* compaction.compact({ reason: "idle", context: { ...context, messages } })
      })
      yield* execution.exclusive
        ? execution.exclusive(sessionID, apply).pipe(
            // A turn started first.
            Effect.catchTag("Session.BusyError", () => Effect.void),
          )
        : apply
    })

    yield* ctx.event
      .subscribe({
        types: [
          "session.execution.started",
          "session.execution.succeeded",
          "session.execution.failed",
          "session.execution.interrupted",
          "session.moved",
          "session.archived",
          "session.revert.staged",
          "session.deleted",
        ],
      })
      .pipe(
        Stream.runForEach((event) =>
          Effect.gen(function* () {
            const sessionID = event.data.sessionID
            const ended =
              event.type === "session.execution.succeeded" ||
              event.type === "session.execution.failed" ||
              // A shutdown keeps the turn to resume it, so the session is not idle.
              (event.type === "session.execution.interrupted" && event.data.reason !== "shutdown")
            if (!ended || !(yield* flags.enabled("idle_compaction"))) return yield* FiberMap.remove(timers, sessionID)
            yield* FiberMap.run(
              timers,
              sessionID,
              withoutParentSpan(
                compactIdle(sessionID).pipe(
                  Effect.catchCause((cause) =>
                    Cause.hasInterruptsOnly(cause)
                      ? Effect.failCause(cause)
                      : Effect.logWarning("idle compaction failed", { sessionID, cause }),
                  ),
                ),
              ),
            )
          }),
        ),
        Effect.forkScoped({ startImmediately: true }),
      )
  }),
})

const sameMessages = (before: ReadonlyArray<SessionMessage.Info>, after: ReadonlyArray<SessionMessage.Info>) =>
  before.length === after.length && before.every((message, index) => message.id === after[index].id)
