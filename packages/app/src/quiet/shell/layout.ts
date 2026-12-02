import { createContext, createEffect, createSignal, onCleanup, useContext, type Accessor } from "solid-js"
import type { QuietNav, QuietScreen, QuietSettingsPage, QuietTopbarModel } from "./model"

/**
 * What a page tells the shell: which of the mockups' screens it is (the inspector turns the session into the focus
 * screen) and what the top bar shows. The shell reads the route for everything else.
 */
export type QuietLayout = {
  screen: Accessor<QuietScreen | undefined>
  topbar: Accessor<QuietTopbarModel | undefined>
  /** The settings page, and the settings navigation, while the settings screen is up. */
  page: Accessor<QuietSettingsPage | undefined>
  nav: Accessor<QuietNav | undefined>
  setScreen: (screen: QuietScreen | undefined) => void
  setTopbar: (model: QuietTopbarModel | undefined) => void
  setPage: (page: QuietSettingsPage | undefined) => void
  setNav: (nav: QuietNav | undefined) => void
}

export const QuietLayoutContext = createContext<QuietLayout>()

export function createQuietLayout(): QuietLayout {
  const [screen, setScreen] = createSignal<QuietScreen>()
  const [topbar, setTopbar] = createSignal<QuietTopbarModel>()
  const [page, setPage] = createSignal<QuietSettingsPage>()
  const [nav, setNav] = createSignal<QuietNav>()

  return {
    screen,
    topbar,
    page,
    nav,
    setScreen,
    setTopbar: (model) => setTopbar(() => model),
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
