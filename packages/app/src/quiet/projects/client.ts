import { Option, Schema } from "effect"
import { MollyProjects } from "@opencode/schema/molly-projects"
import type { RpcCallOptions, RpcClient } from "@opencode/client/promise"

// The window's way to the server's `molly.projects` RPC: typed async methods, and the server's own refusal (`invalid`) as a
// plain `Error` whose message is the reason, ready to show under a form. Every other failure (a server that does not have
// the RPC yet, a dropped connection) is rethrown as it came, so callers such as `whenAvailable` still recognise it.

export type Entry = MollyProjects.Entry

export type ProjectSettings = MollyProjects.ProjectSettings

export type Defaults = MollyProjects.Defaults

export type List = MollyProjects.List

export type Preset = MollyProjects.Preset

export type Presets = MollyProjects.Presets

export type ImportResult = MollyProjects.ImportResult

type Rpc = Omit<RpcClient<typeof MollyProjects.Definition>, "events">

/** What of `ctx.sdk.api` the client needs; the real thing is one, so is a fake in a test. */
export type ProjectsApi = {
  readonly rpc: (definition: typeof MollyProjects.Definition) => Rpc & {
    readonly events?: Pick<RpcClient<typeof MollyProjects.Definition>["events"], "on">
  }
}

export type ProjectsClient = {
  /** The file read again: the projects with settings (most recently active first), the defaults, the branch prefix, a damaged file's `error`. */
  list(): Promise<List>
  /** Replaces a project's settings. */
  save(projectID: string, settings: ProjectSettings): Promise<Entry>
  /** Drops a project's settings: it starts with the defaults again. */
  reset(projectID: string): Promise<void>
  setDefaults(defaults: Defaults): Promise<Defaults>
  /** Marks the move from environments as shown. */
  ackMigration(): Promise<void>
  /** Claude Desktop's presets, read now. */
  presets(): Promise<Presets>
  /** Turns the presets with these keys into the settings of their projects. */
  import(keys: readonly string[]): Promise<ImportResult>
  /** Records the extra folders a session may write; answers the folders as recorded. The project is the one of the client's directory. */
  bind(sessionID: string, folders: readonly string[]): Promise<readonly string[]>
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
 * `directory` is the location the calls carry. The file is the user's own and does not depend on a project, so the settings
 * page passes none; `bind` needs the new session's folder, because the server takes the project from it.
 */
export function projectsClient(api: ProjectsApi, directory?: string): ProjectsClient {
  const rpc = api.rpc(MollyProjects.Definition)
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
    save: (projectID, settings) => call(() => rpc.save({ projectID, settings }, options)),
    reset: (projectID) => call(() => rpc.reset({ projectID }, options)).then(() => undefined),
    setDefaults: (defaults) => call(() => rpc.setDefaults({ defaults }, options)),
    ackMigration: () => call(() => rpc.ackMigration({}, options)).then(() => undefined),
    presets: () => call(() => rpc.presets({}, options)),
    import: (keys) => call(() => rpc.import({ keys }, options)),
    bind: (sessionID, folders) => call(() => rpc.bind({ sessionID, folders }, options)).then((answer) => answer.folders),
    folders: (sessionID) => call(() => rpc.folders({ sessionID }, options)).then((answer) => answer.folders),
    onChanged: (handler) => rpc.events?.on("changed", handler) ?? (() => {}),
  }
}