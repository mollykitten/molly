export * as MollyGitPlugin from "./git.js"

import { isSessionID } from "@opencode/plugin-molly-sandbox/session-folders"
import { define } from "@opencode/plugin/effect/plugin"
import { MollyGit } from "@opencode/schema/molly-git"
import { Clock, Effect, Schema, Semaphore, Stream } from "effect"
import { GitCli } from "./git-cli.js"
import { GitStore } from "./git-store.js"
import { MollyHome } from "./home.js"

export const PLUGIN_ID = "molly.git"

// One lock for the file, whichever folder a session runs in: the plugin starts once per location, and they all write one file.
const lock = Semaphore.makeUnsafe(1)

/**
 * Whether a shell request would reach this plugin's RPC. Text, not a boundary (`docs/molly/security-boundary.md`): it
 * turns a plain attempt into a refusal with a reason. What keeps an agent from the RPC is that the API is out of its
 * reach, and that the RPC route is not on Code Mode's list.
 */
export function reachesApi(resource: string): boolean {
  const texts = [resource]
  try {
    texts.push(decodeURIComponent(resource))
  } catch {}
  return texts.some((text) => {
    const plain = text.replace(/\\\r?\n/g, " ").replace(/["'`\\]/g, " ").replace(/\/{2,}/g, "/").toLowerCase()
    return (
      /\/api\/rpc\/molly\.git\/[a-z]/.test(plain) || (/\bopencode\b/.test(plain) && /\brpc\.call\b/.test(plain) && plain.includes("molly.git"))
    )
  })
}

const WRAP_UP_DESCRIPTION = [
  "Fills the next-step box the app shows at the end of your turn: a short recap and, when the user has a decision to make, one question with one or two buttons. Call it once, as the last thing you do in a turn that changed something, ran something, or needs the user's decision. Skip it for a short answer or plain conversation.",
  "",
  "- `recap`: two or three short sentences to the user, up to 300 characters. What is now true or changed, then where it stands, including what is not done or not verified. It must stand on its own: never point at other text in the conversation.",
  "- `ask`: one question, up to 100 characters, only when the next move is the user's: a choice, a go-ahead, an approval. The decision alone, with no reason and without listing the options the buttons give. Leave it out, and the buttons with it, when nothing waits on the user.",
  "- `actions`: one or two buttons, your recommendation first. A button either runs an app action (`action`) or sends the user's reply back to you (`label`, up to 24 characters, the user's own words: \"Yes, fix 1\", \"Not now\").",
  "",
  "App actions: `commit` (you commit the work, without pushing), `create_pr` (you push the branch and open a draft pull request), `fix_ci` (you read the failing checks and fix them), `address_comments` (you go through the review comments), `resolve_conflicts` (you bring the base branch in and resolve), `merge` (the user confirms in a dialog; you never merge). Offer one only when it fits what is true now: a commit when there are uncommitted changes, a pull request when the branch has none, a fix when CI fails.",
  "",
  "The buttons are the user's to press. Do not do what a button offers before they press it.",
].join("\n")

const WrapUpInput = Schema.Struct({
  recap: Schema.String.annotate({ description: "Two or three short sentences, up to 300 characters: what is now true or changed, and where it stands." }),
  ask: Schema.optionalKey(Schema.String.annotate({ description: "One question, up to 100 characters, when the next move is the user's." })),
  actions: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        action: Schema.optionalKey(Schema.Literals(MollyGit.ACTIONS).annotate({ description: "An app action. Leave `label` out." })),
        label: Schema.optionalKey(Schema.String.annotate({ description: "A reply the user sends back, up to 24 characters. Leave `action` out." })),
      }),
    ).annotate({ description: "One or two buttons, your recommendation first." }),
  ),
})

const NO_PR = "This session has no pull request. Bind one first."

/**
 * Git and pull requests of a session (`MollyGit` in `@opencode/schema`): which pull request a session is tied to, a look
 * at it through `gh` or `glab`, what is news, and the merge. The window drives the rhythm and shows the result; this plugin
 * holds the file, runs the tools and decides what is news, so two windows never announce the same failure twice.
 *
 * Nothing here is for an agent: the RPC is the window's, the Auto-fix choice and the merge are the user's click, and the
 * permission hook below turns an agent's plain attempt at the RPC into a refusal. `wrap_up` is the one tool, and it only
 * shows a box: the buttons it asks for are pressed by the user.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const file = () => MollyHome.git()
    const exclusive = <A, E, R>(effect: Effect.Effect<A, E, R>) => effect.pipe(Semaphore.withPermit(lock))

    // The handlers are registered before the emitter exists, so they reach it through this reference.
    let publish: Effect.Effect<void> = Effect.void

    const refuse = <E>(
      call: { readonly error: (type: "invalid", message: string, data: { readonly message: string }) => E },
      message: string,
    ) => Effect.fail(call.error("invalid", message, { message }))

    const plain = (sessionID: string) => isSessionID(sessionID)

    // The ties are a plain record keyed by session id: `constructor` and the like are not ids and not ties.
    const tie = (state: GitStore.State, sessionID: string) => (plain(sessionID) && Object.hasOwn(state.bindings, sessionID) ? state.bindings[sessionID] : undefined)

    const read = () => Effect.promise(() => GitStore.load(file()))
    const write = (state: GitStore.State) => Effect.tryPromise(() => GitStore.save(file(), state)).pipe(Effect.orDie)

    const directoryOf = (sessionID: string) =>
      ctx.session.get({ sessionID: sessionID as never }).pipe(
        Effect.map((session) => session.location.directory as string),
        Effect.option,
      )

    // A session that is deleted takes its tie with it.
    yield* ctx.event.subscribe({ types: ["session.deleted"] }).pipe(
      Stream.runForEach((event) =>
        exclusive(
          Effect.gen(function* () {
            const state = yield* read()
            const id = String(event.data.sessionID)
            if (!tie(state, id)) return
            const { [id]: _removed, ...rest } = state.bindings
            yield* write({ ...state, bindings: rest })
          }),
        ).pipe(Effect.catchCause((cause) => Effect.logWarning("could not drop the pull request of a deleted session", { cause }))),
      ),
      Effect.forkScoped,
    )

    // The permission hook: an agent's plain attempt at this RPC is refused with a reason. (A text check, not the boundary.)
    yield* ctx.permission.hook("evaluate", (event) =>
      Effect.sync(() => {
        if (event.action === "shell" && event.effect !== "deny" && event.resources.some(reachesApi)) {
          event.effect = "deny"
          event.message = "The pull request of a session, Auto-fix and Merge are the user's to change in the app, not through the API by an agent."
        }
      }).pipe(Effect.ignore),
    )

    // The next-step box. It only shows what the agent asked for; the app draws it from this tool call.
    yield* ctx.tool.transform((editor) => {
      editor.add({
        name: "wrap_up",
        description: WRAP_UP_DESCRIPTION,
        input: WrapUpInput,
        options: { codemode: false },
        execute: (input) =>
          Effect.sync(() => {
            const box = MollyGit.wrapUp(input)
            return {
              content: box
                ? "The next-step box is shown to the user. End your turn now, and do not repeat its text."
                : "Nothing was shown: `recap` was empty. Call wrap_up again with a recap.",
            }
          }),
      })
    })

    /** One look at a pull request and what follows from it, under the file's lock. */
    const look = Effect.fn("MollyGit.look")(function* (sessionID: string) {
      const before = yield* read()
      const entry = tie(before, sessionID)
      if (!entry) return undefined
      const now = yield* Clock.currentTimeMillis
      const fetched = yield* Effect.promise(() => GitCli.fetch(entry.ref, now))
      return yield* exclusive(
        Effect.gen(function* () {
          const state = yield* read()
          const current = tie(state, sessionID)
          if (!current) return undefined
          // The look is of the pull request this session was tied to when it began, and newer than the last one stored. A look
          // that lands after the person tied another pull request, or after a newer look (two windows, the look after a merge),
          // is dropped: it would put an old pull request or an old commit back and announce it again.
          if (current.ref.url !== entry.ref.url || (fetched.ok && fetched.snapshot.fetchedAt < (current.snapshot?.fetchedAt ?? 0)))
            return { entry: current, events: [] as readonly MollyGit.Event[], changed: false }
          if (!fetched.ok) {
            const next = { ...current, error: fetched.failure.message }
            const changed = current.error !== next.error
            if (changed) yield* write({ ...state, bindings: { ...state.bindings, [sessionID]: next } })
            return { entry: next, events: [] as readonly MollyGit.Event[], changed }
          }
          const { tracked, events } = MollyGit.advance(current.tracked, fetched.snapshot, { autoFix: current.autoFix })
          // A look that worked clears the earlier error.
          const { error: _cleared, ...kept } = current
          const next: GitStore.Entry = { ...kept, ref: fetched.snapshot.ref, snapshot: fetched.snapshot, tracked }
          const changed = GitStore.differs(current.snapshot, fetched.snapshot) || current.error !== undefined || events.length > 0
          yield* write({ ...state, bindings: { ...state.bindings, [sessionID]: next } })
          return { entry: next, events, changed }
        }),
      )
    })

    yield* ctx.rpc
      .register(MollyGit.Definition, {
        list: () =>
          read().pipe(Effect.map((state) => ({ bindings: Object.entries(state.bindings).map(([id, entry]) => GitStore.binding(id, entry)) }))),

        detect: ({ sessionID }) =>
          Effect.gen(function* () {
            if (!plain(sessionID)) return {}
            const directory = yield* directoryOf(sessionID)
            if (directory._tag === "None") return {}
            const remote = yield* Effect.promise(() => GitCli.remote(directory.value))
            return remote ? { remote } : {}
          }),

        bind: ({ sessionID, target, branch }, call) =>
          Effect.gen(function* () {
            if (!plain(sessionID)) return yield* refuse(call, `"${sessionID}" is not a session id.`)
            const directory = yield* directoryOf(sessionID)
            if (directory._tag === "None") return yield* refuse(call, "That session does not exist.")
            const remote = yield* Effect.promise(() => GitCli.remote(directory.value))
            const resolved = MollyGit.resolveTarget(target, remote)
            if (!resolved.ok) return yield* refuse(call, resolved.message)
            const wanted = resolved.ref
            // The tools are asked about GitHub, GitLab, or the host of this folder's own remote, and nothing else: a link names a host,
            // and a call to a host somebody else chose could carry the login of the person's tools with it.
            if (!MollyGit.linkable(wanted.hostname, remote)) return yield* refuse(call, "Only a pull request on github.com, gitlab.com or this folder's own remote can be linked.")
            // On the folder's own host the forge is the remote's, not whatever the link's path looks like.
            if (!MollyGit.PUBLIC_HOSTS.includes(wanted.hostname) && remote && wanted.host !== remote.host) return yield* refuse(call, "That link is not of the kind of host this folder's remote is on.")
            // A tie the window makes on its own (the agent opened the pull request) never replaces one that is there.
            if (branch !== undefined && tie(yield* read(), sessionID)) return yield* refuse(call, "This session has a pull request already.")
            const ref: MollyGit.Ref = {
              ...wanted,
              url: wanted.url ?? `https://${wanted.hostname}/${wanted.repo}${wanted.host === "gitlab" ? "/-/merge_requests/" : "/pull/"}${wanted.number}`,
            }
            const now = yield* Clock.currentTimeMillis
            // The tool is asked once, so a link that names nothing is refused here and not tied.
            const fetched = yield* Effect.promise(() => GitCli.fetch(ref, now))
            if (!fetched.ok) return yield* refuse(call, fetched.failure.message)
            // ... and from the branch the session is on, so a link printed by a command is not another branch's pull request.
            if (branch !== undefined && (fetched.snapshot.headBranch !== branch || fetched.snapshot.fork === true)) return yield* refuse(call, "That pull request is from another branch.")
            return yield* exclusive(
              Effect.gen(function* () {
                const state = yield* read()
                const previous = tie(state, sessionID)
                if (branch !== undefined && previous) return yield* refuse(call, "This session has a pull request already.")
                const same = previous && previous.ref.url === fetched.snapshot.ref.url
                const { tracked } = MollyGit.advance(MollyGit.emptyTracked, fetched.snapshot, { autoFix: false })
                const entry: GitStore.Entry = {
                  ref: fetched.snapshot.ref,
                  autoFix: same ? previous.autoFix : false,
                  snapshot: fetched.snapshot,
                  tracked: same ? previous.tracked : tracked,
                  created: previous?.created ?? now,
                }
                yield* write({ ...state, bindings: { ...state.bindings, [sessionID]: entry } })
                yield* publish
                return GitStore.binding(sessionID, entry)
              }),
            )
          }),

        unbind: ({ sessionID }) =>
          exclusive(
            Effect.gen(function* () {
              const state = yield* read()
              if (!tie(state, sessionID)) return {}
              const { [sessionID]: _removed, ...rest } = state.bindings
              yield* write({ ...state, bindings: rest })
              yield* publish
              return {}
            }),
          ),

        refresh: ({ sessionID }, call) =>
          Effect.gen(function* () {
            const result = yield* look(sessionID)
            if (!result) return yield* refuse(call, NO_PR)
            if (result.changed) yield* publish
            return { binding: GitStore.binding(sessionID, result.entry), events: result.events }
          }),

        setAutoFix: ({ sessionID, enabled }, call) =>
          exclusive(
            Effect.gen(function* () {
              const state = yield* read()
              const entry = tie(state, sessionID)
              if (!entry) return yield* refuse(call, NO_PR)
              if (enabled && entry.snapshot && !MollyGit.watching(entry.snapshot.state))
                return yield* refuse(call, "That pull request is finished, so there is nothing to fix.")
              // A new choice starts the count again: three tries are for one stretch of failures, not for good.
              const next: GitStore.Entry = { ...entry, autoFix: enabled, tracked: { ...entry.tracked, attempts: 0 } }
              yield* write({ ...state, bindings: { ...state.bindings, [sessionID]: next } })
              yield* publish
              return GitStore.binding(sessionID, next)
            }),
          ),

        merge: ({ sessionID, method, url, headSha }, call) =>
          Effect.gen(function* () {
            const state = yield* read()
            const entry = tie(state, sessionID)
            if (!entry) return yield* refuse(call, NO_PR)
            // What the person confirmed is this pull request at this commit; anything else is a different question.
            if (entry.ref.url !== url) return yield* refuse(call, "This session's pull request is not the one you confirmed. Look again.")
            // A fresh look right before: the cached one may be minutes old, and what is merged is what is seen now.
            const now = yield* Clock.currentTimeMillis
            const fetched = yield* Effect.promise(() => GitCli.fetch(entry.ref, now))
            if (!fetched.ok) return yield* refuse(call, fetched.failure.message)
            const snapshot = fetched.snapshot
            if (snapshot.headSha !== headSha) return yield* refuse(call, "The pull request has a new commit since you looked. Look again.")
            if (snapshot.state === "draft") return yield* refuse(call, "It is a draft. Mark it ready for review first.")
            if (snapshot.state !== "open") return yield* refuse(call, `It is already ${snapshot.state}.`)
            if (snapshot.merge === "conflicting") return yield* refuse(call, "It has conflicts with its base branch.")
            if (snapshot.merge !== "mergeable") return yield* refuse(call, "It is not ready to merge yet (reviews or rules are still open).")
            if (snapshot.ci.state === "failing" || snapshot.ci.state === "pending") return yield* refuse(call, "Its checks have not passed.")
            const merged = yield* Effect.promise(() => GitCli.merge(snapshot.ref, method, snapshot.headSha))
            if (GitCli.isFailure(merged)) return yield* refuse(call, merged.message)
            const after = yield* look(sessionID)
            yield* publish
            return GitStore.binding(sessionID, after?.entry ?? entry)
          }),
      })
      .pipe(
        Effect.map((rpc) => {
          publish = rpc.events
            .emit("changed", {})
            .pipe(Effect.catchCause((cause) => Effect.logWarning("failed to publish a git change", { cause })))
        }),
        // The window is the only user of it: a host that refuses the registration must not take the other plugins down.
        Effect.catchCause((cause) => Effect.logWarning("the molly git RPC is unavailable", { cause })),
      )
  }),
})
