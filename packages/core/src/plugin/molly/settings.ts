export * as MollySettingsPlugin from "./settings.js"

import { define } from "@opencode/plugin/effect/plugin"
import { MollySettings } from "@opencode/schema/molly-settings"
import { decisionsFile } from "@molly/plugin-sandbox/log"
import { read as readDecisions } from "@molly/plugin-sandbox/decisions"
import { mollyHome } from "@molly/plugin-sandbox/paths"
import { hasBackend } from "@molly/plugin-sandbox/process-sandbox"
import * as SandboxConfig from "@molly/plugin-sandbox/user-config"
import { Effect, Semaphore } from "effect"
import { JudgeProfile } from "./judge-profile.js"
import { JudgeTrust } from "./judge-trust.js"
import { SettingsBench } from "./settings-bench.js"
import { SettingsJudge } from "./settings-judge.js"
import { VerifyProfile } from "./verify-profile.js"

export const PLUGIN_ID = "molly.settings"

/**
 * The server side of the Safety and Developer settings pages (`MollySettings`, in `@opencode/schema`). It reads and
 * writes the user's own molly files under `$MOLLY_HOME` (the sandbox config, the judge settings, the approval store) and
 * reads the decision log and the bench results. A project's `.molly/*` files are read, never written. The client
 * never names a file: the file names are fixed here (a bench run is picked by a plain id inside the runs directory), and
 * the project directory is the location of the call.
 *
 * The files are read again on every call and by the engines on every command, so a change here applies at once and
 * nothing is cached.
 */
export const Plugin = define({
  id: PLUGIN_ID,
  effect: Effect.fn(function* (ctx) {
    const directory: string = ctx.location.directory
    // Two quick clicks on the page must not read the same file and each write over the other.
    const writing = Semaphore.makeUnsafe(1)

    const verify = Effect.fn("MollySettings.verify")(function* (): Effect.fn.Return<MollySettings.Verify> {
      const profile = yield* JudgeProfile.load(directory)
      const base = { directory, file: VerifyProfile.FILE }
      if (profile._tag === "missing") return { ...base, state: "missing", commands: [] }
      if (!profile.parsed.ok) return { ...base, state: "invalid", hash: profile.hash, commands: [], problem: profile.parsed.error }
      const state = JudgeTrust.state(yield* JudgeProfile.trustStore(), yield* JudgeProfile.projectKey(directory), profile.hash)
      // The judge keeps no per-command results (only the last verdict of a session), so there is no `lastRun` to show.
      return {
        ...base,
        state,
        hash: profile.hash,
        commands: profile.parsed.profile.commands.map((command) => ({
          name: command.name,
          command: command.run,
          required: command.required,
          timeoutSec: Math.round(command.timeoutMs / 1000),
        })),
      }
    })

    const safety = Effect.fn("MollySettings.safety")(function* (): Effect.fn.Return<MollySettings.Safety> {
      const view = SandboxConfig.view()
      return {
        sandbox: { supported: hasBackend(process.platform), ...view },
        judge: SettingsJudge.view(directory),
        verify: yield* verify(),
        decisionsFile: SandboxConfig.tilde(decisionsFile(mollyHome())),
        home: mollyHome(),
      }
    })

    yield* ctx.rpc
      .register(MollySettings.Definition, {
        safety: () => safety(),

        updateSandbox: ({ patch }, call) =>
          guarded(invalid(call), () => SandboxConfig.update(patch)).pipe(Semaphore.withPermit(writing), Effect.andThen(safety)),

        updateJudge: (input, call) =>
          guarded(invalid(call), () => SettingsJudge.update(input)).pipe(Semaphore.withPermit(writing), Effect.andThen(safety)),

        trustProfile: ({ hash }, call) =>
          JudgeProfile.trust(directory, hash).pipe(
            Effect.catchTags({
              Stale: (error) => Effect.fail(call.error("stale", error.message, {})),
              NothingToTrust: (error) => Effect.fail(call.error("missing", error.message, {})),
              StoreFailed: (error) => Effect.die(error),
            }),
            Semaphore.withPermit(writing),
            Effect.andThen(safety),
          ),

        decisions: ({ filter, limit }) =>
          Effect.try(() => ({ items: readDecisions(filter, limit) })).pipe(Effect.orElseSucceed(() => ({ items: [] }))),

        benchRuns: () =>
          Effect.try(() => ({ dir: SandboxConfig.tilde(SettingsBench.runsDir()), runs: SettingsBench.runs() })).pipe(
            Effect.orElseSucceed(() => ({ dir: SandboxConfig.tilde(SettingsBench.runsDir()), runs: [] })),
          ),

        benchCompare: ({ a, b }, call) =>
          Effect.suspend(() => {
            const result = SettingsBench.compare(a, b)
            if (result) return Effect.succeed(result)
            const run = SettingsBench.load(a) ? b : a
            return Effect.fail(call.error("unknown", `No finished bench run called "${run}".`, { run }))
          }),
      })
      .pipe(
        // The page is a window onto files: a host that refuses the registration must not take the other plugins down.
        Effect.catchCause((cause) => Effect.logWarning("the molly settings RPC is unavailable", { cause })),
      )
  }),
})

const invalid =
  <E>(call: { readonly error: (type: "invalid", message: string, data: { readonly reason: string }) => E }) =>
  (message: string) =>
    call.error("invalid", message, { reason: message })

/** Runs a file write, turning "the patch cannot be applied" into the call's declared `invalid` error. Anything else is a bug. */
function guarded<E>(raise: (message: string) => E, run: () => void) {
  return Effect.try({ try: run, catch: (error) => error }).pipe(
    Effect.catch((error) =>
      error instanceof SandboxConfig.InvalidPatch ? Effect.fail(raise(error.message)) : Effect.die(error),
    ),
  )
}
