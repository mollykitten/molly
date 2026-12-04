import { Option, Schema } from "effect"
import { MollyEnvironments } from "@opencode/schema/molly-environments"
import type { RpcCallOptions, RpcClient } from "@opencode/client/promise"

// The window's way to the server's `molly.environments` RPC: typed async methods, and the server's own refusal (`invalid`)
// as a plain `Error` whose message is the reason, ready to show under a form. Every other failure (a server that does not
// have the RPC yet, a dropped connection) is rethrown as it came, so callers such as `whenAvailable` still recognise it.

export type Environment = MollyEnvironments.Environment

export type EnvironmentInput = MollyEnvironments.EnvironmentInput

export type Settings = MollyEnvironments.Settings

export type Local = MollyEnvironments.Local

export type List = MollyEnvironments.List

export type Preset = MollyEnvironments.Preset

export type Presets = MollyEnvironments.Presets

export type ImportResult = MollyEnvironments.ImportResult

type Rpc = Omit<RpcClient<typeof MollyEnvironments.Definition>, "events">

/** What of `ctx.sdk.api` the client needs; the real thing is one, so is a fake in a test. */
export type EnvironmentsApi = {
  readonly rpc: (definition: typeof MollyEnvironments.Definition) => Rpc & {
    readonly events?: Pick<RpcClient<typeof MollyEnvironments.Definition>["events"], "on">
  }
}

export type EnvironmentsClient = {
  /** The file read again: environments (last used first), the built-in Local, the branch prefix, a damaged file's `error`. */
  list(): Promise<List>
  /** No `id` creates, a known `id` replaces. */
  save(environment: EnvironmentInput): Promise<Environment>
  remove(id: string): Promise<void>
  /** Marks an environment as just used. */
  touch(id: string): Promise<void>
  /** The settings of the built-in Local. */
  setLocal(settings: Settings): Promise<Local>
  /** Claude Desktop's presets, read now. */
  presets(): Promise<Presets>
  /** Turns the presets with these keys into environments. */
  import(keys: readonly string[]): Promise<ImportResult>
  /** Records the extra folders a session may write; answers the folders as recorded. */
  bind(environmentID: string, sessionID: string, folders: readonly string[]): Promise<readonly string[]>
  /** The extra folders recorded for a session. */
  folders(sessionID: string): Promise<readonly string[]>
  /** Calls `handler` whenever the file changes, until the returned function is called. Nothing on a server without events. */
  onChanged(handler: () => void): () => void
}

const decodeFailure = Schema.decodeUnknownOption(Schema.Struct({ type: Schema.optionalKey(Schema.String), message: Schema.String }))

/** What a failed call says: an RPC error or an Error carries `message`; anything else is shown as it is. */
export const failureMessage = (failure: Parameters<typeof decodeFailure>[0]) =>
  Option.match(decodeFailure(failure), { onNone: () => String(failure), onSome: (value) => value.message })

/** The reason of the server's refusal (`invalid`), or nothing when the failure is something else. */
export const refusalMessage = (failure: Parameters<typeof decodeFailure>[0]) =>
  Option.match(decodeFailure(failure), { onNone: () => undefined, onSome: (value) => (value.type === "invalid" ? value.message : undefined) })

/**
 * `directory` is the location the calls carry. The file is the user's own and does not depend on a project, so the
 * settings page passes none; a window that has a project may pass it.
 */
export function environmentsClient(api: EnvironmentsApi, directory?: string): EnvironmentsClient {
  const rpc = api.rpc(MollyEnvironments.Definition)
  const options: RpcCallOptions | undefined = directory ? { location: { directory } } : undefined

  const call = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run()
    } catch (failure) {
      const message = refusalMessage(failure)

      throw message === undefined ? failure : new Error(message)
    }
  }

  return {
    list: () => call(() => rpc.list({}, options)),
    save: (environment) => call(() => rpc.save({ environment }, options)),
    remove: (id) => call(() => rpc.remove({ id }, options)).then(() => undefined),
    touch: (id) => call(() => rpc.touch({ id }, options)).then(() => undefined),
    setLocal: (settings) => call(() => rpc.setLocal({ settings }, options)),
    presets: () => call(() => rpc.presets({}, options)),
    import: (keys) => call(() => rpc.import({ keys }, options)),
    bind: (environmentID, sessionID, folders) =>
      call(() => rpc.bind({ environmentID, sessionID, folders }, options)).then((answer) => answer.folders),
    folders: (sessionID) => call(() => rpc.folders({ sessionID }, options)).then((answer) => answer.folders),
    onChanged: (handler) => rpc.events?.on("changed", handler) ?? (() => {}),
  }
}
