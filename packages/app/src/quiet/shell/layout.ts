import { createContext, createEffect, createSignal, onCleanup, useContext, type Accessor, type JSX } from "solid-js"
import type { QuietNav, QuietScreen, QuietSettingsPage, QuietTopbarModel } from "./model"

/**
 * What a page tells the shell: which of the mockups' screens it is (the inspector turns the session into the focus
 * screen) and what the top bar shows. The shell reads the route for everything else.
 */
export type QuietLayout = {
  screen: Accessor<QuietScreen | undefined>
  topbar: Accessor<QuietTopbarModel | undefined>
  /** What the page puts to the right of its column (the Memory screen's history). */
  aside: Accessor<JSX.Element | undefined>
  setScreen: (screen: QuietScreen | undefined) => void
  setTopbar: (model: QuietTopbarModel | undefined) => void
  setAside: (aside: JSX.Element | undefined) => void
  /** The settings page, and the settings navigation, while the settings screen is up. */
  page: Accessor<QuietSettingsPage | undefined>
  nav: Accessor<QuietNav | undefined>
  setPage: (page: QuietSettingsPage | undefined) => void
  setNav: (nav: QuietNav | undefined) => void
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
  const [page, setPage] = createSignal<QuietSettingsPage>()
  const [nav, setNav] = createSignal<QuietNav>()

  return {
    screen,
    topbar,
    aside,
    setScreen,
    setTopbar: (model) => setTopbar(() => model),
    setAside: (next) => setAside(() => next),
    board,
    setBoard,
    page,
    nav,
    setPage,
    setNav: (next) => setNav(() => next),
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

/** Publishes the settings screen's page and navigation for as long as it is mounted. */
export function useQuietSettings(page: Accessor<QuietSettingsPage | undefined>, nav: Accessor<QuietNav | undefined>) {
  const layout = useQuietLayout()

  createEffect(() => layout?.setPage(page()))
  createEffect(() => layout?.setNav(nav()))
  onCleanup(() => {
    layout?.setPage(undefined)
    layout?.setNav(undefined)
  })
}
