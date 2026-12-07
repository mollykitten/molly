export * as MollyGitPlugin from "./git.js"

import path from "node:path"
import { isSessionID } from "@molly/plugin-sandbox/session-folders"
import * as SandboxConfig from "@molly/plugin-sandbox/user-config"
import { define } from "@opencode/plugin/effect/plugin"
import { Model } from "@opencode/schema/model"
import { MollyGit } from "@opencode/schema/molly-git"
import { MollyReview } from "@opencode/schema/molly-review"
import { Provider } from "@opencode/schema/provider"
import { Clock, Effect, Schema, Semaphore, Stream } from "effect"
import { Session } from "../../session.js"
import { PlanTool } from "../../tool/plugin/plan.js"
import { GitCli } from "./git-cli.js"
import { GitHosts } from "./git-hosts.js"
import { GitStore } from "./git-store.js"
import { MollyHome } from "./home.js"
import { PrReview } from "./pr-review.js"
import { PrReviewSettings } from "./pr-review-settings.js"
import { PrReviewStore } from "./pr-review-store.js"

export const PLUGIN_ID = "molly.git"

/** Two host names are one host: the same name in any case, and `08443` is `8443`. */
const sameHost = (a: string, b: string): boolean => MollyGit.normalizeHostname(a) === MollyGit.normalizeHostname(b)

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

export const WRAP_UP_DESCRIPTION = [
  "Ends a turn with a short card for the person: what happened, and, if you need a decision, one question they can answer with a click.",
  "",
  "Use it as the last step of a turn that changed files, ran checks, or has to hand a decision back. A plain answer to a question needs no card.",
  "",
  "This card is where a turn's summary goes. The recap leads with the outcome (and says first if any part is blocked), then what changed and where, what you checked, and what is open, unverified or assumed. Your closing message comes after the call and does not repeat the recap: keep it to what the card cannot hold, such as the answer itself or details the person asked for, and do not end it with offers of more help.",
  "",
  "The card has three parts, and only the first is required:",
  `- \`recap\`: up to ${MollyGit.WRAP_UP_RECAP_LIMIT} characters. The state of the work in plain words: what is done, what is left, what you did not check. It is read away from the chat, so name things; do not say "above" or "as discussed".`,
  `- \`ask\`: up to ${MollyGit.WRAP_UP_ASK_LIMIT} characters, one question, only when the next move is theirs. Just the question; the buttons carry the options.`,
  `- \`actions\`: one or two buttons for that question, the one you would pick first.`,
  "",
  "A button is either an app action or a reply:",
  "- `action` is one of commit, create_pr, fix_ci, address_comments, resolve_conflicts, merge. The app does the work (or, for merge, asks the person to confirm in a dialog; you never merge). Offer only what fits the state: commit when the tree is dirty, create_pr when the branch has no pull request, fix_ci when checks fail.",
  `- \`label\` (up to ${MollyGit.WRAP_UP_LABEL_LIMIT} characters) is a reply that goes back to you as a message from the person, marked as a button press. It can say \"Skip it\" or \"Show the diff\"; it must not offer to push, merge, force, publish, deploy, overwrite or delete: use an app action for those, or ask in the chat. A button press does not count as approval for anything that needs a permission.`,
  "",
  "Do not do what a button offers before the person presses it.",
].join("\n")

const WrapUpInput = Schema.Struct({
  recap: Schema.String.annotate({ description: "What is done, what is left, what was not checked." }),
  ask: Schema.optionalKey(Schema.String.annotate({ description: "One question, only when the next move is the person's." })),
  actions: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        action: Schema.optionalKey(Schema.Literals(MollyGit.ACTIONS).annotate({ description: "An app action. Leave `label` out." })),
        label: Schema.optionalKey(Schema.String.annotate({ description: "A reply that comes back as the person's message. Leave `action` out." })),
      }),
    ).annotate({ description: "One or two buttons, the one you would pick first." }),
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
    const sessions = yield* Session.Service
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

    // The hosts the person added. Read on every use, and anything that goes wrong reads as no hosts: trust is never more than what was written.
    const hostsNow = () => Effect.promise(() => GitHosts.loadSafe(MollyHome.gitHosts()))

    const reviewFile = () => path.join(MollyHome.review(), "reviews.json")

    const loadReviews = () => Effect.tryPromise(() => PrReviewStore.load(reviewFile())).pipe(Effect.orElseSucceed(() => PrReviewStore.empty))
    const saveReviews = (state: PrReviewStore.State) => Effect.tryPromise(() => PrReviewStore.save(reviewFile(), state)).pipe(Effect.orDie)
    // The findings being posted right now, so a double click posts once.
    const posting = new Set<string>()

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
            if (!tie(state, id) && !Object.hasOwn(state.dismissed ?? {}, id)) return
            const { [id]: _removed, ...rest } = state.bindings
            const { [id]: _forgotten, ...dismissed } = state.dismissed ?? {}
            yield* write({ ...state, bindings: rest, dismissed })
          }),
        ).pipe(Effect.catchCause((cause) => Effect.logWarning("could not drop the pull request of a deleted session", { cause }))),
      ),
      Effect.forkScoped,
    )

    // What the review found for a session goes with the session, and with its tie when the person unlinks the pull request. The
    // daily runs stay on an unlink (linking again must not reset the limit) and go only with the session.
    const dropReview = (sessionID: string, keepRuns: boolean) =>
      PrReview.exclusive(
        Effect.gen(function* () {
          const state = yield* Effect.promise(() => PrReviewStore.load(reviewFile()))
          if (!Object.hasOwn(state.entries, sessionID) && !(state.held && Object.hasOwn(state.held, sessionID))) return
          const now = yield* Clock.currentTimeMillis
          yield* Effect.promise(() => PrReviewStore.save(reviewFile(), PrReviewStore.drop(state, sessionID, now, keepRuns)))
        }),
      ).pipe(Effect.catchCause((cause) => Effect.logWarning("could not drop the review of a session", { cause })))

    yield* ctx.event.subscribe({ types: ["session.deleted"] }).pipe(Stream.runForEach((event) => dropReview(String(event.data.sessionID), false)), Effect.forkScoped)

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
        execute: (input, context) =>
          Effect.gen(function* () {
            // A reply that words a push, merge, force or publish is sent back to be an app action or a question in the chat.
            const risky = (input.actions ?? []).flatMap((button) => (button.label !== undefined && MollyGit.riskyLabel(button.label) ? [button.label] : []))

            if (risky.length > 0)
              return {
                content: `Nothing was shown: the button "${risky[0]}" offers an act that is the person's to decide (push, merge, force, publish, deploy, overwrite or delete). Use an app action (create_pr, merge, ...) for it, or ask in the chat, and call wrap_up again.`,
              }
            const box = MollyGit.wrapUp(input)

            if (!box) return { content: "Nothing was shown: `recap` was empty. Call wrap_up again with a recap." }

            // The turn is ending here, so the plan is closed with it: a step that is not done becomes `skipped`, never `completed`,
            // so the plan claims nothing the turn did not do. A plan that cannot be closed does not stop the card.
            yield* PlanTool.finish(sessions, context.sessionID, { incomplete: "skip" }).pipe(Effect.ignore)

            return { content: "The next-step box is shown to the user. End your turn now, and do not repeat its text." }
          }),
      })
    })

    // The background review of a session's pull request (`pr-review.ts`). One worker for this plugin, started with it.
    const reviewer = yield* PrReview.make({
      now: Clock.currentTimeMillis,
      models: ctx.model.list().pipe(
        Effect.map((result) => result.data as ReadonlyArray<PrReview.Listed>),
        Effect.orElseSucceed(() => [] as ReadonlyArray<PrReview.Listed>),
      ),
      generate: (prompt, model) =>
        ctx.experimental.generate
          .text({ prompt, model: Model.Ref.make({ providerID: Provider.ID.make(model.providerID), id: Model.ID.make(model.id) }) })
          .pipe(Effect.map((reply) => reply.text)),
      directory: (sessionID) => directoryOf(sessionID).pipe(Effect.map((found) => (found._tag === "Some" ? found.value : undefined))),
      tied: (sessionID) =>
        read().pipe(
          Effect.map((state) => {
            const found = tie(state, sessionID)
            return found ? { url: found.ref.url, ref: found.ref } : undefined
          }),
        ),
      readDiff: (ref, directory) =>
        Effect.promise(() => GitCli.diff(ref, GitCli.run, directory)).pipe(
          Effect.map((result) =>
            GitCli.isFailure(result)
              ? { failed: result.message, ...(result.kind === "too-big" ? { tooBig: true as const } : {}) }
              : { text: result.text, ...(result.partial ? { partial: true as const } : {}) },
          ),
        ),
      changed: Effect.suspend(() => publish),
      file: reviewFile,
    })
    yield* reviewer.work.pipe(Effect.forkScoped)

    // A pull request that is open (or a draft) is reviewed once for each head commit; the review asks the file whether this one was.
    const askReview = (sessionID: string, snapshot: MollyGit.Snapshot | undefined) =>
      snapshot && MollyGit.watching(snapshot.state) && snapshot.headSha ? reviewer.schedule(sessionID, { url: snapshot.ref.url, headSha: snapshot.headSha }) : Effect.void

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
          yield* askReview(sessionID, fetched.snapshot)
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
            const hosts = yield* hostsNow()
            const found = yield* Effect.promise(() => GitCli.inspectRemote(directory.value, GitCli.run, hosts))
            return { ...(found.remote ? { remote: found.remote } : {}), ...(found.problem ? { problem: found.problem } : {}) }
          }),

        bind: ({ sessionID, target, branch }, call) =>
          Effect.gen(function* () {
            if (!plain(sessionID)) return yield* refuse(call, `"${sessionID}" is not a session id.`)
            const directory = yield* directoryOf(sessionID)
            if (directory._tag === "None") return yield* refuse(call, "That session does not exist.")
            const hosts = yield* hostsNow()
            const remote = yield* Effect.promise(() => GitCli.remote(directory.value, GitCli.run, hosts))
            const resolved = MollyGit.resolveTarget(target, remote)
            if (!resolved.ok) return yield* refuse(call, resolved.message)
            const wanted = resolved.ref
            // The tools are asked about GitHub, GitLab, a host the person added in Settings, or the host of this folder's own remote,
            // and nothing else: a link names a host, and a call to a host somebody else chose could carry the login of the person's tools.
            if (!MollyGit.linkable(wanted.hostname, remote, hosts))
              return yield* refuse(call, "Only a pull request on github.com, gitlab.com, a host added in Settings or this folder's own remote can be linked.")
            // A host that is none of the trusted ones is the folder's own remote and is linked only by the person, and only when the tool is
            // signed in there; an automatic tie is only for the repository the folder pushes to, on a trusted host.
            const trusted = MollyGit.trusted(wanted.hostname, hosts)
            if (!trusted) {
              if (branch !== undefined) return yield* refuse(call, "Only a person can link a pull request on a host that is not github.com, gitlab.com or one added in Settings.")
              const known = yield* Effect.promise(() => GitCli.knowsHost(wanted.host, wanted.hostname))

              if (!known) return yield* refuse(call, `\`${MollyGit.terms(wanted.host).tool}\` is not signed in on ${wanted.hostname}.`)
            }

            if (branch !== undefined && !(remote && remote.hostname === wanted.hostname && remote.repo.toLowerCase() === wanted.repo.toLowerCase()))
              return yield* refuse(call, "That pull request is not in the repository this folder pushes to.")
            // On the folder's own host the forge is the remote's, not whatever the link's path looks like; on a host the person added it is
            // the one they said.
            if (!MollyGit.PUBLIC_HOSTS.includes(wanted.hostname) && remote && wanted.host !== remote.host && wanted.hostname === remote.hostname)
              return yield* refuse(call, "That link is not of the kind of host this folder's remote is on.")
            const configured = MollyGit.configuredHost(wanted.hostname, hosts)
            if (configured && configured.forge !== wanted.host) return yield* refuse(call, `${wanted.hostname} is set up as ${MollyGit.terms(configured.forge).site}, and that link is not a ${MollyGit.terms(configured.forge).change} link.`)
            // A tie the window makes on its own (the agent opened the pull request) never replaces one that is there, and never
            // brings back one the person untied.
            if (branch !== undefined) {
              const current = yield* read()

              if (tie(current, sessionID)) return yield* refuse(call, "This session has a pull request already.")
              if (GitStore.isDismissed(current, sessionID, MollyGit.webUrl(wanted))) return yield* refuse(call, "You unlinked that pull request from this session.")
            }
            const ref: MollyGit.Ref = {
              ...wanted,
              url: wanted.url ?? MollyGit.webUrl(wanted),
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
                // The person linking it again is the answer to an earlier unlink.
                const cleared = branch === undefined ? GitStore.withDismissed(state, sessionID, fetched.snapshot.ref.url, false) : state
                const { tracked } = MollyGit.advance(MollyGit.emptyTracked, fetched.snapshot, { autoFix: false })
                const entry: GitStore.Entry = {
                  ref: fetched.snapshot.ref,
                  autoFix: same ? previous.autoFix : false,
                  snapshot: fetched.snapshot,
                  tracked: same ? previous.tracked : tracked,
                  created: previous?.created ?? now,
                }
                yield* write({ ...cleared, bindings: { ...cleared.bindings, [sessionID]: entry } })
                yield* askReview(sessionID, fetched.snapshot)
                yield* publish
                return GitStore.binding(sessionID, entry)
              }),
            )
          }),

        unbind: ({ sessionID }) =>
          exclusive(
            Effect.gen(function* () {
              const state = yield* read()
              const entry = tie(state, sessionID)
              if (!entry) return {}
              const { [sessionID]: _removed, ...rest } = state.bindings
              yield* write({ ...GitStore.withDismissed(state, sessionID, entry.ref.url, true), bindings: rest })
              yield* dropReview(sessionID, true)
              yield* publish
              return {}
            }),
          ),

        hosts: () => hostsNow().pipe(Effect.map((hosts) => ({ hosts }))),

        addHost: (host, call) =>
          exclusive(
            Effect.gen(function* () {
              const wrong = GitHosts.refusal(host)
              if (wrong) return yield* refuse(call, wrong)
              const hosts = yield* Effect.promise(() => GitHosts.load(MollyHome.gitHosts()))
              if (hosts.length >= MollyGit.MAX_FORGE_HOSTS && !hosts.some((item) => sameHost(item.hostname, host.hostname)))
                return yield* refuse(call, "That is as many hosts as can be added. Remove one first.")
              const next = GitHosts.upsert(hosts, host)
              yield* Effect.tryPromise(() => GitHosts.save(MollyHome.gitHosts(), next)).pipe(Effect.orDie)
              return { hosts: next }
            }),
          ),

        removeHost: ({ hostname }) =>
          exclusive(
            Effect.gen(function* () {
              const hosts = yield* Effect.promise(() => GitHosts.load(MollyHome.gitHosts()))
              const next = GitHosts.without(hosts, hostname)
              if (next.length === hosts.length) return { hosts: next }
              yield* Effect.tryPromise(() => GitHosts.save(MollyHome.gitHosts(), next)).pipe(Effect.orDie)
              // A host that left the list is no longer one molly asks on its own: the sessions tied to a merge request there are untied, so
              // nothing keeps looking at it or could merge on it. The person links one again if they want it.
              const state = yield* read()
              const gone = Object.entries(state.bindings).filter(([, entry]) => sameHost(entry.ref.hostname, hostname) && !MollyGit.PUBLIC_HOSTS.includes(entry.ref.hostname))
              if (gone.length > 0) {
                const rest = Object.fromEntries(Object.entries(state.bindings).filter(([id]) => !gone.some(([goneID]) => goneID === id)))
                yield* write({ ...state, bindings: rest })
                yield* publish
              }
              return { hosts: next }
            }),
          ),

        // Only a host that is public or in the list is asked about: the tool is run for a host the person chose, never for one a repository or link named.
        checkHost: (host, call) =>
          Effect.gen(function* () {
            const hosts = yield* hostsNow()
            if (!MollyGit.validHostname(host.hostname) || !MollyGit.trusted(host.hostname, hosts)) return yield* refuse(call, "That host is not in the list.")
            // The forge is the list's (or the public host's), not the caller's word.
            const auth = yield* Effect.promise(() => GitCli.authState(MollyGit.hostOf(host.hostname, hosts), host.hostname))
            return { auth }
          }),

        reviews: () =>
          Effect.gen(function* () {
            const state = yield* read()
            const store = yield* loadReviews()
            const reviews = Object.entries(store.entries).flatMap(([id, entry]) => {
              const current = tie(state, id)
              return current && current.ref.url === entry.review.url ? [entry] : []
            })
            return { reviews }
          }),

        reviewNow: ({ sessionID }, call) =>
          Effect.gen(function* () {
            const result = yield* look(sessionID)
            if (!result) return yield* refuse(call, NO_PR)
            const directory = yield* directoryOf(sessionID)
            if (!(yield* reviewer.active(directory._tag === "Some" ? directory.value : undefined)))
              return yield* refuse(call, "The review is off. Turn it on in Settings, under Models.")
            const snapshot = result.entry.snapshot
            if (!snapshot || !MollyGit.watching(snapshot.state)) return yield* refuse(call, "That pull request is finished, so there is nothing to review.")
            if (!snapshot.headSha) return yield* refuse(call, "The pull request's last commit is not known yet. Look again.")
            yield* reviewer.schedule(sessionID, { url: snapshot.ref.url, headSha: snapshot.headSha, force: true })
            return {}
          }),

        reviewDismiss: ({ sessionID, ids }) =>
          PrReview.exclusive(
            Effect.gen(function* () {
              const store = yield* loadReviews()
              const entry = Object.hasOwn(store.entries, sessionID) ? store.entries[sessionID] : undefined
              if (!entry) return {}
              // Only a finding that is there can be dismissed, and the list of dismissed ones stays short.
              const known = new Set(entry.review.findings.map((finding) => finding.id))
              const dismissed = [...new Set([...entry.dismissed, ...ids.filter((id) => known.has(id))])].slice(-PrReviewStore.MAX_IDS)
              yield* saveReviews({ ...store, entries: { ...store.entries, [sessionID]: { ...entry, dismissed } } })
              yield* publish
              return {}
            }),
          ),

        reviewPost: ({ sessionID, ids, url, headSha }, call) =>
          Effect.gen(function* () {
            const state = yield* read()
            const entry = tie(state, sessionID)
            if (!entry) return yield* refuse(call, NO_PR)
            // What the person saw is this pull request at this commit; anything else is a different question.
            if (entry.ref.url !== url) return yield* refuse(call, "This session's pull request is not the one you were looking at. Look again.")
            const stored = yield* loadReviews()
            const review = Object.hasOwn(stored.entries, sessionID) ? stored.entries[sessionID] : undefined
            if (!review || review.review.status !== "done" || review.review.url !== url || review.review.headSha !== headSha)
              return yield* refuse(call, "Those findings are not of the latest commit. Look again.")
            const chosen = review.review.findings.filter((finding) => ids.includes(finding.id) && !review.posted.includes(finding.id))
            if (chosen.length === 0) return yield* refuse(call, "There is nothing left to post: the findings are posted already or gone.")
            const marks = chosen.map((finding) => `${sessionID}:${finding.id}`)
            if (marks.some((mark) => posting.has(mark))) return yield* refuse(call, "Those findings are being posted.")
            for (const mark of marks) posting.add(mark)
            return yield* Effect.gen(function* () {
              // A fresh look right before, like the merge: the comment goes to the commit that was read, or to none.
              const now = yield* Clock.currentTimeMillis
              const fetched = yield* Effect.promise(() => GitCli.fetch(entry.ref, now))
              if (!fetched.ok) return yield* refuse(call, fetched.failure.message)
              if (fetched.snapshot.headSha !== headSha) return yield* refuse(call, "The pull request has a new commit since you looked. Look again.")
              if (!MollyGit.watching(fetched.snapshot.state)) return yield* refuse(call, `It is already ${fetched.snapshot.state}.`)
              // Marked as posted before the call, under the lock, so a second click or another window cannot post the same notes while
              // this one waits for the forge; a definite failure takes the marks back, a timeout keeps them (the comment may be there).
              const marked = yield* PrReview.exclusive(
                Effect.gen(function* () {
                  const latest = yield* loadReviews()
                  const current = Object.hasOwn(latest.entries, sessionID) ? latest.entries[sessionID] : undefined
                  if (!current || current.review.url !== url || current.review.headSha !== headSha) return undefined
                  const fresh = chosen.filter((finding) => !current.posted.includes(finding.id))
                  if (fresh.length === 0) return undefined
                  const done = [...new Set([...current.posted, ...fresh.map((finding) => finding.id)])].slice(-PrReviewStore.MAX_IDS)
                  yield* saveReviews({ ...latest, entries: { ...latest.entries, [sessionID]: { ...current, posted: done } } })
                  return fresh
                }),
              )
              if (!marked) return yield* refuse(call, "Those findings are not of the latest commit, or are posted already. Look again.")
              const posted = yield* Effect.promise(() => GitCli.comment(fetched.snapshot.ref, MollyReview.commentBody(marked, headSha)))
              if (GitCli.isFailure(posted)) {
                if (posted.kind !== "timeout")
                  yield* PrReview.exclusive(
                    Effect.gen(function* () {
                      const latest = yield* loadReviews()
                      const current = Object.hasOwn(latest.entries, sessionID) ? latest.entries[sessionID] : undefined
                      if (!current) return
                      const back = new Set(marked.map((finding) => finding.id))
                      yield* saveReviews({ ...latest, entries: { ...latest.entries, [sessionID]: { ...current, posted: current.posted.filter((id) => !back.has(id)) } } })
                    }),
                  )
                yield* publish
                return yield* refuse(call, posted.kind === "timeout" ? `${posted.message} The comment may have been posted: check the pull request before you try again.` : posted.message)
              }
              yield* publish
              return {}
            }).pipe(Effect.ensuring(Effect.sync(() => marks.forEach((mark) => posting.delete(mark)))))
          }),

        reviewSettings: () => Effect.promise(() => PrReviewSettings.view(ctx.location.directory as string)),

        setReviewSettings: (input, call) =>
          Effect.try({ try: () => PrReviewSettings.update(input), catch: (error) => error }).pipe(
            Effect.catch((error) => (error instanceof SandboxConfig.InvalidPatch ? Effect.fail(call.error("invalid", error.message, { message: error.message })) : Effect.die(error))),
            Effect.andThen(Effect.promise(() => PrReviewSettings.view(ctx.location.directory as string))),
            Effect.tap(() => publish),
          ),

        find: ({ sessionID, branch }) =>
          Effect.gen(function* () {
            if (!plain(sessionID)) return {}
            const directory = yield* directoryOf(sessionID)
            if (directory._tag === "None") return {}
            const hosts = yield* hostsNow()
            const remote = yield* Effect.promise(() => GitCli.remote(directory.value, GitCli.run, hosts))
            // Only where molly may ask on its own: a folder whose remote is a host the person trusts.
            if (!remote || !MollyGit.trusted(remote.hostname, hosts)) return {}
            const found = yield* Effect.promise(() => GitCli.forBranch(remote, branch, GitCli.run, directory.value))
            return found && !GitCli.isFailure(found) ? { ref: found } : {}
          }),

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

        autoFixStarted: ({ sessionID }) =>
          exclusive(
            Effect.gen(function* () {
              const state = yield* read()
              const entry = tie(state, sessionID)

              if (!entry?.autoFix) return {}
              yield* write({ ...state, bindings: { ...state.bindings, [sessionID]: { ...entry, tracked: MollyGit.countAttempt(entry.tracked) } } })

              return {}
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
            // Skipped checks are no pass, unless the forge decides that itself and has said "mergeable" (a GitLab pipeline of manual jobs).
            if (!MollyGit.ciAllowsMerge(snapshot.ci.state, snapshot.ref.host)) return yield* refuse(call, "Its checks were skipped or cancelled, so none passed.")
            const merged = yield* Effect.promise(() => GitCli.merge(snapshot.ref, method, snapshot.headSha))
            if (GitCli.isFailure(merged)) {
              // No answer means the merge may have gone through: look again at once, so the window shows what is true, and say to check.
              if (merged.kind === "timeout") {
                yield* look(sessionID)
                yield* publish
              }
              return yield* refuse(call, merged.message)
            }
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
