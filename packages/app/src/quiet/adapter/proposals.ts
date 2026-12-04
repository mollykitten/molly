import { Option, Schema } from "effect"
import { createEffect, createSignal, on, onCleanup, type Accessor } from "solid-js"
import { createStore, produce } from "solid-js/store"
import { Subsessions } from "@opencode/plugin-team/sessions/rpc"
import { useServer } from "@/runtime/server/current"
import { proposalCards, reconcile, type Phase } from "./proposals-map"

// The reading side of the proposals: what the plugin says, when it changes, and the answers. What a card says is
// `proposals-map.ts`.

const decodeFailure = Schema.decodeUnknownOption(Schema.Struct({ message: Schema.String }))

/** What a rejected call carries; the call's own error has a `message`, anything else reads as having none. */
type Failure = { readonly message?: string }

const messageOf = (failure: Failure) =>
  Option.match(decodeFailure(failure), { onNone: () => "", onSome: (value) => value.message })

/**
 * The proposals of a session, read from the sub-sessions plugin and read again when it says they changed, when the session
 * stops or starts working (a proposal is made during a turn), and after each answer. Empty while loading or when the plugin
 * is not there.
 */
export function createSubsessionProposals(input: {
  sessionID: Accessor<string | undefined>
  directory: Accessor<string | undefined>
  /** Anything whose change means the plugin may know more now, e.g. whether the session is working. */
  refreshOn?: Accessor<unknown>
  fallbackError?: Accessor<string>
}) {
  const server = useServer()
  const [proposals, setProposals] = createSignal<readonly Subsessions.Proposal[]>([])
  const [phases, setPhases] = createStore<Record<string, Phase | undefined>>({})
  let read = 0

  const rpc = () => server.ctx.sdk.api.rpc(Subsessions.Definition)

  const location = () => ({ location: { directory: input.directory() ?? "" } })

  const refresh = async () => {
    const sessionID = input.sessionID()

    if (!sessionID) return
    const turn = ++read

    try {
      const next = await rpc().proposals({ sessionID }, location())

      if (turn === read && sessionID === input.sessionID()) setProposals((previous) => reconcile(previous, next, phases))
    } catch {
      // The plugin may be off or the server gone: the cards stay as they were, and the next change reads again.
    }
  }

  // A session of its own has its own cards: nothing carries over from the one before.
  createEffect(
    on(input.sessionID, () => {
      read++
      setProposals([])
      setPhases(produce((draft) => Object.keys(draft).forEach((key) => delete draft[key])))
    }),
  )

  createEffect(
    on([input.sessionID, input.directory, () => input.refreshOn?.()], () => {
      void refresh()
    }),
  )

  createEffect(() => {
    const sessionID = input.sessionID()

    if (!sessionID) return

    const stop = rpc().events.on("changed", (event) => {
      if (event.data.sessionID === sessionID) void refresh()
    })

    onCleanup(stop)
  })

  const start = (id: string) => {
    if (phases[id]?.state === "starting") return
    setPhases(id, { state: "starting" })
    rpc()
      .start({ proposalID: id }, location())
      .then(
        () => setPhases(id, { state: "gone" }),
        (failure: Failure) => setPhases(id, { state: "failed", message: messageOf(failure) }),
      )
      .finally(() => void refresh())
  }

  const dismiss = (id: string) => {
    if (phases[id]?.state === "starting") return
    setPhases(id, { state: "gone" })
    rpc()
      .dismiss({ proposalID: id }, location())
      .catch(() => setPhases(id, undefined))
      .finally(() => void refresh())
  }

  return {
    cards: () => proposalCards(proposals(), phases, input.fallbackError?.() ?? ""),
    start,
    dismiss,
  }
}
