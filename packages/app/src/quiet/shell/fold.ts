import { createMemo, createSignal, onCleanup, onMount } from "solid-js"

/** Where the person's choice to keep the sidebar folded is kept, across reloads and windows. */
export const FOLD_KEY = "quiet.nav.folded"

/**
 * The narrowest window that keeps the sidebar open (px): with a page alone; with something beside the page (the session's
 * inspector, the inbox of Memory and Automations), which needs the open sidebar, a readable conversation and the panel; and
 * with the board, whose five columns (the kit's 232 each, four gaps and the side paddings: 1312) and the open sidebar (238)
 * need 1550. Below it the sidebar folds to its strip and opens again when the window is wide enough.
 */
export const ROOM = { page: 768, beside: 1180, board: 1560 } as const

/** What the screen needs room for, besides the open sidebar. */
export type FoldNeed = keyof typeof ROOM

/** How the sidebar changes: a pointer's change eases, the keyboard's is at once (it is pressed many times a day). */
export type FoldSource = "pointer" | "keyboard"

/** Whether the sidebar is open, from the person's choice and the window's width. Pure, for the tests. */
export function foldState(input: { folded: boolean; width: number; need: FoldNeed }) {
  const room = input.width >= ROOM[input.need]

  return { room, folded: input.folded || !room }
}

const load = () => {
  try {
    return localStorage.getItem(FOLD_KEY) === "1"
  } catch {
    return false
  }
}

const save = (folded: boolean) => {
  try {
    if (folded) localStorage.setItem(FOLD_KEY, "1")
    else localStorage.removeItem(FOLD_KEY)
  } catch {
    // Not kept; the choice still holds in this window.
  }
}

/**
 * The one sidebar's state. `folded` is what shows; `over` is the open sidebar laid over the page for a moment, when the window is
 * too narrow to keep it open beside the page; `still` says the last change was the keyboard's and does not ease.
 */
export function createSidebarFold(input: {
  need: () => FoldNeed
  /** Read and keep the person's choice (not in the Lab). */ keep?: boolean
}) {
  const keep = input.keep ?? true
  const [chosen, setChosen] = createSignal(keep && load())
  const [width, setWidth] = createSignal(typeof window === "undefined" ? ROOM.beside : window.innerWidth)
  const [over, setOver] = createSignal(false)
  const [still, setStill] = createSignal(false)

  onMount(() => {
    const resize = () => {
      setWidth(window.innerWidth)

      // Room came back: the sidebar opens in place, the sheet over the page goes.
      if (state().room) setOver(false)
    }

    // Another window folded or opened the sidebar by hand: this one follows, as it would after a reload.
    const storage = (event: StorageEvent) => {
      if (keep && (event.key === FOLD_KEY || event.key === null)) setChosen(load())
    }

    window.addEventListener("resize", resize)
    window.addEventListener("storage", storage)
    onCleanup(() => {
      window.removeEventListener("resize", resize)
      window.removeEventListener("storage", storage)
    })
  })

  // A memo: a window being resized fires many events, and only a change of what shows reaches the sidebar.
  const state = createMemo(() => foldState({ folded: chosen(), width: width(), need: input.need() }), undefined, {
    equals: (a, b) => a.room === b.room && a.folded === b.folded,
  })

  return {
    folded: () => state().folded,
    room: () => state().room,
    // Room can come back without a resize (the inspector closed): the sidebar is then open in place, not over the page.
    over: () => over() && !state().room,
    still,
    /** The fold button and the shortcut: with room it is the person's lasting choice; without, it lays the sidebar over the page. */
    toggle: (source: FoldSource) => {
      setStill(source === "keyboard")

      if (!state().room) return setOver(!(over() && !state().room))

      const next = !chosen()

      setChosen(next)

      if (keep) save(next)
    },
    close: () => setOver(false),
  }
}
