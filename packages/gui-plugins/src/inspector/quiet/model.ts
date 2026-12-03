// The view model of the Quiet inspector (screen 07). The view renders it; `map.ts` builds it from real data and the
// app's fixtures from the mockup's sample content.

export type Action = { label: string; onSelect?: () => void }

/** One linked repo, as a row of the inspector and of the header popover. `note` is set when it cannot be used yet. */
export type QuietRepo = { name: string; role?: string; branch?: string; path: string; note?: string }

/** The header's "+2 repos" and the popover behind it. */
export type QuietReposModel = {
  /** "+2 repos". */
  label: string
  title: string
  hint: string
  /** Something is linked but cannot be used: the chip is drawn in the warning color. */
  attention: boolean
  items: readonly QuietRepo[]
}

export type QuietInspectorModel = {
  waiting?: {
    title: string
    items: readonly {
      ask: string
      /** Risk flags of a learned skill, shown under the ask. */
      flags?: readonly string[]
      primary: { label: string; onSelect?: () => void }
      secondary?: { label: string; onSelect?: () => void }
    }[]
  }
  changes?: {
    title: string
    link: { label: string; onSelect?: () => void }
    files: readonly { path: string; added?: number; removed?: number }[]
  }
  checks?: {
    title: string
    link: { label: string; onSelect?: () => void }
    items: readonly { name: string; state: "passed" | "pending"; note: string }[]
  }
  plan?: {
    title: string
    /** Accessible names of the tick marks. */
    labels: { done: string; notDone: string }
    items: readonly { text: string; done: boolean }[]
  }
  team?: {
    title: string
    link: { label: string; onSelect?: () => void }
    members: readonly { name: string; role: string; state: "waiting" | "done" | "idle"; label: string }[]
  }
  repos?: {
    title: string
    items: readonly QuietRepo[]
  }
  learned?: {
    /** "Learned" and the accent word "today". */
    title: readonly [string, string]
    items: readonly { name: string; summary: string; primary?: Action; secondary?: Action }[]
  }
  meter?: { percent: number; left: string; right: string }
}
