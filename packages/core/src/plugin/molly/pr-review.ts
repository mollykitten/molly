export * as PrReview from "./pr-review.js"

import { MollyGit } from "@opencode/schema/molly-git"
import { MollyReview } from "@opencode/schema/molly-review"
import { Clock, Duration, Effect, Queue, Semaphore } from "effect"
import { JudgeDigest } from "./judge-digest.js"
import { PrReviewSettings } from "./pr-review-settings.js"
import { PrReviewStore } from "./pr-review-store.js"
import PROMPT from "./pr-review.txt"

/**
 * The background review of a session's pull request (`MollyReview` in `@opencode/schema` is the contract). Two parts:
 * the pure part that decides which model reads the diff, how much of the diff it may read for the review's cost limit, and
 * what the model's reply is; and the reviewer, a queue and one worker that read the diff of the newest commit of each
 * session's pull request when the git plugin sees a new head commit.
 *
 * It spends the person's money, so every step that could spend more is bounded before the call: the model is a
 * non-subscription model, the diff is cut to what the limit allows at the model's listed price (an unknown price counts as an
 * expensive one, never as a free one), and a spend cap that refuses the call ends the review quietly. It sends nothing to
 * the forge and nothing to the agent: those are the person's buttons.
 */

/** Which models the review never uses, and why: `MollyReview.unusable` is the one rule for Settings, the server and the reviewer. */
export const EXCLUDED_PROVIDER = MollyReview.EXCLUDED_PROVIDER
export const EXCLUDED_PROVIDERS = MollyReview.EXCLUDED_PROVIDERS
export const REASONING_NAME = MollyReview.REASONING_NAME

/** How long the reviewer waits after it sees a new commit before it reads the diff: a push often comes with more pushes. */
export const DEBOUNCE_MS = 90_000

/** The review's own call and the reply it expects, in tokens, for the cost estimate. */
export const OUTPUT_TOKENS = 2_000
export const FRAME_TOKENS = 700
/** Less than this much diff is not a review, so a limit that leaves less skips the review (`limit`). */
export const MIN_DIFF_TOKENS = 1_500
export const CHARS_PER_TOKEN = 3
/** The most diff text ever read, whatever the limit and the price say. */
export const MAX_DIFF_CHARS = 200_000
/** What a model with no listed price is assumed to cost, in dollars per million tokens: the high end, not zero. */
export const DEFAULT_PRICE = { input: 3, output: 15 } as const
export const CALL_TIMEOUT = Duration.seconds(120)

// ---- the pure part ---------------------------------------------------------------------------------------------------------

/** A model as the plugin API lists it, reduced to what the review needs. */
export interface Listed {
  readonly providerID: string
  readonly id: string
  readonly family?: string
  readonly enabled?: boolean
  readonly cost?: ReadonlyArray<{ readonly input: number; readonly output: number }>
  readonly limit?: { readonly context: number }
}

export interface Price {
  readonly input: number
  readonly output: number
}

/** The dearest listed tier, since the call may land in it; a model with no listed price costs what a strong model costs. */
export function priceOf(model: Pick<Listed, "cost"> | undefined): Price {
  const tiers = model?.cost?.filter((tier) => Number.isFinite(tier.input) && Number.isFinite(tier.output) && tier.input >= 0 && tier.output >= 0) ?? []
  if (tiers.length === 0) return DEFAULT_PRICE
  return { input: Math.max(...tiers.map((tier) => tier.input)), output: Math.max(...tiers.map((tier) => tier.output)) }
}

/** What a call that sends `chars` characters may cost at most, in dollars. */
export function estimate(chars: number, price: Price): number {
  return ((Math.ceil(chars / CHARS_PER_TOKEN) + FRAME_TOKENS) * price.input + OUTPUT_TOKENS * price.output) / 1_000_000
}

/**
 * How many characters of diff one review may send to this model so that the call stays within `limit` dollars, and within the
 * model's own context. 0 means not even a short diff fits (`limit`).
 */
export function budget(input: { readonly price: Price; readonly limit: number; readonly context?: number }): number {
  const afterReply = input.limit * 1_000_000 - OUTPUT_TOKENS * input.price.output
  const byMoney = input.price.input > 0 ? Math.floor(afterReply / input.price.input) - FRAME_TOKENS : Number.POSITIVE_INFINITY
  const byContext = input.context && input.context > 0 ? Math.floor(input.context * 0.6) - FRAME_TOKENS - OUTPUT_TOKENS : Number.POSITIVE_INFINITY
  const tokens = Math.min(byMoney, byContext)
  if (!(tokens >= MIN_DIFF_TOKENS)) return 0
  return Math.min(MAX_DIFF_CHARS, Math.floor(tokens * CHARS_PER_TOKEN))
}

/**
 * The diff as it is sent: credentials hidden, escaped so it cannot close the block it sits in, and cut at a line boundary to
 * `chars`. `partial` says the review read only the start.
 *
 * The credentials are hidden before any cut that could split one: the text is first taken at a line boundary (a credential
 * never spans lines) within what `JudgeDigest.redact` reads whole, and only the redacted text is cut to `chars`. A diff with
 * no line end in that window is never cut mid-line: nothing of it is taken.
 */
export function fit(diff: string, chars: number): { readonly text: string; readonly partial: boolean } {
  const window = Math.min(MAX_DIFF_CHARS, JudgeDigest.REDACT_LIMIT)
  const taken = diff.length <= window ? diff : diff.slice(0, Math.max(diff.lastIndexOf("\n", window), 0))
  const safe = JudgeDigest.escape(JudgeDigest.redact(taken))
  if (taken.length === diff.length && safe.length <= chars) return { text: safe, partial: false }
  const head = safe.slice(0, chars)
  const lines = head.lastIndexOf("\n")
  return { text: lines > chars / 2 ? head.slice(0, lines) : head, partial: true }
}

export function promptOf(diff: string): string {
  return PROMPT.replace("${max}", () => String(MollyReview.MAX_FINDINGS)).replace("${diff}", () => `<untrusted_diff>\n${diff}\n</untrusted_diff>`)
}

/**
 * The model that reads the diff: the one the person picked in Settings, as it is, or none. It is never replaced by another
 * one, cheaper, of another family, or free: a private diff goes only where the person chose to send it. A pick the review
 * cannot use (a subscription, a model that thinks, one that is not connected or is turned off) means no review.
 */
export function choose(input: { readonly available: ReadonlyArray<Listed>; readonly configured?: string | undefined }): Listed | undefined {
  const picked = input.configured ? MollyReview.splitModel(input.configured) : undefined
  if (!picked || MollyReview.unusable(picked.providerID, picked.id)) return undefined
  const found = input.available.find((model) => model.providerID === picked.providerID && model.id === picked.id)
  return found && found.enabled !== false ? found : undefined
}

const refused = (error: unknown): boolean => typeof error === "object" && error !== null && typeof (error as { _tag?: unknown })._tag === "string" && (error as { _tag: string })._tag.endsWith("RefusedError")

// ---- one review ------------------------------------------------------------------------------------------------------------

export interface Host {
  readonly now: Effect.Effect<number>
  readonly models: Effect.Effect<ReadonlyArray<Listed>>
  /** The text of a model's reply; fails when the call fails or a spend cap refuses it. */
  readonly generate: (prompt: string, model: { readonly providerID: string; readonly id: string }) => Effect.Effect<string, unknown>
  readonly directory: (sessionID: string) => Effect.Effect<string | undefined>
  /** The pull request the session is tied to now, if any. */
  readonly tied: (sessionID: string) => Effect.Effect<{ readonly url: string; readonly ref: MollyGit.Ref } | undefined>
  /** `partial`: the forge gave only the first part of a long diff. `tooBig`: the forge refuses to give a diff this large. */
  readonly readDiff: (
    ref: MollyGit.Ref,
    directory: string | undefined,
  ) => Effect.Effect<{ readonly text: string; readonly partial?: true } | { readonly failed: string; readonly tooBig?: true }>
  /** Tells the window the review changed. */
  readonly changed: Effect.Effect<void>
  readonly file: () => string
  /** How long to wait after a new commit before reading it (`DEBOUNCE_MS`); tests set their own. */
  readonly debounceMs?: number
}

export interface Outcome {
  readonly status: "done" | "skipped"
  readonly reason?: MollyReview.Reason
  readonly limit?: MollyReview.Limit
  readonly model?: string
  readonly partial?: boolean
  /** A model was called: the review counts toward the session's daily limit, whatever the call gave. */
  readonly called?: true
  readonly findings: ReadonlyArray<MollyReview.Finding>
}

const skipped = (reason: MollyReview.Reason, limit?: MollyReview.Limit): Outcome => ({ status: "skipped", reason, ...(limit ? { limit } : {}), findings: [] })

/** Reads one pull request's diff with the person's model, within the limit, and returns the findings or why there are none. Never fails. */
export const read = Effect.fn("PrReview.read")(function* (
  host: Pick<Host, "models" | "generate" | "readDiff">,
  input: { readonly sessionID: string; readonly ref: MollyGit.Ref; readonly directory: string | undefined; readonly settings: MollyReview.Settings },
) {
  const available = yield* host.models.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Listed>))
  const model = choose({ available, configured: input.settings.model })
  if (!model) return skipped("no-model")
  const chars = budget({ price: priceOf(model), limit: input.settings.maxCost, ...(model.limit ? { context: model.limit.context } : {}) })
  // The person's model would cost more than the limit even for a short diff: no call, and no other model in its place.
  if (chars === 0) return skipped("limit", "cost")
  const diff = yield* host.readDiff(input.ref, input.directory)
  // A diff the forge will not give is final for this commit: asking again in ten minutes gets the same answer.
  if ("failed" in diff) return diff.tooBig ? skipped("limit", "size") : skipped("no-diff")
  if (diff.text.trim() === "") return { status: "done", findings: [] } satisfies Outcome

  const sent = fit(diff.text, chars)
  // A line longer than the window (a minified bundle, a base64 snapshot) leaves little more than the header: a call would read
  // almost nothing and still cost a run.
  if (sent.partial && sent.text.length < Math.min(chars, diff.text.length) / 2) return skipped("limit", "size")
  const label = `${model.providerID}/${model.id}`
  // The diff leaves for this provider, so the log says which one got it.
  yield* Effect.logInfo("sending a pull request diff for review", { providerID: model.providerID, modelID: model.id, characters: sent.text.length })
  const reply = yield* host.generate(promptOf(sent.text), model).pipe(Effect.timeout(CALL_TIMEOUT), Effect.result)
  if (reply._tag === "Failure") {
    // A spend cap that says no is a quiet end: the caps are the person's. The cap refused before the call, so it is not a run.
    if (refused(reply.failure)) return { ...skipped("cap"), model: label } satisfies Outcome
    return { ...skipped("error"), model: label, called: true } satisfies Outcome
  }
  const findings = MollyReview.parseFindings(reply.success)
  if (findings === undefined) return { ...skipped("unreadable"), model: label, called: true } satisfies Outcome
  return { status: "done", model: label, called: true, ...(sent.partial || diff.partial ? { partial: true } : {}), findings } satisfies Outcome
})

// ---- the reviewer: a queue and a worker -----------------------------------------------------------------------------------

// One lock for the review file, like the pull requests' file: the plugin starts once per location and they share the file.
export const lock = Semaphore.makeUnsafe(1)
export const exclusive = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Semaphore.withPermit(lock))

export interface Request {
  readonly url: string
  readonly headSha: string
  /**
   * The person asked for this review: a commit that was reviewed is reviewed again, at once. The daily limit does not hold it
   * back, and it does not count toward the limit either: the limit is for the reviews nobody asked for.
   */
  readonly force?: boolean
}

export interface Reviewer {
  /**
   * Asks for a review of the session's pull request at this commit. A commit that replaces the one the reviewer last saw for the
   * session waits `DEBOUNCE_MS`, and a newer one in that time takes its place: the last commit of a run of pushes is read, once.
   * The same commit asked again keeps its place and its wait.
   */
  readonly schedule: (sessionID: string, request: Request) => Effect.Effect<void>
  /** The worker: take a request, review, store, tell the window. Runs for the life of the plugin. */
  readonly work: Effect.Effect<never>
  /** Whether the review would run for a session now: on with a picked model, and not switched off by a repository or the environment. */
  readonly active: (directory: string | undefined) => Effect.Effect<boolean>
}

interface Pending extends Request {
  /** When it may run, by the wall clock. */
  readonly due: number
}

export const make = Effect.fnUntraced(function* (host: Host) {
  const pending = new Map<string, Pending>()
  /** The commit the reviewer last saw for each session, so a change of it is told from a first look. */
  const seen = new Map<string, { readonly url: string; readonly headSha: string }>()
  const queue = yield* Queue.unbounded<string>()
  const reviewing = new Set<string>()
  /** Sessions with a timer set for a request that is not due yet. */
  const timers = new Set<string>()
  const debounce = host.debounceMs ?? DEBOUNCE_MS

  const settingsOf = (directory: string | undefined) => Effect.promise(() => PrReviewSettings.effective(directory))
  const load = () => Effect.promise(() => PrReviewStore.load(host.file()))
  const save = (state: PrReviewStore.State) => Effect.promise(() => PrReviewStore.save(host.file(), state))

  const active = (directory: string | undefined) =>
    settingsOf(directory).pipe(
      Effect.map(({ settings, off }) => MollyReview.isOn(settings) && off === undefined),
      Effect.orElseSucceed(() => false),
    )

  const schedule = (sessionID: string, request: Request) =>
    Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis
      const last = seen.get(sessionID)
      seen.set(sessionID, { url: request.url, headSha: request.headSha })
      const waiting = pending.get(sessionID)
      if (request.force) {
        pending.set(sessionID, { ...request, due: now })
        return yield* Queue.offer(queue, sessionID)
      }
      // The window looks every few seconds: the same commit asked again keeps the request that waits (and its click).
      if (waiting && waiting.url === request.url && waiting.headSha === request.headSha) return
      // A new commit of a pull request the reviewer already watched is a push, and a push often comes with more; the first look
      // at a session's pull request (it was just tied, or the server just started) needs no wait.
      const pushed = last !== undefined && last.url === request.url && last.headSha !== request.headSha
      // A click that still waits (the worker was busy) carries over to the newer commit of the same pull request: it runs at once.
      if (waiting?.force && waiting.url === request.url) {
        pending.set(sessionID, { ...request, force: true, due: now })
        return yield* Queue.offer(queue, sessionID)
      }
      pending.set(sessionID, { ...request, due: pushed || (waiting && !waiting.force) ? now + debounce : now })
      yield* Queue.offer(queue, sessionID)
    })

  /**
   * Marks the review as running, unless this commit needs none. A session that had its reviews for the day gets a skipped review
   * (`limit`, `daily`) instead, and no call. Returns what to do next, or undefined when there is nothing to do.
   */
  const claim = (sessionID: string, request: Request) =>
    exclusive(
      Effect.gen(function* () {
        const state = yield* load()
        const entry = state.entries[sessionID]
        const now = yield* host.now
        if (!request.force && !PrReviewStore.wanted(entry, request.url, request.headSha, now)) return undefined
        // A review of this pull request that is already running at this commit is left alone, also when it is another window's.
        if (entry && entry.review.status === "running" && entry.review.url === request.url && entry.review.headSha === request.headSha && now - entry.review.startedAt <= PrReviewStore.STALE_MS) return undefined
        const same = entry?.review.url === request.url
        const sameCommit = same && entry.review.headSha === request.headSha
        // The runs an unlink held come back into the entry, so linking the pull request again does not reset the limit.
        const runs = MollyReview.recentRuns(PrReviewStore.runsOf(state, sessionID), now)
        const rest = PrReviewStore.release(state, sessionID)
        const kept = { dismissed: same ? entry.dismissed : [], posted: same ? entry.posted : [], ...(runs.length > 0 ? { runs } : {}) }
        if (!request.force && runs.length >= MollyReview.DAILY_LIMIT) {
          const capped: MollyReview.Entry = {
            sessionID,
            review: { url: request.url, headSha: request.headSha, status: "skipped", reason: "limit", limit: "daily", startedAt: now, finishedAt: now, findings: [] },
            ...kept,
          }
          yield* save({ ...rest, entries: { ...rest.entries, [sessionID]: capped } })
          return { capped: true as const }
        }
        const claimed: MollyReview.Entry = {
          sessionID,
          review: {
            url: request.url,
            headSha: request.headSha,
            status: "running",
            startedAt: now,
            ...(sameCommit && entry.review.attempts ? { attempts: entry.review.attempts } : {}),
            findings: [],
          },
          ...kept,
        }
        yield* save({ ...rest, entries: { ...rest.entries, [sessionID]: claimed } })
        // What a finished review of this commit held, so "Review again" that cannot run does not throw the notes away.
        return { claimed, prior: sameCommit && entry.review.status === "done" ? entry.review : undefined }
      }),
    )

  const finish = (sessionID: string, claimed: MollyReview.Entry, outcome: Outcome, prior: MollyReview.Review | undefined, force: boolean) =>
    exclusive(
      Effect.gen(function* () {
        const state = yield* load()
        const entry = state.entries[sessionID]
        // The review was replaced (a newer commit began, the session was untied or deleted) while this one read.
        if (!entry || entry.review.url !== claimed.review.url || entry.review.headSha !== claimed.review.headSha || entry.review.startedAt !== claimed.review.startedAt) return false
        const now = yield* host.now
        // A call nobody asked for is a run for the daily limit, whatever it gave.
        const recent = MollyReview.recentRuns(entry.runs, now)
        const runs = outcome.called && !force ? [...recent, now].slice(-MollyReview.DAILY_LIMIT * 2) : recent
        const counted = runs.length > 0 ? { runs } : {}
        const { runs: _old, ...rest } = entry
        if (outcome.status === "skipped" && prior) {
          yield* save({ ...state, entries: { ...state.entries, [sessionID]: { ...rest, ...counted, review: prior } } })
          return true
        }
        const attempts = (entry.review.attempts ?? 0) + (outcome.reason === "error" ? 1 : 0)
        const review: MollyReview.Review = {
          ...entry.review,
          ...(attempts > 0 ? { attempts } : {}),
          status: outcome.status,
          ...(outcome.reason ? { reason: outcome.reason } : {}),
          ...(outcome.limit ? { limit: outcome.limit } : {}),
          ...(outcome.model ? { model: outcome.model } : {}),
          ...(outcome.partial ? { partial: true } : {}),
          finishedAt: now,
          findings: outcome.findings,
        }
        yield* save({ ...state, entries: { ...state.entries, [sessionID]: { ...rest, ...counted, review } } })
        return true
      }),
    )

  const handle = (sessionID: string, request: Request) =>
    Effect.gen(function* () {
      pending.delete(sessionID)
      reviewing.add(sessionID)
      yield* Effect.gen(function* () {
        const directory = yield* host.directory(sessionID)
        const { settings, off } = yield* settingsOf(directory)
        if (!MollyReview.isOn(settings) || off !== undefined) return
        // Only the pull request the session is tied to now: a request that waited while the person untied it is dropped.
        const tied = yield* host.tied(sessionID)
        if (!tied || tied.url !== request.url) return
        const taken = yield* claim(sessionID, request)
        if (!taken) return
        yield* host.changed
        if ("capped" in taken) return
        const { claimed, prior } = taken
        const outcome = yield* read(host, { sessionID, ref: tied.ref, directory, settings })
        if (yield* finish(sessionID, claimed, outcome, prior, request.force === true)) yield* host.changed
      }).pipe(
        Effect.catchCause((cause) => Effect.logWarning("a pull request review failed", { cause })),
        Effect.ensuring(
          Effect.gen(function* () {
            reviewing.delete(sessionID)
            // A newer commit asked while this one read.
            if (pending.has(sessionID)) yield* Queue.offer(queue, sessionID)
          }),
        ),
      )
    })

  /** One request off the queue: run it when it is due and nothing of its session runs, or set a timer for when it is due. */
  const next = (sessionID: string) =>
    Effect.gen(function* () {
      const request = pending.get(sessionID)
      if (!request) return
      // A review of this session is running: its request stays, and the end of that review picks it up.
      if (reviewing.has(sessionID)) return
      const now = yield* Clock.currentTimeMillis
      if (request.due > now) {
        // One timer per session, of the worker's own so it ends with the worker. A newer commit only moves `due` later: the timer
        // that is set wakes first, finds the request not due, and sets the next one.
        if (timers.has(sessionID)) return
        timers.add(sessionID)
        yield* Effect.sleep(Duration.millis(request.due - now)).pipe(
          Effect.andThen(Effect.sync(() => timers.delete(sessionID))),
          Effect.andThen(Queue.offer(queue, sessionID)),
          Effect.forkChild,
        )
        return
      }
      yield* handle(sessionID, request)
    })

  // One worker, one review at a time: the reviews are in the background, and one model call after another is cheap on the person's limits.
  const work = Effect.forever(Queue.take(queue).pipe(Effect.flatMap(next)))

  return { schedule, work, active } satisfies Reviewer
})
