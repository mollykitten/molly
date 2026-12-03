export * as MollyProfilesPlugin from "./profiles.js"

import { appendFileSync } from "node:fs"
import { define } from "@opencode/plugin/effect/plugin"
import { ProfileApply, ProfileConfig, ProfileRepair, ProfilesRpc, type ModelProfile } from "@opencode/plugin-team/profiles"
import { Effect } from "effect"
import { OptimizePlugin } from "../optimize.js"
import { MollyPromptPlugin } from "./prompt.js"

/**
 * Per-model profiles (see docs/molly/model-profiles.md). Two plugins, because the two halves must sit at opposite ends
 * of the plugin order:
 *
 * - `Plugin` runs after `MollyPromptPlugin`. Its `context` hook picks the profile for the request's model, fills
 *   request options the request and the user's model settings left open, appends the profile's prompt section after
 *   `base.md` as its own system part, and hides the profile's tools. It also serves the `molly.profiles` RPC.
 * - `Repair` runs before upstream's `ToolInputRepairPlugin`, which would otherwise drop a misnamed key from a closed
 *   object before a profile rule could rename it.
 *
 * Which prompt wins (the `optimize.ts` question): the profile's section is only ever added where molly's `base.md`
 * applies, that is when the molly prompt is on and the agent has no `system` of its own. There `base.md` has already
 * replaced whatever `optimize.ts` put first, so nothing is said twice and the section is additive. With `MOLLY_PROMPT=0`,
 * or on an agent with its own `system`, `optimize.ts` stands alone and the profile adds no text.
 *
 * `MOLLY_PROFILES=0` turns the whole thing off. `MOLLY_PROFILE_LOG=<file>` appends one JSON line per request saying
 * which profile applied, which is how the bench checks that its "on" arm really ran on profiles.
 */

/** The profile each recent session's last request resolved to; `Repair` has no model of its own to look up. */
const recent = new Map<string, ModelProfile.Resolved | undefined>()
const RECENT_LIMIT = 512

const remember = (sessionID: string, resolved: ModelProfile.Resolved | undefined) => {
  recent.delete(sessionID)
  recent.set(sessionID, resolved)
  if (recent.size > RECENT_LIMIT) recent.delete(recent.keys().next().value as string)
}

/** For tests: the profile a session's last request resolved to. */
export const lastProfile = (sessionID: string) => recent.get(sessionID)

export function log(line: Record<string, unknown>, env: Record<string, string | undefined> = process.env) {
  const file = env.MOLLY_PROFILE_LOG?.trim()
  if (!file) return
  try {
    appendFileSync(file, `${JSON.stringify({ time: new Date().toISOString(), ...line })}\n`)
  } catch {
    // A log that cannot be written must never fail a request.
  }
}

export const Plugin = define({
  id: "molly.profiles",
  effect: Effect.fn("MollyProfilesPlugin")(function* (ctx) {
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        const model = yield* OptimizePlugin.resolveModel(ctx, event)
        const resolved = ProfileConfig.resolve(ctx.location.directory, model)
        remember(event.sessionID, resolved)
        const base = { session: event.sessionID, agent: event.agent, model: `${event.model.providerID}/${event.model.id}` }
        if (!resolved) return log({ ...base, profile: null })

        const variant = model.variants.find((item) => item.id === event.model.variant)
        const options = ProfileApply.applyOptions(event.options, resolved.options, {
          providerID: event.model.providerID,
          locked: ProfileApply.lockedKeys(model.settings, variant?.settings),
          noSampling: model.capabilities.temperature === false,
        })

        // The section rides on base.md: see the header for why it is not added anywhere else.
        const own = yield* ctx.agent.get({ agentID: event.agent }).pipe(
          Effect.map((agent) => agent.data.system !== undefined),
          Effect.orElseSucceed(() => true),
        )
        const section = MollyPromptPlugin.enabled(process.env) && !own && ProfileApply.appendSection(event.system, resolved)
        const hidden = ProfileApply.hideTools(event.tools, resolved.hideTools)

        log({
          ...base,
          profile: resolved.id,
          source: resolved.source,
          pattern: resolved.pattern,
          section,
          options: options.applied,
          skipped: options.skipped,
          hidden,
        })
        yield* Effect.logDebug(`molly profile ${resolved.id} for ${base.model}`)
      }).pipe(Effect.catch(() => Effect.void)),
    )

    yield* ctx.rpc
      .register(ProfilesRpc.Definition, {
        list: () => Effect.sync(() => ProfileConfig.describe(ctx.location.directory)),
        resolve: (input) =>
          Effect.sync(() => {
            const resolved = ProfileConfig.resolve(ctx.location.directory, input)
            return { profile: resolved ? ProfileConfig.applied(resolved) : null }
          }),
      })
      .pipe(Effect.orDie)
  }),
})

export const Repair = define({
  id: "molly.profiles.repair",
  effect: Effect.fn("MollyProfilesRepair")(function* (ctx) {
    yield* ctx.tool.hook("execute.before", (event) =>
      Effect.sync(() => {
        const rules = recent.get(event.sessionID)?.repair
        if (!rules || rules.length === 0) return
        const repaired = ProfileRepair.apply(rules, event.tool, event.input)
        if (repaired !== event.input) event.input = repaired
      }),
    )
  }),
})
