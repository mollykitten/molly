export * as SubsessionEvaluate from "./evaluate.js"

import { Effect } from "effect"
import { SubsessionSafety } from "./safety.js"

/** What a refusal remembered across the family holds for. */
export const REFUSAL_TTL = 30 * 60 * 1000

const SHELLS = new Set(["shell", "bash"])

export interface Event {
  readonly sessionID: string
  readonly action: string
  readonly resources: ReadonlyArray<string>
  effect: "allow" | "deny" | "ask"
  message?: string
}

export interface Deps {
  /** The session at the head of the family of `sessionID`. */
  readonly root: (sessionID: string) => Effect.Effect<string, unknown>
  /** What was stored as a refusal of this action in this family. */
  readonly refusal: (root: string, key: string) => Effect.Effect<unknown, unknown>
  /** The branches the family's sub-sessions work on, and the one of `sessionID` itself when it is a sub-session. */
  readonly branches: (root: string, sessionID: string) => Effect.Effect<{ readonly all: readonly string[]; readonly own: readonly string[] }, unknown>
  /** Drops a refusal that has run out, so the store does not keep what nobody will read again. */
  readonly forget?: (root: string, key: string) => Effect.Effect<void, unknown>
  readonly now: Effect.Effect<number>
  /** The action of the offer card, which only the user answers. */
  readonly offer: string
}

/**
 * The rules a linked session adds to a permission decision. They only ever tighten: a refusal the user gave in the
 * family stays refused, and joining a child's branch into other work asks. When one of them cannot be read it fails
 * closed: a store that will not answer is not a reason to let a call through. A refusal that cannot be checked denies; a
 * family that cannot be read asks.
 */
export const evaluate = (event: Event, deps: Deps): Effect.Effect<void> =>
  Effect.gen(function* () {
    // The offer is the user's answer to give, every time: no allow rule, saved or inherited, answers it for them.
    if (event.action === deps.offer) {
      event.effect = "ask"
      return
    }
    if (event.effect === "deny") return
    const unreadable = (what: string) => {
      event.effect = "ask"
      event.message = `Linked sessions could not be checked (${what}), so this asks you.`
    }
    const root = yield* deps.root(event.sessionID).pipe(Effect.option)
    if (root._tag === "None") return unreadable("the session family")
    const key = SubsessionSafety.refusalKey(event.action, event.resources)
    const refused = yield* deps.refusal(root.value, key).pipe(Effect.option)
    if (refused._tag === "None") {
      event.effect = "deny"
      event.message = "Whether the user refused this in a linked session could not be checked, so it is not allowed. Ask the user."
      return
    }
    const value = refused.value
    if (typeof value === "object" && value !== null) {
      const record = value as { readonly by?: unknown; readonly at?: unknown }
      if (record.by !== event.sessionID && typeof record.at === "number") {
        const now = yield* deps.now
        if (now - record.at < REFUSAL_TTL) {
          event.effect = "deny"
          event.message = "The user refused this in a linked session. Ask the user, not the other session."
          return
        }
        if (deps.forget) yield* deps.forget(root.value, key).pipe(Effect.ignore)
      }
    }
    // Joining a sub-session's branch into another line of work is the user's word to give.
    if (SHELLS.has(event.action)) {
      const branches = yield* deps.branches(root.value, event.sessionID).pipe(Effect.option)
      if (branches._tag === "None") return unreadable("the sub-session branches")
      if (event.resources.some((resource) => SubsessionSafety.mergesBranch(resource, branches.value.all, branches.value.own))) {
        event.effect = "ask"
        event.message = "This joins a sub-session's branch into other work: only the user decides that."
      }
    }
  })
