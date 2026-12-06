export * as ClaudeIntegration from "./integration.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Stream, SubscriptionRef } from "effect"
import { Config } from "../../../config.js"
import type { IntegrationConnection } from "../../../integration/connection.js"
import { ProviderRefresh } from "../refresh.js"
import { ClaudeBilling } from "./claude/billing.js"
import type { ClaudeIO } from "./claude/io.js"
import { ClaudeProbe } from "./claude/probe.js"
import { ClaudeQueryOptions } from "./claude/query-options.js"
import type { ClaudeStatus } from "./claude/status.js"
import { ClaudeProvider } from "./provider.js"

export const METHOD_ID = "claude-login"

// The login method only records that the user chose Claude Code. The login itself belongs to `claude`, and the plugin
// never sees a token (specs/v2/claude-agent-provider.md, "Login").
// molly: what the UI says about this integration. `billing` is who pays ("subscription" or "api"; absent until known),
// `configDir` is the one Claude account folder molly uses (absent for the default login), and `ignoredConfigDirs` counts
// the further folders of a `configDir` list that molly does not use.
export interface Details {
  readonly billing?: ClaudeBilling.Billing
  readonly configDir?: string
  readonly ignoredConfigDirs?: number
  /** The Anthropic settings (key, token, base URL, cloud switches) the shell sets, by name; never their values. */
  readonly envNames?: ReadonlyArray<string>
  /** `envNames` are passed on to Claude (the option `useEnvironment`), so the chats do not run on the subscription. */
  readonly envUsed?: boolean
  /** `CLAUDE_CODE_OAUTH_TOKEN` is set in the shell. It is never passed to Claude (sign-in stays `claude auth login`). */
  readonly envOauthIgnored?: boolean
  /** Names (`baseURL`, `apiKey`, `headers`, ...) a project's own config set for Claude Agent and Molly did not read. */
  readonly projectIgnored?: ReadonlyArray<string>
}

export function details(input: {
  readonly settings: Readonly<Record<string, unknown>> | undefined
  readonly headers?: Readonly<Record<string, string>>
  readonly body?: Readonly<Record<string, unknown>>
  readonly env: Readonly<Record<string, string | undefined>>
  readonly state?: ClaudeStatus.State
  /** Dotted keys of a project's config that were dropped (`Config.ignored`). */
  readonly projectIgnored?: ReadonlyArray<string>
}): Details {
  const connection = ClaudeQueryOptions.connectionEnv({
    settings: input.settings,
    headers: input.headers,
    body: input.body,
  })
  // molly: the shell's key, token and base URL reach `claude` only with the option, so only then do they decide the billing.
  const useEnvironment = connection[ClaudeQueryOptions.USE_ENVIRONMENT] === "1"
  const names = ClaudeQueryOptions.anthropicEnvNames(input.env)
  const billing = ClaudeBilling.of({
    connection,
    env: useEnvironment ? input.env : {},
    account: input.state?.type === "ready" ? input.state.probe.account : undefined,
  })
  // The setting's own name: `providers.claude-agent.models.opus.settings.baseURL` is `baseURL`.
  const projectIgnored = [...new Set((input.projectIgnored ?? []).map((key) => key.split(".").at(-1) ?? key))].sort()
  const [dir] = ClaudeQueryOptions.accountDirs(input.settings?.configDir)
  const ignored = ClaudeQueryOptions.ignoredDirs(input.settings?.configDir).length
  return {
    ...(billing ? { billing } : {}),
    ...(dir ? { configDir: dir } : {}),
    ...(ignored > 0 ? { ignoredConfigDirs: ignored } : {}),
    ...(names.length > 0 ? { envNames: names, ...(useEnvironment ? { envUsed: true } : {}) } : {}),
    ...(input.env.CLAUDE_CODE_OAUTH_TOKEN ? { envOauthIgnored: true } : {}),
    ...(projectIgnored.length > 0 ? { projectIgnored } : {}),
  }
}

export const register = Effect.fn("ClaudeIntegration.register")(function* (
  ctx: Context,
  status: ClaudeStatus.Interface,
  io: ClaudeIO.Interface,
) {
  const config = yield* Effect.serviceOption(Config.Service)
  const read = Effect.fn("ClaudeIntegration.details")(function* (state?: ClaudeStatus.State) {
    const provider = yield* ctx.provider.get({ providerID: ClaudeProvider.ID }).pipe(Effect.option)
    const data = provider._tag === "Some" ? provider.value.data : undefined
    const ignored = Option.isSome(config) && config.value.ignored ? yield* config.value.ignored() : []
    return details({
      settings: data?.settings,
      headers: data?.headers,
      body: data?.body,
      env: io.env(),
      state,
      projectIgnored: ignored.flatMap((item) => item.keys),
    })
  })
  const current = { details: yield* read() }

  yield* ctx.integration.transform((editor) => {
    editor.update(ClaudeProvider.ID, (integration) => {
      integration.name = "Claude Agent"
      integration.metadata = { ...integration.metadata, ...current.details }
    })
    editor.method.update({
      integrationID: ClaudeProvider.ID,
      method: { id: METHOD_ID, type: "external", label: "Claude Code login (claude auth login)" },
    })
  })

  yield* SubscriptionRef.changes(status.state).pipe(
    Stream.runForEach((state) =>
      Effect.gen(function* () {
        if (state.type === "checking") return
        const next = yield* read(state)
        if (JSON.stringify(next) !== JSON.stringify(current.details)) {
          current.details = next
          yield* ctx.integration.reload()
        }
        const connection = yield* ctx.integration.connection.active(ClaudeProvider.ID)
        if (!connection) return
        yield* ctx.integration.connection.status({
          integrationID: ClaudeProvider.ID,
          connection,
          status: problem(state),
        })
      }),
    ),
    Effect.forkScoped,
  )

  // Check again when the user connects. opencode keeps a problem per connection, so a new connection starts with
  // none, and the user may have just run `claude auth login`.
  yield* ProviderRefresh.onSwitch(ClaudeProvider.ID, status.refresh())
})

function problem(state: ClaudeStatus.State): IntegrationConnection.Status | undefined {
  if (state.type === "missing")
    return {
      status: "needs_auth",
      message: "Claude Code is not installed. Install it, then run `claude auth login`.",
      url: "https://code.claude.com/docs/en/setup",
    }
  // The message already says what went wrong with Claude Code.
  if (state.type === "failed") return { status: "needs_auth", message: state.message }
  if (state.type === "ready" && !ClaudeProbe.isLoggedIn(state.probe.account))
    return { status: "needs_auth", message: ClaudeProbe.loginMessage(state.configDir) }
  return undefined
}
