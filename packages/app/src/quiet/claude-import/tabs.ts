import { ALL_TABS, type Tab } from "./view"

/** The keys a tab list answers to. */
export const TAB_KEYS = ["ArrowRight", "ArrowLeft", "Home", "End"] as const

export type TabKey = (typeof TAB_KEYS)[number]

export const isTabKey = (key: string): key is TabKey => TAB_KEYS.some((known) => known === key)

/** The tab a key moves to from `current`: the arrows go round, Home and End go to the ends. */
export function tabAfter(current: Tab, key: TabKey): Tab {
  const last = ALL_TABS.length - 1
  const at = ALL_TABS.indexOf(current)

  switch (key) {
    case "Home":
      return ALL_TABS[0]!

    case "End":
      return ALL_TABS[last]!

    case "ArrowRight":
      return ALL_TABS[(at + 1) % ALL_TABS.length]!

    case "ArrowLeft":
      return ALL_TABS[(at + last) % ALL_TABS.length]!
  }
}
