import { createSignal, onCleanup, onMount } from "solid-js"

/** Where the open sidebar's width, as the person dragged it, is kept across reloads and windows. */
export const WIDTH_KEY = "quiet.nav.width"

/** The open sidebar's width (px): the kit's `--qk-nav-width-session` by default, and the range the handle drags it within. */
export const NAV_WIDTH = { initial: 238, min: 200, max: 400 } as const

/** A width as the sidebar can use it: a whole number within the range. */
const clamp = (width: number) => Math.min(NAV_WIDTH.max, Math.max(NAV_WIDTH.min, Math.round(width)))

/** A kept width as the sidebar can use it: a whole number within the range, the default for anything else. Pure, for the tests. */
export function navWidth(raw: string | null) {
  const value = raw === null || raw.trim() === "" ? Number.NaN : Number(raw)

  if (!Number.isFinite(value)) return NAV_WIDTH.initial

  return clamp(value)
}

const load = () => {
  try {
    return navWidth(localStorage.getItem(WIDTH_KEY))
  } catch {
    return NAV_WIDTH.initial
  }
}

const save = (width: number) => {
  try {
    if (width === NAV_WIDTH.initial) return localStorage.removeItem(WIDTH_KEY)

    localStorage.setItem(WIDTH_KEY, String(width))
  } catch {
    // Not kept; the width still holds in this window.
  }
}

/**
 * The open sidebar's width. A drag changes it on every move and keeps it once, when the drag ends (`commit`); the keyboard and the
 * reset keep it at once.
 */
export function createSidebarWidth(input?: {
  /** Read and keep the person's width (not in the Lab). */ keep?: boolean
}) {
  const keep = input?.keep ?? true
  const [width, setWidth] = createSignal(keep ? load() : NAV_WIDTH.initial)

  onMount(() => {
    // Another window resized its sidebar: this one follows, as it would after a reload.
    const storage = (event: StorageEvent) => {
      if (keep && (event.key === WIDTH_KEY || event.key === null)) setWidth(load())
    }

    window.addEventListener("storage", storage)
    onCleanup(() => window.removeEventListener("storage", storage))
  })

  return {
    width,
    resize: (next: number) => setWidth(clamp(next)),
    commit: () => keep && save(width()),
    reset: () => {
      setWidth(NAV_WIDTH.initial)

      if (keep) save(NAV_WIDTH.initial)
    },
  }
}
