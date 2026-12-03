import { createContext, useContext } from "solid-js"
import type { AutomationsController } from "@/automations/model"
import type { WaitingEntry } from "../adapter/inbox-map"
import type { BoardStore } from "../adapter/board-store"

/** What the Quiet shell shares with the pages inside it: the local board store and the work that waits for the person. */
export type QuietData = { store: BoardStore; waiting: () => readonly WaitingEntry[]; controller: AutomationsController }

export const QuietDataContext = createContext<QuietData>()

export const useQuietData = () => useContext(QuietDataContext)
