import { createStore } from "solid-js/store"

// Which environment each open draft starts in. Kept outside the start screen, which is rebuilt when the draft's project
// changes: the choice must survive that (and be gone with the draft, which has no one to ask for it after it is sent).

const [choices, setChoices] = createStore<Record<string, string>>({})

/** The environment id the draft starts in, or `local`. */
export const choiceOf = (draftID: string): string => choices[draftID] ?? "local"

export const choose = (draftID: string, id: string) => setChoices(draftID, id === "local" ? undefined! : id)

/** Forgets a draft that was sent or closed. */
export const forget = (draftID: string) => setChoices(draftID, undefined!)
