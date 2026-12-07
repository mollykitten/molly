import { createSignal, For, Show, type JSX } from "solid-js"
import type { OpenCodeClient, SessionInfo } from "@opencode/client/promise"
import { MollyWorktrees } from "@opencode/schema/molly-worktrees"
import { useLanguage } from "@/runtime/i18n/language"
import { Confirm, QuietScope } from "@molly/quiet-kit"
import {
  createdWorktrees,
  directoryLabel,
  removableWorktree,
  removalOutcome,
  worktreeVerdict,
  type Inspection,
  type RemovalOutcome,
  type Verdict,
} from "@/new-session/workspace/plan"

type Api = Pick<OpenCodeClient, "project" | "session" | "worktree" | "location" | "rpc">

/** What the removal dialog asks of the server: a look at a worktree, and its removal. */
export type CleanupApi = {
  readonly worktree: Pick<Api["worktree"], "remove">
  readonly rpc: (definition: typeof MollyWorktrees.Definition) => {
    readonly inspect: (input: { directory: string }, options: { location: { directory: string } }) => Promise<Inspection>
  }
}

/** A worktree the session was started in, that may be offered for removal. */
export type WorktreeCleanup = { projectID: string; directory: string; name: string; branch?: string }

/** One that stays, and why. `unchecked` is a lookup that failed: a worktree is never removed on a guess. */
export type Kept = {
  directory: string
  name: string
  reasons: readonly (Exclude<Verdict, { removable: true }>["reasons"][number] | { readonly type: "unchecked" })[]
}

/** The dictionary keys `keptLines` reads: one per reason a worktree stays. */
export type KeptKey =
  | "quiet.worktree.kept.ignored"
  | "quiet.worktree.kept.unmerged"
  | "quiet.worktree.kept.detached"
  | "quiet.worktree.kept.branch"
  | "quiet.worktree.kept.unchecked"

export type CleanupPlan = { offers: WorktreeCleanup[]; kept: Kept[] }

const PAGE = 100

const MAX_PAGES = 50

/**
 * Every live session of the project that is not `ignore`, as its directory: all the pages, not the first few, and the
 * sessions of a subagent too (a child session works in a folder of its own and counts as using it).
 */
async function liveDirectories(api: Pick<Api, "session">, projectID: string, ignore: string): Promise<string[]> {
  const found: string[] = []
  let cursor: string | undefined

  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await api.session.list({ project: projectID, archived: false, limit: PAGE, cursor })

    for (const item of result.data) if (item.id !== ignore) found.push(item.location.directory)

    cursor = result.cursor.next ?? undefined

    if (!cursor || result.data.length === 0) return found
  }

  // More pages than any person has sessions: say it cannot be checked, not that nothing is used.
  throw new Error("too many sessions to check")
}

const inspect = (api: Pick<CleanupApi, "rpc">, directory: string): Promise<Inspection> =>
  api.rpc(MollyWorktrees.Definition).inspect({ directory }, { location: { directory } })

/**
 * The worktrees a session was started in, sorted into those to offer for removal and those that stay. Only worktrees the
 * session recorded when it made them are considered (a worktree somebody made by hand is never offered), and only when it is
 * managed by the server, not the project's own checkout, not used by another live session (in it or in a folder inside it,
 * on any page of the list), on the branch it was made on, with no file git ignores in it and no commit only it has. What
 * is left is named with the reasons. Asked after the session is gone from the live list, so it never counts itself.
 */
export async function worktreesToOffer(api: Api, session: Pick<SessionInfo, "id" | "projectID" | "location" | "metadata">): Promise<CleanupPlan> {
  const plan: CleanupPlan = { offers: [], kept: [] }

  for (const created of createdWorktrees(session.metadata)) {
    const name = directoryLabel(created.directory)

    try {
      const projectID =
        created.directory === session.location.directory
          ? session.projectID
          : (await api.location.get({ location: { directory: created.directory } })).project.id

      const [worktrees, project, others] = await Promise.all([
        api.worktree.list({ projectID }),
        api.project.list().then((list) => list.find((item) => item.id === projectID)),
        liveDirectories(api, projectID, session.id),
      ])

      // Not ours to remove: not managed, the checkout itself, or in use by a session that is still there. Not a "stays"
      // either: nothing was going to be offered.
      if (!removableWorktree({ directory: created.directory, root: project?.canonical ?? "", worktrees, others })) continue

      const verdict = worktreeVerdict(await inspect(api, created.directory), created.branch)

      if (verdict.removable) plan.offers.push({ projectID, directory: created.directory, name, branch: created.branch })
      else plan.kept.push({ directory: created.directory, name, reasons: verdict.reasons })
    } catch {
      plan.kept.push({ directory: created.directory, name, reasons: [{ type: "unchecked" }] })
    }
  }

  return plan
}

/** Removes the worktree without `--force`; the server refuses a tree with uncommitted work and the outcome says so. */
export async function removeWorktree(api: Pick<CleanupApi, "worktree">, target: WorktreeCleanup, force: boolean): Promise<RemovalOutcome> {
  try {
    await api.worktree.remove({ projectID: target.projectID, directory: target.directory, force })

    return { type: "removed" }
  } catch (error) {
    return removalOutcome(error)
  }
}

export type RemovalProgress = {
  /** What is still there. */
  readonly remaining: readonly WorktreeCleanup[]
  /** Among them, those git refused to remove without force because they hold uncommitted work. */
  readonly dirty: readonly WorktreeCleanup[]
  /** Those that were not removed because looking again showed something a removal would lose. */
  readonly kept: readonly Kept[]
  /** The first failure that is not about uncommitted work. */
  readonly failure?: string
}

/**
 * One pass over the worktrees that are left. Every one is looked at again **right before** it is removed, the plain first
 * attempt included: a file git ignores (a `.env`, a cache) or a commit that appeared while the dialog was open, or a
 * lookup that fails, stops that removal and puts the worktree in `kept` with the reason. Without `force` each is then asked
 * for plainly; with it, only the ones that were refused for uncommitted work are forced, and the others are still asked
 * plainly. A refusal or a failure on one never stops the rest, and nothing that was not asked about is forced.
 */
export async function removeRemaining(
  api: CleanupApi,
  progress: Pick<RemovalProgress, "remaining" | "dirty">,
  force: boolean,
): Promise<RemovalProgress> {
  const remaining: WorktreeCleanup[] = []
  const dirty: WorktreeCleanup[] = []
  const kept: Kept[] = []
  let failure: string | undefined

  for (const target of progress.remaining) {
    const verdict = await inspect(api, target.directory).then(
      (found) => worktreeVerdict(found, target.branch),
      () => ({ removable: false, reasons: [{ type: "unchecked" }] }) as const,
    )

    if (!verdict.removable) {
      kept.push({ directory: target.directory, name: target.name, reasons: verdict.reasons })
      continue
    }

    const outcome = await removeWorktree(api, target, force && progress.dirty.includes(target))

    if (outcome.type === "removed") continue

    remaining.push(target)

    if (outcome.type === "dirty") dirty.push(target)
    else failure ??= outcome.message
  }

  return { remaining, dirty, kept, failure }
}

/** One line for a worktree that stays: what it holds that a removal would lose. */
export function keptLines(t: (key: KeptKey, params?: Record<string, string | number>) => string, kept: readonly Kept[]): string[] {
  return kept.flatMap((item) =>
    item.reasons.map((reason) => {
      if (reason.type === "ignored")
        return t("quiet.worktree.kept.ignored", {
          name: item.name,
          names: reason.names.join(", "),
          more: reason.count > reason.names.length ? ` +${reason.count - reason.names.length}` : "",
        })

      if (reason.type === "unmerged") return t("quiet.worktree.kept.unmerged", { name: item.name, count: reason.count })

      if (reason.type === "branch")
        return reason.actual === undefined
          ? t("quiet.worktree.kept.detached", { name: item.name })
          : t("quiet.worktree.kept.branch", { name: item.name, branch: reason.expected ?? "" })

      return t("quiet.worktree.kept.unchecked", { name: item.name })
    }),
  )
}

/** After the phase changes to "asks again", the red button is not live for this long: a double click or a held Enter must not reach it. */
const ARM_DELAY_MS = 900

/**
 * "Remove this session's worktree?" Removing never discards uncommitted work on its own: the first attempt is not forced,
 * and when git refuses it the dialog names the folders that hold changes, says they would be lost and asks again, with a
 * different button that takes a moment to become live and with focus on Keep, before forcing. What stays, with the reason,
 * is listed too; with nothing to remove the dialog only says so.
 *
 * The kit's `Confirm`, as the panel of the app's dialog stack (`embedded`): the stack supplies the backdrop, Escape and the
 * return of focus, and `QuietScope` carries the Quiet tokens to where the stack mounts it.
 */
export function QuietWorktreeCleanup(props: {
  plan: CleanupPlan
  api: CleanupApi
  close: () => void
}) {
  const language = useLanguage()
  const [progress, setProgress] = createSignal<RemovalProgress>({ remaining: props.plan.offers, dirty: [], kept: props.plan.kept })
  const [busy, setBusy] = createSignal(false)

  const asking = () => progress().dirty.length > 0
  const names = () => progress().remaining.map((item) => item.name).join(", ")
  const lines = () => keptLines((key, params) => language.t(key, params), progress().kept)

  const run = async () => {
    setBusy(true)
    const next = await removeRemaining(props.api, progress(), asking())
    setBusy(false)

    if (next.remaining.length === 0 && next.kept.length === 0 && progress().kept.length === 0) return props.close()

    setProgress({ ...next, kept: [...progress().kept, ...next.kept] })
  }

  const only = () => progress().remaining.length === 0

  return (
    <QuietScope>
      <Confirm
        open
        embedded
        title={language.t(
          only()
            ? "quiet.worktree.kept.title"
            : props.plan.offers.length === 1
              ? "quiet.worktree.remove.title"
              : "quiet.worktree.remove.title.many",
        )}
        description={
          only()
            ? undefined
            : asking()
              ? language.t("quiet.worktree.remove.dirty", { name: progress().dirty.map((item) => item.name).join(", ") })
              : language.t(props.plan.offers.length === 1 ? "quiet.worktree.remove.body" : "quiet.worktree.remove.body.many", { name: names() })
        }
        single={only()}
        danger
        // The same red button now means something else: it waits, and the focus goes back to the safe answer.
        armed={asking()}
        armMs={ARM_DELAY_MS}
        confirmDisabled={busy()}
        cancelDisabled={busy()}
        cancelLabel={only() ? language.t("quiet.worktree.kept.ok") : language.t("quiet.worktree.remove.keep")}
        confirmLabel={asking() ? language.t("quiet.worktree.remove.force") : language.t("quiet.worktree.remove.confirm")}
        cancelQuiet="worktree-keep"
        confirmQuiet="worktree-remove"
        onCancel={() => props.close()}
        onConfirm={() => void run()}
      >
        <Show when={lines().length > 0}>
          <ul data-quiet="worktree-kept">
            <For each={lines()}>{(line) => <li>{line}</li>}</For>
          </ul>
        </Show>
        <Show when={progress().failure}>
          <p role="alert" data-quiet="worktree-remove-error">
            {language.t("quiet.worktree.remove.failed")}: {progress().failure}
          </p>
        </Show>
      </Confirm>
    </QuietScope>
  )
}

type Ended = Pick<SessionInfo, "id" | "projectID" | "location" | "metadata">

/**
 * The plans of several sessions as one: a worktree two of them made is listed once, and a worktree that any plan keeps stays
 * (the removal pass looks again right before it removes, but the dialog must not promise what one lookup refused).
 */
export function mergePlans(plans: readonly CleanupPlan[]): CleanupPlan {
  const kept = new Map<string, Kept>()

  for (const plan of plans) for (const item of plan.kept) if (!kept.has(item.directory)) kept.set(item.directory, item)

  const offers = new Map<string, WorktreeCleanup>()

  for (const plan of plans) for (const item of plan.offers) if (!kept.has(item.directory) && !offers.has(item.directory)) offers.set(item.directory, item)

  return { offers: [...offers.values()], kept: [...kept.values()] }
}

/**
 * What every way of ending sessions does after it: look at the worktrees they made, and say what may go and what stays, in one
 * dialog. Call it after **all** of them are gone from the live list: a session that is still there would count as a user of
 * its neighbour's worktree and keep it.
 */
export async function offerWorktreesFor(
  api: Api,
  sessions: readonly Ended[],
  dialog: { show: (element: () => JSX.Element) => void; close: () => void },
) {
  const plan = mergePlans(await Promise.all(sessions.map((session) => worktreesToOffer(api, session))))

  if (plan.offers.length > 0 || plan.kept.length > 0)
    dialog.show(() => <QuietWorktreeCleanup plan={plan} api={api} close={() => dialog.close()} />)
}

/** What every way of ending a session does after it: look at the worktrees it made, and say what may go and what stays. */
export function offerWorktrees(api: Api, session: Ended, dialog: { show: (element: () => JSX.Element) => void; close: () => void }) {
  return offerWorktreesFor(api, [session], dialog)
}
