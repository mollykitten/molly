import { createStore } from "solid-js/store"
import { sameDirectory } from "@opencode/util/path"

// What each open draft holds about its project's settings. Kept outside the start screen, which is rebuilt when the draft's
// project changes: the choices must survive that (and be gone with the draft, which has no one to ask for them after it is
// sent). Only the project they were made in counts: another project starts from its own settings again.

type DraftChoices = {
  /** The project the choices below were made in. */
  readonly project: string
  /** The extra folders left out for this session. */
  readonly removed: readonly string[]
  /** The project's worktree default was put on the draft (once, so the person's own choice afterwards stands). */
  readonly worktree?: true
}

/** The model and effort the project put on the draft: while the draft still has them, the person has not chosen their own. */
export type AppliedModel = { readonly providerID: string; readonly modelID: string; readonly variant?: string | null }

const [choices, setChoices] = createStore<Record<string, DraftChoices>>({})

const [models, setModels] = createStore<Record<string, AppliedModel>>({})

const of = (draftID: string, projectID: string): DraftChoices =>
  choices[draftID]?.project === projectID ? choices[draftID] : { project: projectID, removed: [] }

/** The extra folders the draft leaves out of its project's. */
export const removedFolders = (draftID: string, projectID: string): readonly string[] => of(draftID, projectID).removed

/** Leaves an extra folder out for this session, or takes it back in. */
export const toggleFolder = (draftID: string, projectID: string, path: string) => {
  const current = of(draftID, projectID)

  const removed = current.removed.some((item) => sameDirectory(item, path))
    ? current.removed.filter((item) => !sameDirectory(item, path))
    : [...current.removed, path]

  setChoices(draftID, { ...current, removed })
}

/** Whether the project's worktree default was already put on the draft. */
export const worktreeApplied = (draftID: string, projectID: string) => of(draftID, projectID).worktree === true

export const markWorktreeApplied = (draftID: string, projectID: string) => setChoices(draftID, { ...of(draftID, projectID), worktree: true })

export const appliedModel = (draftID: string): AppliedModel | undefined => models[draftID]

export const setAppliedModel = (draftID: string, model: AppliedModel | undefined) => setModels(draftID, model ? { ...model } : undefined!)

/** Forgets a draft that was sent or closed. */
export const forget = (draftID: string) => {
  setChoices(draftID, undefined!)
  setModels(draftID, undefined!)
}