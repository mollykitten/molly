import { createContext, useContext } from "solid-js"
import type { AutomationsController } from "@/automations/model"
import type { SessionInbox } from "@/shell/titlebar/inbox-model"
import type { WaitingEntry } from "../adapter/inbox-map"
import type { BoardStore } from "../adapter/board-store"

/**
 * What the Quiet shell shares with the pages inside it: the local board store, the work that waits for the person, and the
 * session inbox the sidebar lists from (one for the window; a page reads it rather than starting its own).
 */
export type QuietData = {
  store: BoardStore
  waiting: () => readonly WaitingEntry[]
  controller: AutomationsController
  inbox: SessionInbox
}

export const QuietDataContext = createContext<QuietData>()

export const useQuietData = () => useContext(QuietDataContext)
