/**
 * The first-run setup as a small machine: seven steps in a fixed order, each of which can be left as it is (skipped), the
 * whole of it can be skipped, and the person can go back. The machine holds where the person is and what they decided on
 * the way; what a decision does (connect a model, add a folder, switch the theme) is done by the step that makes it, not
 * here. Finishing and skipping both end it, and the server remembers that it ended (`molly.onboarding`).
 */

export const STEPS = ["welcome", "models", "folders", "permissions", "learning", "theme", "import"] as const

export type Step = (typeof STEPS)[number]

/** The permission modes of Claude Code, in the order the composer's picker will list them. */
export const MODES = ["manual", "accept-edits", "plan", "auto", "bypass"] as const

export type Mode = (typeof MODES)[number]

/** The mode a new session starts in until the person says otherwise. */
export const DEFAULT_MODE: Mode = "manual"

export type Theme = "system" | "light" | "dark"

export type State = {
  readonly status: "running" | "finished" | "skipped"
  readonly index: number
  /** Steps the person left with "Skip" (not "Next"), so the last screen can say what was left for later. */
  readonly skipped: readonly Step[]
  /** Steps the person has been on, so the progress dots show where they have been. */
  readonly visited: readonly Step[]
  readonly mode: Mode
  readonly theme: Theme
}

export type Event =
  | { readonly type: "next" }
  | { readonly type: "back" }
  | { readonly type: "skip" }
  | { readonly type: "goto"; readonly step: Step }
  | { readonly type: "mode"; readonly mode: Mode }
  | { readonly type: "theme"; readonly theme: Theme }
  | { readonly type: "finish" }
  | { readonly type: "skipAll" }

export const initial = (theme: Theme = "system"): State => ({
  status: "running",
  index: 0,
  skipped: [],
  visited: ["welcome"],
  mode: DEFAULT_MODE,
  theme,
})

export const stepOf = (state: State): Step => STEPS[state.index]!

export const isLast = (state: State) => state.index === STEPS.length - 1

export const isFirst = (state: State) => state.index === 0

const unique = <T>(list: readonly T[]) => [...new Set(list)]

function moveTo(state: State, index: number): State {
  const next = Math.max(0, Math.min(STEPS.length - 1, index))

  return { ...state, index: next, visited: unique([...state.visited, STEPS[next]!]) }
}

export function transition(state: State, event: Event): State {
  if (state.status !== "running") return state

  switch (event.type) {
    case "next":
      // "Next" on the last step is "Finish": the setup ends where it is.
      return isLast(state) ? { ...state, status: "finished" } : moveTo(state, state.index + 1)

    case "back":
      return moveTo(state, state.index - 1)

    case "skip": {
      const step = stepOf(state)
      // The welcome screen has nothing to skip; "Skip setup" is its way out.

      if (step === "welcome") return state
      const marked = { ...state, skipped: unique([...state.skipped, step]) }

      return isLast(state) ? { ...marked, status: "finished" } : moveTo(marked, state.index + 1)
    }

    case "goto":
      return moveTo(state, STEPS.indexOf(event.step))

    case "mode":
      return { ...state, mode: event.mode }

    case "theme":
      return { ...state, theme: event.theme }

    case "finish":
      return { ...state, status: "finished" }

    case "skipAll":
      return { ...state, status: "skipped" }
  }
}

/** A step the person went through without skipping it (they were on it and pressed Next, or went past it). */
export function completed(state: State): readonly Step[] {
  return state.visited.filter((step) => !state.skipped.includes(step) && STEPS.indexOf(step) < state.index)
}

/** 1-based position and total, for "Step 3 of 6". */
export function progress(state: State) {
  return { position: state.index + 1, total: STEPS.length }
}
