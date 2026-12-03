export * as SubsessionStatus from "./status.js"

/**
 * What a sub-session is doing, as the sidebar's dot and the parent's list show it:
 * `starting` (admitted, not started), `working`, `idle` (finished a turn), `waiting` (blocked on the user's answer),
 * `failed` (the last turn failed), `stopped` (the last turn was interrupted).
 */
export type Status = "starting" | "working" | "idle" | "waiting" | "failed" | "stopped"

export type Event =
  | { readonly type: "turn.started" }
  | { readonly type: "turn.succeeded" }
  | { readonly type: "turn.failed" }
  | { readonly type: "turn.interrupted" }
  | { readonly type: "asked" }
  | { readonly type: "answered" }

/** The status after an event. A turn that ends while a question is open still ends: the question dies with it. */
export function next(status: Status, event: Event): Status {
  switch (event.type) {
    case "turn.started":
      return "working"
    case "turn.succeeded":
      return "idle"
    case "turn.failed":
      return "failed"
    case "turn.interrupted":
      return "stopped"
    case "asked":
      return status === "starting" || status === "working" ? "waiting" : status
    case "answered":
      return status === "waiting" ? "working" : status
  }
}

/** The status of a session read from its record: the times and outcome it carries, and whether a request awaits an answer. */
export function derive(input: {
  readonly busy?: number
  readonly idle?: number
  readonly outcome?: "succeeded" | "failed" | "interrupted"
  readonly waiting: boolean
}): Status {
  // `idle` still holds the previous execution's end while a new one runs: the newer of the two decides.
  const running = input.busy !== undefined && (input.idle === undefined || input.busy >= input.idle)
  if (running) return input.waiting ? "waiting" : "working"
  if (input.busy === undefined && input.idle === undefined) return "starting"
  if (input.outcome === "failed") return "failed"
  if (input.outcome === "interrupted") return "stopped"
  return "idle"
}

/** Doing work right now, or about to: the sessions whose end the parent still waits for. */
export const working = (status: Status) => status === "starting" || status === "working"

/** Holds one of the parent's slots: a session waiting on an answer still counts against the limit. */
export const occupies = (status: Status) => working(status) || status === "waiting"

export interface Child {
  readonly id: string
  readonly status: Status
}

/**
 * What the parent does when `ended` finishes a turn: it always gets the note, and is woken only when no sibling is still
 * working, so a burst of finishing sessions makes one continuation, not one per session.
 */
export function onEnded(children: readonly Child[], ended: string): { readonly wake: boolean; readonly stillWorking: readonly string[] } {
  const stillWorking = children.filter((child) => child.id !== ended && working(child.status)).map((child) => child.id)
  return { wake: stillWorking.length === 0, stillWorking }
}

/** Whether a new sub-session fits under `limit` (a positive whole number). */
export const canStart = (children: readonly Child[], limit: number) =>
  children.filter((child) => occupies(child.status)).length < limit

/** A message to a sub-session waits behind its current work, and goes straight in when it is idle. */
export const deliveryFor = (status: Status): "steer" | "queue" => (occupies(status) ? "queue" : "steer")
