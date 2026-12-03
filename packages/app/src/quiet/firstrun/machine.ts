/**
 * The first-run screen's two doors: open a folder (the folder picker, handled where the screen is mounted) and clone a
 * repository. Cloning is a form, then one clone at a time. A result that comes back for an earlier attempt, or after the
 * screen is gone, changes nothing.
 */
export type FirstRunState =
  | { readonly status: "choose" }
  | { readonly status: "form"; readonly url: string; readonly parent?: string; readonly error?: string }
  | { readonly status: "cloning"; readonly attempt: number; readonly url: string; readonly parent: string }
  | { readonly status: "disposed" }

export type FirstRunEvent =
  | { readonly type: "clone.opened" }
  | { readonly type: "form.closed" }
  | { readonly type: "url.changed"; readonly url: string }
  | { readonly type: "parent.chosen"; readonly parent: string }
  | { readonly type: "clone.submitted"; readonly attempt: number }
  | { readonly type: "clone.succeeded"; readonly attempt: number; readonly directory: string }
  | { readonly type: "clone.failed"; readonly attempt: number; readonly message: string }
  | { readonly type: "disposed" }

export type FirstRunEffect =
  | { readonly type: "clone.start"; readonly attempt: number; readonly url: string; readonly parent: string }
  /** The cloned folder becomes a project and its first session opens. */
  | { readonly type: "project.open"; readonly directory: string }

export type FirstRunTransition = { readonly state: FirstRunState; readonly effects: readonly FirstRunEffect[] }

export const INITIAL_FIRST_RUN: FirstRunState = Object.freeze({ status: "choose" })

const NONE: readonly FirstRunEffect[] = []

const DISPOSED: FirstRunState = Object.freeze({ status: "disposed" })

export function transitionFirstRun(state: FirstRunState, event: FirstRunEvent): FirstRunTransition {
  if (state.status === "disposed") return unchanged(state)

  if (event.type === "disposed") return { state: DISPOSED, effects: NONE }

  switch (event.type) {
    case "clone.opened":
      return state.status === "choose" ? { state: { status: "form", url: "" }, effects: NONE } : unchanged(state)

    case "form.closed":
      return state.status === "form" ? { state: INITIAL_FIRST_RUN, effects: NONE } : unchanged(state)

    case "url.changed":
      return state.status === "form" ? { state: { ...state, url: event.url, error: undefined }, effects: NONE } : unchanged(state)

    case "parent.chosen":
      return state.status === "form" ? { state: { ...state, parent: event.parent, error: undefined }, effects: NONE } : unchanged(state)

    case "clone.submitted": {
      if (state.status !== "form") return unchanged(state)
      const url = state.url.trim()

      if (!url || !state.parent) return unchanged(state)

      return {
        state: { status: "cloning", attempt: event.attempt, url, parent: state.parent },
        effects: [{ type: "clone.start", attempt: event.attempt, url, parent: state.parent }],
      }
    }

    case "clone.succeeded":
      if (state.status !== "cloning" || state.attempt !== event.attempt) return unchanged(state)

      return { state: INITIAL_FIRST_RUN, effects: [{ type: "project.open", directory: event.directory }] }

    case "clone.failed":
      if (state.status !== "cloning" || state.attempt !== event.attempt) return unchanged(state)

      return {
        state: { status: "form", url: state.url, parent: state.parent, error: event.message },
        effects: NONE,
      }
  }
}

/** Whether the form can be sent: an address and a destination. */
export function selectCanClone(state: FirstRunState) {
  return state.status === "form" && state.url.trim() !== "" && state.parent !== undefined
}

function unchanged(state: FirstRunState): FirstRunTransition {
  return { state, effects: NONE }
}
