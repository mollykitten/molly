export * as ModelGate from "./model-gate.js"

import type { Model } from "@opencode/schema/model"
import type { Session } from "@opencode/schema/session"
import { Context, Effect, Layer, Schema, Scope } from "effect"
import { makeLocationNode } from "@opencode/util/effect/app-node"

/**
 * A model call that was refused before it left. molly's spend caps raise it; the reason is written for the user and
 * becomes the message of the session's error, so it says what stopped and what to do.
 */
export class RefusedError extends Schema.TaggedError<RefusedError>()("ModelGate.RefusedError", {
  reason: Schema.String,
}) {
  override get message() {
    return this.reason
  }
}

/**
 * A request about to be made. `sessionID` is absent for a call that belongs to no session (the judge's review, a learn
 * review): `kind: "text"`, made through `Generate.text`.
 */
export interface Request {
  readonly sessionID?: Session.ID
  readonly kind: "primary" | "compaction" | "title" | "generate" | "text"
  readonly model: Model.Ref
}

/** What a finished call that no session records cost. Calls that belong to a session are counted from the session. */
export interface Usage {
  readonly model: Model.Ref
  readonly cost: number
  readonly tokens: { readonly input: number; readonly output: number }
}

export interface Interface {
  /** Registers a check run before every model call. The first to fail refuses it. Removed with the scope. */
  readonly guard: (
    check: (request: Request) => Effect.Effect<void, RefusedError>,
  ) => Effect.Effect<void, never, Scope.Scope>
  /** Registers a listener for the usage of calls that belong to no session. Removed with the scope. */
  readonly onUsage: (listener: (usage: Usage) => Effect.Effect<void>) => Effect.Effect<void, never, Scope.Scope>
  readonly check: (request: Request) => Effect.Effect<void, RefusedError>
  readonly report: (usage: Usage) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/ModelGate") {}

export const layer = Layer.sync(Service, () => {
  const checks = new Set<(request: Request) => Effect.Effect<void, RefusedError>>()
  const listeners = new Set<(usage: Usage) => Effect.Effect<void>>()
  const register = <T>(set: Set<T>, item: T) =>
    Effect.gen(function* () {
      set.add(item)
      yield* Scope.addFinalizer(
        yield* Scope.Scope,
        Effect.sync(() => set.delete(item)),
      )
    })
  return Service.of({
    guard: (check) => register(checks, check),
    onUsage: (listener) => register(listeners, listener),
    check: (request) => Effect.forEach([...checks], (check) => check(request), { discard: true }),
    // A listener only records: its failure (a full disk) must not break the call that already happened and was paid for.
    report: (usage) =>
      Effect.forEach(
        [...listeners],
        (listener) => Effect.suspend(() => listener(usage)).pipe(Effect.catchCause(() => Effect.void)),
        { discard: true },
      ),
  })
})

export const node = makeLocationNode({ service: Service, layer, deps: [] })

const open: Interface = {
  guard: () => Effect.void,
  onUsage: () => Effect.void,
  check: () => Effect.void,
  report: () => Effect.void,
}

/** The gate when the graph has one, else one that allows everything: a bare layer in a test or an embedding works. */
export const optional = Effect.serviceOption(Service).pipe(
  Effect.map((gate) => (gate._tag === "Some" ? gate.value : open)),
)
