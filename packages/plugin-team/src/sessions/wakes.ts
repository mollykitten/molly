export * as SubsessionWakes from "./wakes.js"

/**
 * A limit on how often the reports of sub-sessions start the parent without anyone writing to it. Each wake is a whole
 * model turn, and a parent that messages a child that reports back could go on for ever: after the limit the parent waits
 * for the user. The count starts over on the user's own message.
 */

export const key = (parentID: string) => `wakes:${parentID}`

export interface State {
  readonly count: number
  /** The user message the count belongs to: another one starts it over. */
  readonly user?: string
}

/** A stored value as a state; anything else is a fresh count. */
export function decode(value: unknown): State {
  if (typeof value !== "object" || value === null) return { count: 0 }
  const record = value as { readonly count?: unknown; readonly user?: unknown }
  return {
    count: typeof record.count === "number" && Number.isFinite(record.count) && record.count >= 0 ? Math.floor(record.count) : 0,
    ...(typeof record.user === "string" ? { user: record.user } : {}),
  }
}

/** One wake asked for under `limit`: whether it may happen, and the state to store when it does. */
export function step(state: State, user: string | undefined, limit: number): { readonly wake: boolean; readonly next: State } {
  const current: State = state.user === user ? state : { count: 0, ...(user !== undefined ? { user } : {}) }
  if (current.count >= limit) return { wake: false, next: current }
  return { wake: true, next: { ...current, count: current.count + 1 } }
}
