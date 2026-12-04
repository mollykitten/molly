import { createStore } from "solid-js/store"

// Which environment each open draft starts in. Kept outside the start screen, which is rebuilt when the draft's project
// changes: the choice must survive that (and be gone with the draft, which has no one to ask for it after it is sent).

const [choices, setChoices] = createStore<Record<string, string>>({})

/** The environment id the draft starts in, or `local`. */
export const choiceOf = (draftID: string): string => choices[draftID] ?? "local"

// "Not a worktree this time": the environment's worktrees skipped for one draft, without changing the environment.
const [skips, setSkips] = createStore<Record<string, true>>({})

export const choose = (draftID: string, id: string) => {
  setChoices(draftID, id === "local" ? undefined! : id)
  // Another environment is another set of worktrees: the skip was about the one before.
  setSkips(draftID, undefined!)
}

/** Whether the draft starts its environment without the worktrees the environment asks for. */
export const skipsWorktrees = (draftID: string): boolean => skips[draftID] === true

export const skipWorktrees = (draftID: string, skip: boolean) => setSkips(draftID, skip ? true : undefined!)

/** Forgets a draft that was sent or closed. */
export const forget = (draftID: string) => {
  setChoices(draftID, undefined!)
  setSkips(draftID, undefined!)
}
