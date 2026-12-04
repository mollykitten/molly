import { Option, Schema } from "effect"
import { MollyClaudeImport } from "@opencode/schema/molly-claude-import"
import { MollyOnboarding } from "@opencode/schema/molly-onboarding"
import type { RpcCallOptions, RpcClient } from "@opencode/client/promise"

// The window's way to the server's `molly.claude-import` and `molly.onboarding` RPCs: typed async methods, and the server's
// own refusal (`invalid`) as a plain `Error` whose message is the reason. Every other failure (a server that does not have
// the RPC yet, a dropped connection) is rethrown as it came, so callers such as `whenAvailable` still recognise it.
// Neither RPC is for anyone but this window: an agent has no route to them (`codemode/api-policy.ts`).

export type Item = MollyClaudeImport.Item
export type Kind = MollyClaudeImport.Kind
export type Action = MollyClaudeImport.Action
export type Choice = MollyClaudeImport.Choice
export type Scan = MollyClaudeImport.Scan
export type Report = MollyClaudeImport.Report
export type OnboardingState = MollyOnboarding.State

type ImportRpc = Omit<RpcClient<typeof MollyClaudeImport.Definition>, "events">
type OnboardingRpc = Omit<RpcClient<typeof MollyOnboarding.Definition>, "events">

/** What of `ctx.sdk.api` the client needs; the real thing is one, so is a fake in a test. */
export type ClaudeImportApi = {
  readonly rpc: {
    (definition: typeof MollyClaudeImport.Definition): ImportRpc & {
      readonly events?: Pick<RpcClient<typeof MollyClaudeImport.Definition>["events"], "on">
    }
    (definition: typeof MollyOnboarding.Definition): OnboardingRpc & {
      readonly events?: Pick<RpcClient<typeof MollyOnboarding.Definition>["events"], "on">
    }
  }
}

export type ClaudeImportClient = {
  /** Reads the asked sources of the Claude Code setup now (all four with none named). */
  scan(only?: readonly Kind[]): Promise<Scan>
  /** Copies the ticked items; what could not be copied comes back with its reason. */
  apply(choices: readonly Choice[]): Promise<Report>
  /** Calls `handler` when something was imported (the agents, skills and servers lists are stale). */
  onImported(handler: () => void): () => void
  /** The first-run setup: done or not, kept on the server. */
  onboarding(): Promise<OnboardingState>
  finishOnboarding(): Promise<OnboardingState>
  resetOnboarding(): Promise<OnboardingState>
  onOnboardingChanged(handler: () => void): () => void
}

const decodeFailure = Schema.decodeUnknownOption(Schema.Struct({ type: Schema.optionalKey(Schema.String), message: Schema.String }))

/** The reason of the server's refusal (`invalid`), or nothing when the failure is something else. */
export const refusalMessage = (failure: Parameters<typeof decodeFailure>[0]) =>
  Option.match(decodeFailure(failure), { onNone: () => undefined, onSome: (value) => (value.type === "invalid" ? value.message : undefined) })

/** `directory` is the location the calls carry; the setup does not depend on a project, so Settings passes none. */
export function claudeImportClient(api: ClaudeImportApi, directory?: string): ClaudeImportClient {
  const imports = api.rpc(MollyClaudeImport.Definition)
  const setup = api.rpc(MollyOnboarding.Definition)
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
    scan: (only) => call(() => imports.scan(only ? { only: [...only] } : {}, options)),
    apply: (choices) => call(() => imports.apply({ choices: [...choices] }, options)),
    onImported: (handler) => imports.events?.on("changed", handler) ?? (() => {}),
    onboarding: () => call(() => setup.get({}, options)),
    finishOnboarding: () => call(() => setup.finish({}, options)),
    resetOnboarding: () => call(() => setup.reset({}, options)),
    onOnboardingChanged: (handler) => setup.events?.on("changed", handler) ?? (() => {}),
  }
}
