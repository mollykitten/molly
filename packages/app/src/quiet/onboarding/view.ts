import { keyAnswer, keyReady, type KeyField, type ProvidersView } from "../settings/providers-view"
import { STEPS, type Mode, type State, type Step } from "./machine"

// What the setup screens decide from plain data, apart from solid and the server: the Claude line of the models step,
// the confirmation Bypass asks for, which progress segment is which, and where Tab goes at the edge of the dialog.

export const CLAUDE_AGENT = "claude-agent"

export const OPENROUTER = "openrouter"

/** The command the person runs in a terminal; Claude Code owns the sign-in. */
export const CLAUDE_LOGIN_COMMAND = "claude auth login"

export type ClaudeStatus =
  | { readonly type: "connected" }
  /** Chosen as a provider, but Claude Code says it cannot be used (not installed, not signed in). */
  | { readonly type: "problem"; readonly message: string }
  | { readonly type: "missing" }

/** Whether Claude Agent works, read from the provider list the server sent. */
export function claudeStatus(view: ProvidersView): ClaudeStatus {
  const line = view.connected.find((item) => item.id === CLAUDE_AGENT)

  if (!line) return { type: "missing" }

  const problem = line.problem ?? line.accounts.find((account) => account.problem)?.problem

  return problem ? { type: "problem", message: problem } : { type: "connected" }
}

/**
 * What the OpenRouter block of the models step shows: connected, a key form (with the text fields the server's form asks
 * for, none today), or nothing to show when the server offers no way to connect it (then the list below is all there is).
 */
export type OpenRouterStatus =
  | { readonly type: "connected" }
  | { readonly type: "key"; readonly fields: readonly KeyField[] }
  | { readonly type: "unavailable" }

export function openRouterStatus(view: ProvidersView): OpenRouterStatus {
  if (view.connected.some((item) => item.id === OPENROUTER)) return { type: "connected" }

  const line = view.available.find((item) => item.id === OPENROUTER)

  const key = line?.ways.find((way) => way.type === "key")

  if (!key) return { type: "unavailable" }

  // The block draws only the key. A required field with no default would leave Save disabled for a reason the person cannot
  // see, so the block steps aside and the list below (which draws every field) is where it connects.
  const blocked = key.fields.some((field) => field.required && !field.default)

  return blocked ? { type: "unavailable" } : { type: "key", fields: key.fields }
}

/** Whether the pasted key can be sent: the key and every required field of the server's form are filled. */
export function openRouterReady(fields: readonly KeyField[], key: string) {
  return keyReady(fields, key, {})
}

/** The answers that go with the key: the form's defaults. */
export function openRouterAnswer(fields: readonly KeyField[]) {
  return keyAnswer(fields, {})
}

/**
 * The providers list of the models step, without the two providers that have a block of their own: OpenRouter (the key form
 * on top) and Claude Agent (the sign-in command, "Check again", the status). Offering either a second time in the list is the
 * same thing twice. A connected one stays in the connected table, where it can be disconnected.
 */
export function withoutOwnBlocks(view: ProvidersView): ProvidersView {
  return { ...view, available: view.available.filter((line) => line.id !== CLAUDE_AGENT && line.id !== OPENROUTER) }
}

export type ModeChoice = {
  /** The mode now chosen. */
  readonly mode: Mode
  /** The mode waiting for a second press, if any. */
  readonly pending: Mode | undefined
}

/** Modes that do something the person might not expect; they take a second press. */
export const CONFIRMED: readonly Mode[] = ["bypass"]

/**
 * A press on a mode. Most modes are chosen at once; Bypass first asks (the screen shows its warning) and is chosen by the
 * next press on it or by its confirm button. Pressing any other mode drops the question.
 */
export function chooseMode(current: ModeChoice, pressed: Mode): ModeChoice {
  if (!CONFIRMED.includes(pressed)) return { mode: pressed, pending: undefined }

  if (current.mode === pressed) return { mode: pressed, pending: undefined }

  return current.pending === pressed ? { mode: pressed, pending: undefined } : { mode: current.mode, pending: pressed }
}

export type DotState = "current" | "visited" | "ahead"

/** A visited segment can be gone back to; one the person has not reached cannot. */
export function dotState(state: State, step: Step): DotState {
  if (STEPS[state.index] === step) return "current"

  return state.visited.includes(step) ? "visited" : "ahead"
}

/**
 * Where Tab should land when it would leave the dialog: the first control when the last one has it and Tab goes forward,
 * the last one when the first has it and Shift+Tab goes back. `undefined` leaves the key alone (the browser moves focus).
 * `active` is the focused control's index, or -1 when focus is not on one (the dialog or a heading has it).
 */
export function trapTarget(count: number, active: number, backwards: boolean): number | undefined {
  if (count === 0) return undefined

  if (backwards) return active <= 0 ? count - 1 : undefined

  return active === count - 1 ? 0 : undefined
}

const FORWARD = ["ArrowDown", "ArrowRight"]

const BACKWARD = ["ArrowUp", "ArrowLeft"]

/** The index a radio group's arrow key moves to (wrapping at the ends), or `undefined` for any other key. */
export function radioAfter(index: number, count: number, key: string): number | undefined {
  if (count === 0) return undefined

  if (FORWARD.includes(key)) return (index + 1) % count

  if (BACKWARD.includes(key)) return (index - 1 + count) % count

  return undefined
}

/**
 * Whether this Molly has been used before: the server has sessions. The setup is for someone who has just installed it; for a
 * person who already works here it is not shown by itself (they get a card with the one thing that is new to them instead,
 * and "Run setup again" in About is still there). Only the first look of a window decides this: a reset from About always
 * opens the setup.
 *
 * The window's own folders are not a fact: on a first start the desktop app creates and opens a default project by itself.
 */
export function hasBeenUsed(facts: { readonly existing?: boolean }): boolean {
  return facts.existing === true
}
