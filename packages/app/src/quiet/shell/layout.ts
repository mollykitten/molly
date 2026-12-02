import { createContext, createEffect, createSignal, onCleanup, useContext, type Accessor } from "solid-js"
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
}

export const QuietLayoutContext = createContext<QuietLayout>()

export function createQuietLayout(): QuietLayout {
  const [screen, setScreen] = createSignal<QuietScreen>()
  const [topbar, setTopbar] = createSignal<QuietTopbarModel>()

  return { screen, topbar, setScreen, setTopbar: (model) => setTopbar(() => model) }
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
