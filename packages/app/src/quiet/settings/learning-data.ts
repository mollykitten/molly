import { createMemo, createResource, createSignal } from "solid-js"
import { Learn } from "@molly/plugin-learn/rpc"
import { messageOf, settled, useSettingsRpc } from "./data"
import { whenAvailable } from "./retry"

export type LearnApply = "auto" | "ask"

/**
 * Whether the learner applies what passed its checks on its own, or asks first: read from and written to the plugin, for
 * the Settings row and the setup's step, so both change the same setting.
 */
export function createLearnApply() {
  const { ctx } = useSettingsRpc()
  const rpc = createMemo(() => ctx()?.sdk.api.rpc(Learn.Definition))
  const [error, setError] = createSignal<string>()

  const [apply, { mutate }] = createResource(rpc, (client) =>
    whenAvailable(() => client.preferences({})).then((answer): LearnApply => answer.apply),
  )

  const set = async (next: LearnApply) => {
    const client = rpc()

    if (!client) return
    const before = settled(apply)

    setError(undefined)
    mutate(next)

    try {
      await client.configure({ apply: next })
    } catch (failure) {
      mutate(before)
      // SAFETY: a rejected RPC call carries an error with a `message`; `messageOf` copes with one that has none.
      setError(messageOf(failure as Error))
    }
  }

  return { apply: () => settled(apply), error, set: (next: LearnApply) => void set(next) }
}
