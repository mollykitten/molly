export * as FlagsLogPlugin from "./flags-log.js"

import { define } from "@opencode/plugin/effect/plugin"
import { Effect, Record } from "effect"
import { Flag } from "../../flag.js"

/**
 * Logs which flags are on when the server starts, so a packaged build shows what molly's defaults (`MollyFlags`)
 * actually resolved to. Nothing here changes behavior.
 */
export const Plugin = define({
  id: "molly.flags-log",
  effect: Effect.fn(function* () {
    const flags = yield* Flag.Service
    const all = yield* flags.all
    const on = Record.keys(all)
      .filter((key) => all[key].enabled)
      .sort()
    yield* Effect.logInfo(`molly flags on: ${on.length === 0 ? "none" : on.join(", ")}`, {
      sources: Object.fromEntries(on.map((key) => [key, all[key].source])),
    })
  }),
})
