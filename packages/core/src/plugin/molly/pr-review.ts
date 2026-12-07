export * as PrReview from "./pr-review.js"

import { MollyGit } from "@opencode/schema/molly-git"
import { MollyReview } from "@opencode/schema/molly-review"
import { Duration, Effect, Queue, Semaphore } from "effect"
import { JudgeDigest } from "./judge-digest.js"
import { JudgeModels } from "./judge-models.js"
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

/** The Claude subscription is never used for the review: it is the person's seat, not an API they pay by the token. */
export const EXCLUDED_PROVIDER = "claude-agent"
/** The other seat-based providers: a call there has no price to hold a limit against. */
export const EXCLUDED_PROVIDERS: ReadonlySet<string> = new Set([EXCLUDED_PROVIDER, "github-copilot", "google-ai-plan"])
/**
 * A model that thinks before it answers can write many times the tokens the limit assumed, and the call cannot be capped in
 * its output. Models whose name says so are not chosen.
 */
/**
 * The hosted free models of OpenCode need no key, so every install has them; a private diff is not sent to one unless the person
 * chose it in Settings. "Without a key the review is quietly off" depends on this.
 */
export const KEYLESS_PROVIDER = "opencode"
export const REASONING_NAME = /(^|[-_/.:])(o[1-9]|r1|reasoner|reasoning|thinking|think)([-_/.:]|$)/i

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
/** How many models are called for one review: one, so a review costs at most the limit (a second call would double it). */
export const TRIES = 1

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
 */
export function fit(diff: string, chars: number): { readonly text: string; readonly partial: boolean } {
  const safe = JudgeDigest.escape(JudgeDigest.redact(diff.slice(0, MAX_DIFF_CHARS)))
  const whole = diff.length <= MAX_DIFF_CHARS && safe.length <= chars
  if (whole) return { text: safe, partial: false }
  const head = safe.slice(0, chars)
  const lines = head.lastIndexOf("\n")
  return { text: lines > chars / 2 ? head.slice(0, lines) : head, partial: true }
}

export function promptOf(diff: string): string {
  return PROMPT.replace("${max}", () => String(MollyReview.MAX_FINDINGS)).replace("${diff}", () => `<untrusted_diff>\n${diff}\n</untrusted_diff>`)
}

/** The models to try, best first. Never a Claude subscription model, whatever the worker is or the person's file says. */
export function choose(input: {
  readonly worker?: { readonly providerID: string; readonly id: string } | undefined
  readonly available: ReadonlyArray<Listed>
  readonly configured?: string | undefined
}): ReadonlyArray<Listed> {
  const chosenByPerson = (model: Listed) => input.configured === `${model.providerID}/${model.id}`
  const usable = input.available.filter(
    (model) =>
      !EXCLUDED_PROVIDERS.has(model.providerID) &&
      model.enabled !== false &&
      !REASONING_NAME.test(model.id) &&
      (model.providerID !== KEYLESS_PROVIDER || chosenByPerson(model)),
  )
  const chosen = JudgeModels.choose({
    ...(input.worker ? { worker: input.worker } : {}),
    available: usable.map((model) => ({ providerID: model.providerID, id: model.id, ...(model.family ? { family: model.family } : {}) })),
    configured: input.configured ? [input.configured] : [],
    sameProviderOnly: false,
    limit: TRIES + 1,
  })
  return chosen.flatMap((choice) => {
    const found = usable.find((model) => model.providerID === choice.providerID && model.id === choice.id)
    return found ? [found] : []
  })
}

const refused = (error: unknown): boolean => typeof error === "object" && error !== null && typeof (error as { _tag?: unknown })._tag === "string" && (error as { _tag: string })._tag.endsWith("RefusedError")

// ---- one review ------------------------------------------------------------------------------------------------------------

export interface Host {
  readonly now: Effect.Effect<number>
  readonly models: Effect.Effect<ReadonlyArray<Listed>>
  /** The text of a model's reply; fails when the call fails or a spend cap refuses it. */
  readonly generate: (prompt: string, model: { readonly providerID: string; readonly id: string }) => Effect.Effect<string, unknown>
  /** The model the session's agent works with, so the reviewer can be another family. */
  readonly worker: (sessionID: string) => Effect.Effect<{ readonly providerID: string; readonly id: string } | undefined>
  readonly directory: (sessionID: string) => Effect.Effect<string | undefined>
  /** The pull request the session is tied to now, if any. */
  readonly tied: (sessionID: string) => Effect.Effect<{ readonly url: string; readonly ref: MollyGit.Ref } | undefined>
  /** `partial`: the forge gave only the first part of a long diff. */
  readonly readDiff: (ref: MollyGit.Ref, directory: string | undefined) => Effect.Effect<{ readonly text: string; readonly partial?: true } | { readonly failed: string }>
  /** Tells the window the review changed. */
  readonly changed: Effect.Effect<void>
  readonly file: () => string
}

export interface Outcome {
  readonly status: "done" | "skipped"
  readonly reason?: MollyReview.Reason
  readonly model?: string
  readonly partial?: boolean
  readonly findings: ReadonlyArray<MollyReview.Finding>
}

const skipped = (reason: MollyReview.Reason): Outcome => ({ status: "skipped", reason, findings: [] })

/** Reads one pull request's diff with a model, within the limit, and returns the findings or why there are none. Never fails. */
export const read = Effect.fn("PrReview.read")(function* (
  host: Pick<Host, "models" | "generate" | "readDiff" | "worker">,
  input: { readonly sessionID: string; readonly ref: MollyGit.Ref; readonly directory: string | undefined; readonly settings: MollyReview.Settings },
) {
  const available = yield* host.models.pipe(Effect.orElseSucceed(() => [] as ReadonlyArray<Listed>))
  const choices = choose({ worker: yield* host.worker(input.sessionID), available, configured: input.settings.model })
  if (choices.length === 0) return skipped("no-model")
  const diff = yield* host.readDiff(input.ref, input.directory)
  if ("failed" in diff) return skipped("no-diff")
  if (diff.text.trim() === "") return { status: "done", findings: [] } satisfies Outcome

  let reason: MollyReview.Reason = "limit"
  let tried = 0
  for (const model of choices) {
    if (tried >= TRIES) break
    const chars = budget({ price: priceOf(model), limit: input.settings.maxCost, ...(model.limit ? { context: model.limit.context } : {}) })
    // This model would cost more than the limit even for a short diff; a cheaper one may not.
    if (chars === 0) continue
    tried++
    const sent = fit(diff.text, chars)
    const label = `${model.providerID}/${model.id}`
    // The diff leaves for this provider, so the log says which one got it.
    yield* Effect.logInfo("sending a pull request diff for review", { providerID: model.providerID, modelID: model.id, characters: sent.text.length })
    const reply = yield* host.generate(promptOf(sent.text), model).pipe(Effect.timeout(CALL_TIMEOUT), Effect.result)
    if (reply._tag === "Failure") {
      // A spend cap that says no is a quiet end, not another model's turn: the caps are the person's.
      if (refused(reply.failure)) return { ...skipped("cap"), model: label }
      reason = "error"
      continue
    }
    const findings = MollyReview.parseFindings(reply.success)
    if (findings === undefined) {
      reason = "unreadable"
      continue
    }
    return { status: "done", model: label, ...(sent.partial || diff.partial ? { partial: true } : {}), findings } satisfies Outcome
  }
  return skipped(reason)
})

// ---- the reviewer: a queue and a worker -----------------------------------------------------------------------------------

// One lock for the review file, like the pull requests' file: the plugin starts once per location and they share the file.
export const lock = Semaphore.makeUnsafe(1)
export const exclusive = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Semaphore.withPermit(lock))

export interface Request {
  readonly url: string
  readonly headSha: string
  /** The person asked for this review: a commit that was reviewed is reviewed again. */
  readonly force?: boolean
}

export interface Reviewer {
  /** Asks for a review of the session's pull request at this commit. The newest request of a session replaces an older one waiting. */
  readonly schedule: (sessionID: string, request: Request) => Effect.Effect<void>
  /** The worker: take a request, review, store, tell the window. Runs for the life of the plugin. */
  readonly work: Effect.Effect<never>
  /** Whether the review would run for a session now: not switched off, by the person, a repository or the environment. */
  readonly active: (directory: string | undefined) => Effect.Effect<boolean>
}

export const make = Effect.fnUntraced(function* (host: Host) {
  const pending = new Map<string, Request>()
  const queue = yield* Queue.unbounded<string>()
  const reviewing = new Set<string>()

  const settingsOf = (directory: string | undefined) => Effect.promise(() => PrReviewSettings.effective(directory))
  const load = () => Effect.promise(() => PrReviewStore.load(host.file()))
  const save = (state: PrReviewStore.State) => Effect.promise(() => PrReviewStore.save(host.file(), state))

  const active = (directory: string | undefined) =>
    settingsOf(directory).pipe(
      Effect.map(({ settings, off }) => settings.enabled && off === undefined),
      Effect.orElseSucceed(() => false),
    )

  const schedule = (sessionID: string, request: Request) =>
    Effect.gen(function* () {
      pending.set(sessionID, request)
      yield* Queue.offer(queue, sessionID)
    })

  /** Marks the review as running, unless this commit needs none. Returns what the file held, or undefined when there is nothing to do. */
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
          dismissed: same ? entry.dismissed : [],
          posted: same ? entry.posted : [],
        }
        yield* save({ ...state, entries: { ...state.entries, [sessionID]: claimed } })
        // What a finished review of this commit held, so "Review again" that cannot run does not throw the notes away.
        return { claimed, prior: sameCommit && entry.review.status === "done" ? entry.review : undefined }
      }),
    )

  const finish = (sessionID: string, claimed: MollyReview.Entry, outcome: Outcome, prior: MollyReview.Review | undefined) =>
    exclusive(
      Effect.gen(function* () {
        const state = yield* load()
        const entry = state.entries[sessionID]
        // The review was replaced (a newer commit began, the session was untied or deleted) while this one read.
        if (!entry || entry.review.url !== claimed.review.url || entry.review.headSha !== claimed.review.headSha || entry.review.startedAt !== claimed.review.startedAt) return false
        const now = yield* host.now
        if (outcome.status === "skipped" && prior) {
          yield* save({ ...state, entries: { ...state.entries, [sessionID]: { ...entry, review: prior } } })
          return true
        }
        const attempts = (entry.review.attempts ?? 0) + (outcome.reason === "error" ? 1 : 0)
        const review: MollyReview.Review = {
          ...entry.review,
          ...(attempts > 0 ? { attempts } : {}),
          status: outcome.status,
          ...(outcome.reason ? { reason: outcome.reason } : {}),
          ...(outcome.model ? { model: outcome.model } : {}),
          ...(outcome.partial ? { partial: true } : {}),
          finishedAt: now,
          findings: outcome.findings,
        }
        yield* save({ ...state, entries: { ...state.entries, [sessionID]: { ...entry, review } } })
        return true
      }),
    )

  const handle = (sessionID: string) =>
    Effect.gen(function* () {
      const request = pending.get(sessionID)
      if (!request) return
      // A review of this session is running: its request stays, and the end of that review picks it up.
      if (reviewing.has(sessionID)) return
      pending.delete(sessionID)
      reviewing.add(sessionID)
      yield* Effect.gen(function* () {
        const directory = yield* host.directory(sessionID)
        const { settings, off } = yield* settingsOf(directory)
        if (!settings.enabled || off !== undefined) return
        // Only the pull request the session is tied to now: a request that waited while the person untied it is dropped.
        const tied = yield* host.tied(sessionID)
        if (!tied || tied.url !== request.url) return
        const taken = yield* claim(sessionID, request)
        if (!taken) return
        const { claimed, prior } = taken
        yield* host.changed
        const outcome = yield* read(host, { sessionID, ref: tied.ref, directory, settings })
        if (yield* finish(sessionID, claimed, outcome, prior)) yield* host.changed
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

  // One worker, one review at a time: the reviews are in the background, and one model call after another is cheap on the person's limits.
  const work = Effect.forever(Queue.take(queue).pipe(Effect.flatMap(handle)))

  return { schedule, work, active } satisfies Reviewer
})
