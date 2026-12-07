import { batch, createEffect, createMemo, createSignal, on, onCleanup } from "solid-js"
import { createStore, produce, reconcile } from "solid-js/store"
import type { Data } from "@opencode/client/solid"
import type { RpcCallOptions, RpcClient } from "@opencode/client/promise"
import { MollyGit } from "@opencode/schema/molly-git"
import { MollyReview } from "@opencode/schema/molly-review"
import { SessionMessage } from "@opencode/schema/session-message"
import { refusalMessage } from "../environments/client"
import { REPLY_SOURCE } from "../adapter/turns"
import { available, live, prOf, type QuietPr } from "./view"

type Rpc = Omit<RpcClient<typeof MollyGit.Definition>, "events"> & {
  readonly events?: Pick<RpcClient<typeof MollyGit.Definition>["events"], "on">
}

/** At most this many pull requests are looked at in one round: a window with hundreds of old sessions does not ask for all. */
const ROUND_LIMIT = 25

/** The sessions that are not on screen are looked at every this many rounds. */
const SIDEBAR_EVERY = 4

/** The first look after the window comes back to the front, so a stale chip does not sit there a minute. */
const WAKE_MS = 1_500

export type GitState = ReturnType<typeof createServerGitState>

/**
 * A server's pull requests for the window: the ties the server holds (`molly.git`), kept in a store the header, the sidebar
 * and the next-step box read, and the one place that asks for news. It asks about the pull requests that can still change,
 * one after another, at a rhythm that stretches while nothing happens and stops while the window is hidden
 * (`MollyGit.pollDelay`). The server decides what is news, once; this turns it into a notification and, when the person
 * turned Auto-fix on, a "fix CI" turn. Nothing here merges: the Merge button is the person's, behind a confirmation.
 */
export function createServerGitState(input: {
  /** What of the server's client the pull requests need: its RPC. The real one is one, so is a fake in a test. */
  api: { readonly rpc: (definition: typeof MollyGit.Definition) => Rpc }
  data: Data
  /**
   * A pull request has news: a failing CI, a conflict, new comments, merged or closed. `detail` tells this news from the
   * next one of its kind (the head commit, the number of comments), so every window can key its notification the same.
   */
  news: (kind: MollyGit.Event["kind"], sessionID: string, detail: string) => void
  /** The session on screen: looked at every round. The others (their marks in the sidebar) are looked at every few rounds. */
  current?: () => string | undefined
}) {
  const rpc = input.api.rpc(MollyGit.Definition)
  const [store, setStore] = createStore<{ items: Record<string, MollyGit.Binding>; loaded: boolean }>({ items: {}, loaded: false })
  const [looking, setLooking] = createSignal<ReadonlySet<string>>(new Set())
  // What the background review found for each session's pull request: read from the server, never computed here.
  const [reviews, setReviews] = createStore<Record<string, MollyReview.Entry>>({})

  const options = (sessionID: string): RpcCallOptions | undefined => {
    const directory = input.data.session.get(sessionID)?.location.directory

    return directory ? { location: { directory } } : undefined
  }

  const call = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (failure) {
      const message = refusalMessage(failure)

      throw message === undefined ? failure : new Error(message)
    }
  }

  const put = (binding: MollyGit.Binding) => setStore("items", binding.sessionID, reconcile(binding))

  // Reads can overlap (a look, a click, an event); only the newest one to be asked counts, so an old answer never shows what is gone.
  let reviewRead = 0

  const loadReviews = async () => {
    const mine = ++reviewRead
    // A server without the review (an older build) has none, and that is not an error.
    const found = await rpc.reviews({}).catch(() => undefined)

    if (found && mine === reviewRead) setReviews(reconcile(Object.fromEntries(found.reviews.map((entry) => [entry.sessionID, entry]))))
  }

  const load = async () => {
    void loadReviews()
    const list = await rpc.list({}).catch(() => undefined)

    // A server without the RPC (an older build) has no pull requests to show, and that is not an error.
    if (!list) return setStore("loaded", true)
    batch(() => {
      setStore("items", reconcile(Object.fromEntries(list.bindings.map((binding) => [binding.sessionID, binding]))))
      setStore("loaded", true)
    })
  }

  const binding = (sessionID: string): MollyGit.Binding | undefined => {
    start()

    return store.items[sessionID]
  }

  const review = (sessionID: string): MollyReview.Entry | undefined => {
    start()

    return reviews[sessionID]
  }

  const pr = (sessionID: string): QuietPr | undefined => {
    start()
    const found = store.items[sessionID]

    return found ? prOf(found) : undefined
  }

  // ---- sending the person's own message ---------------------------------------------------------------------------

  const send = (sessionID: string, text: string, metadata?: Record<string, string | boolean>) => {
    const request = {
      id: SessionMessage.ID.create(),
      sessionID,
      // Behind a turn that is running, so the agent finishes what it is doing first.
      delivery: input.data.session.status(sessionID) === "running" ? ("queue" as const) : ("steer" as const),
      text,
    }

    return input.data.session.prompt(metadata ? { ...request, metadata } : request)
  }

  /** What a button does, except Merge: it sends the action's fixed message. */
  const run = (sessionID: string, action: Exclude<MollyGit.Action, "merge">, remoteForge?: MollyGit.Host) => {
    const found = binding(sessionID)

    // The failed jobs are named by id (numbers the server checked), so the agent reads their logs itself.
    const failedJobs = (found?.snapshot?.ci.checks ?? []).flatMap((check) => (check.state === "fail" && check.id ? [check.id] : []))

    return send(sessionID, MollyGit.actionPrompt(action, found ? { ...found.ref, failedJobs } : undefined, remoteForge), { source: "molly.git", action })
  }

  // ---- looking ---------------------------------------------------------------------------------------------------------

  const settle = (sessionID: string, events: readonly MollyGit.Event[], snapshot: MollyGit.Snapshot | undefined) => {
    for (const event of events) {
      input.news(event.kind, sessionID, event.kind === "comments" ? String(snapshot?.comments ?? 0) : (snapshot?.headSha ?? ""))

      // Auto-fix: the server said it is on and has attempts left. Only the person turns it on, and only here does it act.
      if (event.kind === "ci-failed" && event.autoFix === true)
        void run(sessionID, "fix_ci").then(
          // Counted only now that the message went: a send that failed leaves the attempts as they were.
          () => rpc.autoFixStarted({ sessionID }, options(sessionID)).then(() => undefined, () => undefined),
          () => undefined,
        )
    }
  }

  const refresh = async (sessionID: string) => {
    if (looking().has(sessionID)) return { changed: false, failed: false }
    setLooking((set) => new Set(set).add(sessionID))

    try {
      const before = JSON.stringify(store.items[sessionID]?.snapshot && { ...store.items[sessionID]!.snapshot, fetchedAt: 0 })
      const answer = await call(() => rpc.refresh({ sessionID }, options(sessionID)))

      put(answer.binding)
      settle(sessionID, answer.events, answer.binding.snapshot)
      // A look may have started a review: the server holds it, and the window reads it (a file, no network).
      void loadReviews()
      const after = JSON.stringify(answer.binding.snapshot && { ...answer.binding.snapshot, fetchedAt: 0 })

      return { changed: before !== after || answer.events.length > 0, failed: answer.binding.error !== undefined }
    } catch {
      return { changed: false, failed: true }
    } finally {
      setLooking((set) => {
        const next = new Set(set)
        next.delete(sessionID)

        return next
      })
    }
  }

  const watched = createMemo(() =>
    Object.values(store.items)
      // An archived session is done with: nothing to watch, and no turn for Auto-fix to start in it.
      .filter((item) => input.data.session.get(item.sessionID)?.time.archived === undefined && (item.snapshot === undefined || live(prOf(item))))
      .map((item) => item.sessionID),
  )

  // A round looks at most ROUND_LIMIT of them, and the next round at the ones after those, so none is left out for good.
  let cursor = 0

  let rounds = 0

  const nextRound = () => {
    const shown = input.current?.()
    // The open session is what the person watches; a sidebar mark can be a few minutes old.
    const all = watched().filter((id) => id === shown || rounds % SIDEBAR_EVERY === 0)

    rounds += 1

    if (all.length <= ROUND_LIMIT) return all
    const start = cursor % all.length

    cursor = start + ROUND_LIMIT

    return [...all.slice(start), ...all.slice(0, start)].slice(0, ROUND_LIMIT)
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  let quiet = 0
  let failures = 0
  let disposed = false

  const hidden = () => typeof document !== "undefined" && document.hidden

  const schedule = (after?: number) => {
    clearTimeout(timer)
    timer = undefined

    if (disposed || watched().length === 0) return
    const delay = after ?? MollyGit.pollDelay({ quiet, failures, hidden: hidden() })

    // A hidden window does not ask at all; the visibility handler starts it again.
    if (delay === undefined) return
    timer = setTimeout(round, delay)
  }

  const round = async () => {
    timer = undefined

    if (hidden()) return schedule()
    const results = []

    for (const sessionID of nextRound()) results.push(await refresh(sessionID))

    if (disposed) return
    const changed = results.some((result) => result.changed)
    const failed = results.length > 0 && results.every((result) => result.failed)

    // News or a good look starts the rhythm over; nothing new stretches it; every look failing slows it down.
    quiet = changed ? 0 : quiet + 1
    failures = failed ? failures + 1 : 0
    schedule()
  }

  const wake = () => {
    if (hidden()) return
    quiet = 0
    failures = 0
    schedule(WAKE_MS)
  }

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", wake)
    onCleanup(() => document.removeEventListener("visibilitychange", wake))
  }

  // Start (or stop) when the set of pull requests worth watching changes.
  createEffect(
    on(
      () => watched().join("\n"),
      (key, previous) => {
        if (key === "") return clearTimeout(timer)

        if (previous === undefined || previous === "") quiet = 0
        schedule(previous === key ? undefined : WAKE_MS)
      },
    ),
  )

  // Nothing is asked of the server until something reads a pull request (a sidebar row, a session's header): a window with no
  // sessions, or a server without the RPC, makes no call for it at start.
  let stopEvents: (() => void) | undefined
  let started = false

  const start = () => {
    if (started || disposed) return
    started = true
    stopEvents = rpc.events?.on("changed", () => void load())
    void load()
  }

  onCleanup(() => {
    disposed = true
    clearTimeout(timer)
    stopEvents?.()
  })

  // ---- what the person does ----------------------------------------------------------------------------------------------

  return {
    /** The ties the server holds have been read at least once. */
    loaded: () => {
      start()

      return store.loaded
    },
    binding,
    pr,
    /** A look at this pull request is under way. */
    looking: (sessionID: string) => looking().has(sessionID),
    refresh,
    /** Which actions make sense for the session now (`available`). */
    available: (sessionID: string) => available(pr(sessionID)),
    /** The repository the session's folder pushes to, or why molly cannot use its remote (a port on a forge that cannot take one). */
    detect: async (sessionID: string) => call(() => rpc.detect({ sessionID }, options(sessionID))),
    /** The open pull request from this branch, where molly may ask on its own: what the link field offers. */
    find: async (sessionID: string, branch: string) => (await call(() => rpc.find({ sessionID, branch }, options(sessionID)))).ref,
    /** `branch` is set for a pull request the agent opened (not the person's own link): the server then also checks it. */
    bind: async (sessionID: string, target: string, branch?: string) => {
      put(await call(() => rpc.bind(branch === undefined ? { sessionID, target } : { sessionID, target, branch }, options(sessionID))))
      wake()
    },
    unbind: async (sessionID: string) => {
      await call(() => rpc.unbind({ sessionID }, options(sessionID)))
      setStore("items", produce((items) => void delete items[sessionID]))
    },
    /** Only the person's own switch: the agent has no way to this call. */
    setAutoFix: async (sessionID: string, enabled: boolean) => put(await call(() => rpc.setAutoFix({ sessionID, enabled }, options(sessionID)))),
    /** Merges the bound pull request: `seen` is what the person confirmed (this pull request at this commit); the server checks it again. */
    merge: async (sessionID: string, method: MollyGit.MergeMethod, seen: { url: string; headSha: string }) =>
      put(await call(() => rpc.merge({ sessionID, method, url: seen.url, headSha: seen.headSha }, options(sessionID)))),
    /** A reply of the next-step box: sent as the person's own message. */
    reply: (sessionID: string, text: string) => send(sessionID, text, { source: REPLY_SOURCE }),
    /** The fixed message of an action button (not Merge). */
    run,
    /** What the background review found for this session's pull request, as the server holds it. */
    review,
    /** The person asks for a new review of the pull request's last commit. */
    reviewNow: async (sessionID: string) => {
      await call(() => rpc.reviewNow({ sessionID }, options(sessionID)))
      await loadReviews()
    },
    /** The person dismisses findings: they stay dismissed for this pull request. */
    reviewDismiss: async (sessionID: string, ids: readonly string[]) => {
      await call(() => rpc.reviewDismiss({ sessionID, ids }, options(sessionID)))
      await loadReviews()
    },
    /** The person's click posts the chosen findings to the pull request as one comment; `seen` is what they were looking at, and the server checks it again. */
    reviewPost: async (sessionID: string, ids: readonly string[], seen: { url: string; headSha: string }) => {
      await call(() => rpc.reviewPost({ sessionID, ids, url: seen.url, headSha: seen.headSha }, options(sessionID)))
      await loadReviews()
    },
    /**
     * The person's click sends the chosen findings to the session's agent, as their own message with the review's own source. The text is
     * the fixed frame with the notes escaped in a marked block (`MollyReview.fixPrompt`).
     */
    reviewFix: (sessionID: string, findings: readonly MollyReview.Finding[], readAt?: { readonly headSha: string; readonly stale: boolean }) =>
      send(sessionID, MollyReview.fixPrompt(findings, readAt), { source: MollyReview.FIX_SOURCE }),
  }
}
