import { createSignal, onCleanup, onMount } from "solid-js"

/** Where the person's choice to keep the sidebar folded is kept, across reloads and windows. */
export const FOLD_KEY = "quiet.nav.folded"

/**
 * The narrowest window that keeps the sidebar open (px): with a page alone, and with something beside the page (the session's
 * inspector, the inbox of Memory and Automations), which needs the open sidebar, a readable conversation and the panel.
 * Below it the sidebar folds to its strip and opens again when the window is wide enough.
 */
export const ROOM = { page: 768, beside: 1180 } as const

/** How the sidebar changes: a pointer's change eases, the keyboard's is at once (it is pressed many times a day). */
export type FoldSource = "pointer" | "keyboard"

/** Whether the sidebar is open, from the person's choice and the window's width. Pure, for the tests. */
export function foldState(input: { folded: boolean; width: number; beside: boolean }) {
  const room = input.width >= (input.beside ? ROOM.beside : ROOM.page)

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
export function createSidebarFold(input: { beside: () => boolean }) {
  const [chosen, setChosen] = createSignal(load())
  const [width, setWidth] = createSignal(typeof window === "undefined" ? ROOM.beside : window.innerWidth)
  const [over, setOver] = createSignal(false)
  const [still, setStill] = createSignal(false)

  onMount(() => {
    const resize = () => {
      setWidth(window.innerWidth)

      // Room came back: the sidebar opens in place, the sheet over the page goes.
      if (state().room) setOver(false)
    }

    window.addEventListener("resize", resize)
    onCleanup(() => window.removeEventListener("resize", resize))
  })

  const state = () => foldState({ folded: chosen(), width: width(), beside: input.beside() })

  return {
    folded: () => state().folded,
    room: () => state().room,
    over,
    still,
    /** The fold button and the shortcut: with room it is the person's lasting choice; without, it lays the sidebar over the page. */
    toggle: (source: FoldSource) => {
      setStill(source === "keyboard")

      if (!state().room) return setOver(!over())

      const next = !chosen()

      setChosen(next)
      save(next)
    },
    close: () => setOver(false),
  }
}
