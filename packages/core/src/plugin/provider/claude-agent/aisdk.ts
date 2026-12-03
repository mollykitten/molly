export * as ClaudeAISDK from "./aisdk.js"

import type { Context } from "@opencode/plugin/effect/plugin"
import { Effect } from "effect"
import { ClaudeAccounts } from "./claude/accounts.js"
import { ClaudeQueryOptions } from "./claude/query-options.js"
import type { ClaudeSessions } from "./claude/sessions.js"
import { ClaudeAgentLanguageModel } from "./language-model/claude-agent-language-model.js"
import { ClaudeProvider } from "./provider.js"

export const register = Effect.fn("ClaudeAISDK.register")(function* (ctx: Context, sessions: ClaudeSessions.Interface) {
  const context = yield* Effect.context<never>()
  const run = Effect.runPromiseWith(context)
  const accounts = ClaudeAccounts.make({ sessions, storage: ctx.storage })
  // The hook runs for every model, so each distinct list is warned about once.
  const warned = new Set<string>()
  yield* ctx.aisdk.hook(
    "sdk",
    (evt) =>
      Effect.gen(function* () {
        if (evt.package !== ClaudeProvider.PACKAGE) return
        // opencode spreads the model's settings into options, next to the configured headers and body
        const connection = ClaudeQueryOptions.connectionEnv({
          settings: evt.options,
          headers: evt.options.headers,
          body: evt.options.body,
        })
        // molly uses one Claude account only, so ClaudeAccounts never has a second folder to rotate to.
        const configDirs = ClaudeQueryOptions.accountDirs(evt.options.configDir)
        const ignored = ClaudeQueryOptions.ignoredDirs(evt.options.configDir)
        const listed = [...configDirs, ...ignored].join("\n")
        if (ignored.length > 0 && !warned.has(listed)) {
          warned.add(listed)
          yield* Effect.logWarning("molly uses one Claude account; the other configDir folders are ignored", {
            using: configDirs[0],
            ignored,
          })
        }
        const dependencies: ClaudeAgentLanguageModel.Dependencies = {
          run: (request, signal) => run(accounts.run(request, configDirs), { signal }),
        }
        evt.sdk = {
          languageModel: (modelID: string) => new ClaudeAgentLanguageModel.Model(modelID, dependencies, connection),
        }
      }),
    { providerID: ClaudeProvider.ID },
  )
})
