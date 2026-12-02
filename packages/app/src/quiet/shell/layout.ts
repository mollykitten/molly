import { createContext, createEffect, createSignal, onCleanup, useContext, type Accessor, type JSX } from "solid-js"
import type { QuietScreen, QuietTopbarModel } from "./model"

/**
 * What a page tells the shell: which of the mockups' screens it is (the inspector turns the session into the focus
 * screen) and what the top bar shows. The shell reads the route for everything else.
 */
export type QuietLayout = {
  screen: Accessor<QuietScreen | undefined>
  topbar: Accessor<QuietTopbarModel | undefined>
  setScreen: (screen: QuietScreen | undefined) => void
  setTopbar: (model: QuietTopbarModel | undefined) => void
  /** The page's aside, to the right of it (the inbox of the automations screen). */
  aside: Accessor<JSX.Element | undefined>
  setAside: (aside: JSX.Element | undefined) => void
  /** The Kanban board takes the window in place of the page; the page stays mounted underneath. */
  board: Accessor<boolean>
  setBoard: (open: boolean) => void
}

export const QuietLayoutContext = createContext<QuietLayout>()

export function createQuietLayout(): QuietLayout {
  const [screen, setScreen] = createSignal<QuietScreen>()
  const [topbar, setTopbar] = createSignal<QuietTopbarModel>()
  const [aside, setAside] = createSignal<JSX.Element>()
  const [board, setBoard] = createSignal(false)

  return {
    screen,
    topbar,
    setScreen,
    setTopbar: (model) => setTopbar(() => model),
    aside,
    setAside: (element) => setAside(() => element),
    board,
    setBoard,
  }
}

/** The shell's layout, or undefined when the page is not inside the Quiet shell. */
export const useQuietLayout = () => useContext(QuietLayoutContext)

/** Publishes the page's top bar for as long as it is mounted. */
export function useQuietTopbar(model: Accessor<QuietTopbarModel | undefined>) {
  const layout = useQuietLayout()

  createEffect(() => layout?.setTopbar(model()))
  onCleanup(() => layout?.setTopbar(undefined))
}

/** Publishes the page's screen for as long as it is mounted. */
export function useQuietScreen(screen: Accessor<QuietScreen | undefined>) {
  const layout = useQuietLayout()

  createEffect(() => layout?.setScreen(screen()))
  onCleanup(() => layout?.setScreen(undefined))
}

/** Publishes the page's aside for as long as it is mounted. */
export function useQuietAside(aside: Accessor<JSX.Element | undefined>) {
  const layout = useQuietLayout()

  createEffect(() => layout?.setAside(aside()))
  onCleanup(() => layout?.setAside(undefined))
}
