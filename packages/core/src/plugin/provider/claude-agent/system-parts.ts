export * as ClaudeSystemParts from "./system-parts.js"

import type { SystemPart } from "@opencode/ai/effect"
import { define, type Context } from "@opencode/plugin/effect/plugin"
import { Effect, Option, Schema } from "effect"
import { ClaudeProvider } from "./provider.js"

/**
 * molly: Claude gets Claude Code's `claude_code` preset as its base prompt, and the session's system parts are appended to
 * it (`language-model/system-prompt.ts`). These hooks shape the parts for that:
 *
 * - The first part is the base prompt. Without an agent `system` of its own it is OpenCode's stock base or a model
 *   optimizer's, a whole agent prompt that would clash with the preset, so it is emptied here. That is why this is a
 *   plugin of its own, registered after the model optimizers and before Molly's prompt plugin (`plugin/internal.ts`):
 *   Molly's plugin then writes its blocks for the preset into the part (`molly/prompt-blocks.ts`), and with Molly's
 *   prompts off, or on a request kind that plugin does not shape, it stays empty. An agent's own `system` is kept.
 * - Claude Code writes the date and the environment itself, so OpenCode's copies (`core/date`, `core/environment`) are
 *   taken out of the instructions part.
 */

const KINDS = ["context", "generate", "compaction"] as const

const InstructionsMetadata = Schema.Struct({
  experimental: Schema.Struct({
    instructions: Schema.Array(Schema.Struct({ key: Schema.String, text: Schema.String })),
  }),
})

/** The instructions Claude Code writes itself. */
export const SUPPLIED_BY_CLAUDE: ReadonlySet<string> = new Set(["core/date", "core/environment"])

export const register = Effect.fn("ClaudeSystemParts.register")(function* (ctx: Context) {
  yield* Effect.forEach(
    KINDS,
    (kind) =>
      ctx.session.hook(
        kind,
        (event) =>
          Effect.gen(function* () {
            const own = yield* ctx.agent.get({ agentID: event.agent }).pipe(
              Effect.map((agent) => agent.data.system !== undefined),
              // An agent that cannot be read keeps its prompt: dropping it could lose what the user wrote.
              Effect.orElseSucceed(() => true),
            )
            shape(event.system, own)
          }),
        { providerID: ClaudeProvider.ID },
      ),
    { discard: true },
  )
})

export const Plugin = define({
  id: "molly.claude-agent.system-parts",
  effect: register,
})

/** Empties the stock base part (unless it is the agent's own `system`) and drops the date and environment, in place. */
export function shape(system: SystemPart[], own: boolean) {
  const first = system[0]
  if (first && !own) system[0] = { ...first, text: "" }
  for (const [index, part] of system.entries()) {
    const metadata = Schema.decodeUnknownOption(InstructionsMetadata)(part.metadata)
    if (Option.isNone(metadata)) continue
    const text = metadata.value.experimental.instructions
      .filter((source) => SUPPLIED_BY_CLAUDE.has(source.key))
      .reduce((acc, source) => without(acc, source.text), part.text)
    if (text !== part.text) system[index] = { ...part, text }
  }
}

// The instructions part is its sources joined by a blank line, and a plugin may have added text after it.
function without(text: string, piece: string) {
  if (!piece) return text
  for (const candidate of [`${piece}\n\n`, `\n\n${piece}`, piece]) {
    const at = text.indexOf(candidate)
    if (at !== -1) return text.slice(0, at) + text.slice(at + candidate.length)
  }
  return text
}
