import { createEffect, createSignal, on, onCleanup, type Accessor } from "solid-js"
import { Learn } from "@molly/plugin-learn/rpc"
import { useServer } from "@/runtime/server/current"

// What the learner changed on its own because of this session: read from the plugin, read again when it says something
// changed, and undone through it. `learned-map.ts` says what each notice reads.

/**
 * The automatic changes of a session. Empty while loading or when the plugin is not there. A change applied after the turn
 * is over arrives with the plugin's `changed` event.
 */
export function createLearnedChanges(input: {
  sessionID: Accessor<string | undefined>
  directory: Accessor<string | undefined>
  /** Anything whose change means the plugin may know more now, e.g. whether the session is working. */
  refreshOn?: Accessor<unknown>
}) {
  const server = useServer()
  const [changes, setChanges] = createSignal<readonly Learn.Applied[]>([])
  const [failed, setFailed] = createSignal<string>()
  let read = 0

  const rpc = () => server.ctx.sdk.api.rpc(Learn.Definition)

  const location = () => ({ location: { directory: input.directory() ?? "" } })

  const refresh = async () => {
    const sessionID = input.sessionID()

    if (!sessionID) return
    const turn = ++read

    try {
      const next = await rpc().state({ sessionID }, location())

      if (turn === read && sessionID === input.sessionID()) setChanges(next.applied)
    } catch {
      // The plugin may be off or the server gone: the notices stay as they were, and the next change reads again.
    }
  }

  createEffect(
    on(input.sessionID, () => {
      read++
      setChanges([])
      setFailed(undefined)
    }),
  )

  createEffect(
    on([input.sessionID, input.directory, () => input.refreshOn?.()], () => {
      void refresh()
    }),
  )

  createEffect(() => {
    if (!input.sessionID()) return

    const stop = rpc().events.on("changed", () => void refresh())

    onCleanup(stop)
  })

  const undo = (entry: string) => {
    setFailed(undefined)
    rpc()
      .undo({ entry }, location())
      .then(refresh, () => setFailed(entry))
  }

  return { changes, undo, /** The entry whose Undo was last refused. */ failed }
}
