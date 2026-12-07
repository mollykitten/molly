import { MollyUsage } from "@opencode/schema/molly-usage"
import type { RpcCallOptions, RpcClient } from "@opencode/client/promise"

// The window's way to the server's `molly.usage` RPC: the state of every meter, a refresh that asks the key's endpoint again,
// and the server's `changed` event.

export type UsageState = MollyUsage.State

export type UsageRow = MollyUsage.Row

export type UsageWindow = MollyUsage.Window

type Rpc = Omit<RpcClient<typeof MollyUsage.Definition>, "events">

/** What of `ctx.sdk.api` the client needs; the real thing is one, so is a fake in a test. */
export type UsageApi = {
  readonly rpc: (definition: typeof MollyUsage.Definition) => Rpc & {
    readonly events?: Pick<RpcClient<typeof MollyUsage.Definition>["events"], "on">
  }
}

export type UsageClient = {
  state(): Promise<UsageState>
  /** The same, asking the key's endpoint again even if its last answer is younger than a minute. */
  refresh(): Promise<UsageState>
  /** Calls `handler` whenever a meter moved, until the returned function is called. Nothing on a server without events. */
  onChanged(handler: () => void): () => void
}

/** Usage is the user's own, not a project's: the calls carry no location unless the caller has one. */
export function usageClient(api: UsageApi, directory?: string): UsageClient {
  const rpc = api.rpc(MollyUsage.Definition)
  const options: RpcCallOptions | undefined = directory ? { location: { directory } } : undefined

  return {
    state: () => rpc.state({}, options),
    refresh: () => rpc.refresh({}, options),
    onChanged: (handler) => rpc.events?.on("changed", handler) ?? (() => {}),
  }
}
