import { createSignal, Show } from "solid-js"
import type { OpenCodeClient, SessionInfo } from "@opencode/client/promise"
import { Button } from "@opencode/ui/button"
import { Dialog, DialogFooter, DialogHeader, DialogTitleGroup } from "@opencode/ui/dialog"
import { useLanguage } from "@/runtime/i18n/language"
import {
  directoryLabel,
  removableWorktree,
  removalOutcome,
  type RemovalOutcome,
} from "@/new-session/workspace/plan"

type Api = Pick<OpenCodeClient, "project" | "session" | "worktree">

export type WorktreeCleanup = { projectID: string; directory: string; name: string }

/**
 * The worktree a session leaves behind when it is archived or deleted, if it is one to offer for removal: managed by the
 * server, not the project's own checkout, and not the directory of another live session. Asked after the session is gone
 * from the live list, so the session itself never counts. A failed lookup offers nothing: a worktree is never removed on
 * a guess.
 */
export async function worktreeToOffer(api: Api, session: Pick<SessionInfo, "id" | "projectID" | "location">) {
  try {
    const [worktrees, project, others] = await Promise.all([
      api.worktree.list({ projectID: session.projectID }),
      api.project.list().then((list) => list.find((item) => item.id === session.projectID)),
      api.session.list({ directory: session.location.directory, archived: false, parentID: null, limit: 20 }),
    ])

    const removable = removableWorktree({
      directory: session.location.directory,
      root: project?.canonical ?? "",
      worktrees,
      others: others.data.filter((item) => item.id !== session.id).map((item) => item.location.directory),
    })

    return removable
      ? ({ projectID: session.projectID, directory: session.location.directory, name: directoryLabel(session.location.directory) } satisfies WorktreeCleanup)
      : undefined
  } catch {
    return undefined
  }
}

/** Removes the worktree without `--force`; the server refuses a tree with uncommitted work and the outcome says so. */
export async function removeWorktree(api: Pick<Api, "worktree">, target: WorktreeCleanup, force: boolean): Promise<RemovalOutcome> {
  try {
    await api.worktree.remove({ projectID: target.projectID, directory: target.directory, force })

    return { type: "removed" }
  } catch (error) {
    return removalOutcome(error)
  }
}

/**
 * "Remove this session's worktree?" Removing never discards uncommitted work on its own: the first attempt is not forced,
 * and when it is refused the dialog says the changes would be lost and asks again, in its own words, before forcing.
 */
export function QuietWorktreeCleanup(props: {
  name: string
  remove: (force: boolean) => Promise<RemovalOutcome>
  close: () => void
}) {
  const language = useLanguage()
  const [phase, setPhase] = createSignal<"ask" | "dirty">("ask")
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string>()

  const run = async (force: boolean) => {
    setBusy(true)
    setError(undefined)
    const outcome = await props.remove(force)
    setBusy(false)

    if (outcome.type === "removed") return props.close()

    if (outcome.type === "dirty") return setPhase("dirty")

    setError(outcome.message)
  }

  return (
    <Dialog fit>
      <DialogHeader hideClose>
        <DialogTitleGroup
          title={language.t("quiet.worktree.remove.title")}
          description={
            phase() === "dirty"
              ? language.t("quiet.worktree.remove.dirty", { name: props.name })
              : language.t("quiet.worktree.remove.body", { name: props.name })
          }
        />
      </DialogHeader>
      <Show when={error()}>
        <p role="alert" data-quiet="worktree-remove-error">
          {language.t("quiet.worktree.remove.failed")}: {error()}
        </p>
      </Show>
      <DialogFooter>
        <Button variant="ghost" autofocus disabled={busy()} data-quiet="worktree-keep" onClick={() => props.close()}>
          {language.t("quiet.worktree.remove.keep")}
        </Button>
        <Button
          variant="danger"
          disabled={busy()}
          data-quiet="worktree-remove"
          onClick={() => void run(phase() === "dirty")}
        >
          {phase() === "dirty"
            ? language.t("quiet.worktree.remove.force")
            : language.t("quiet.worktree.remove.confirm")}
        </Button>
      </DialogFooter>
    </Dialog>
  )
}
