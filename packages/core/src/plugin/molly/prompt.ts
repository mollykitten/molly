export * as MollyPromptPlugin from "./prompt.js"

import { define } from "@opencode/plugin/effect/plugin"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Effect } from "effect"
import { Agent } from "../../agent.js"
import { SessionSystemPrompt } from "../../session/system-prompt.js"
import { PROMPT_EXPLORE } from "../agent.js"

import BASE from "./prompts/base.md" with { type: "text" }
import COMPACTION from "./prompts/compaction.md" with { type: "text" }
import TOOLS from "./prompts/tools.md" with { type: "text" }

/**
 * molly's own prompts, built in (the texts are `prompts/*.md`, written from a behavior spec without the originals):
 *
 * - `base.md` replaces the stock base prompt of every agent that has no `system` of its own: `build`, `general`, `plan`
 *   and molly's role agents (the `molly` brain, scout, implementer, ...). Those set `instructions`, not `system`, so
 *   they get this base and their role text is appended after it. Upstream's `explore` ships its text as a `system`, so
 *   `Explore` (below) moves it to `instructions`; an agent from a user's config or agent file with its own `system`
 *   keeps it, and so do the hidden utility agents (title, summary), whose output format is their whole job.
 * - `tools.md` replaces the description of every tool that has a `## <tool name>` section.
 * - `compaction.md` replaces the compaction prompt.
 *
 * `MOLLY_PROMPT=0` switches the whole plugin off and gives the stock prompts back, without a rebuild.
 */

/** The three texts as compiled in, for tests and for anything that wants to show them. */
export const texts = { base: BASE, tools: TOOLS, compaction: COMPACTION } as const

/** The switch the user's earlier plugin had, kept with the same name and value. */
export const enabled = (env: Record<string, string | undefined>) => env.MOLLY_PROMPT !== "0"

/** `tools.md`: a `## tool-name` line starts a section; text before the first section is a free-form header. */
export function parseToolSections(markdown: string): Map<string, string> {
  const sections = new Map<string, string>()
  let name: string | undefined
  let buf: string[] = []
  const flush = () => {
    if (name) sections.set(name, buf.join("\n").trim())
    buf = []
  }
  let fenced = false
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) fenced = !fenced
    const match = !fenced && /^## +([A-Za-z0-9_.:-]+)\s*$/.exec(line)
    if (match) {
      flush()
      name = match[1]
    } else if (name) {
      buf.push(line)
    }
  }
  flush()
  return sections
}

// A stock description may end with a list the harness builds for each session ("Available subagents:" ...).
const INJECTED_TAIL = /^Available [A-Za-z ]+:\s*$/m

/** The new text, followed by the stock description's per-session tail when it has one. */
export function mergeDescription(original: unknown, replacement: string): string {
  if (typeof original !== "string") return replacement
  const tail = INJECTED_TAIL.exec(original)
  return tail ? `${replacement}\n\n${original.slice(tail.index)}` : replacement
}

/**
 * The base prompt for an agent as the model should see it, or undefined when molly's prompts are off or the agent has a
 * `system` of its own (which then keeps it). The plugin below writes the same text into the first system part. A provider
 * that replaces that part with its own prompt (Claude Agent: Claude Code's) asks for it here instead, so it does not depend
 * on hook order and gives the same text for a chat and for its compaction and generate branches (they share the prompt
 * cache, so their system prompts must match).
 */
export function baseFor(input: { readonly hasSystem: boolean; readonly tools: ReadonlyArray<string> }) {
  if (!enabled(process.env) || input.hasSystem) return undefined
  return SessionSystemPrompt.render(BASE.trimEnd(), [...input.tools])
}

export const toolSections = parseToolSections(TOOLS)

export function applyToolDescriptions(tools: SessionHooks["context"]["tools"]) {
  for (const [name, text] of toolSections) {
    const tool = tools[name]
    if (!tool || !text) continue
    tool.description = mergeDescription(tool.description, text)
  }
}

export const Plugin = define({
  id: "molly.prompt",
  effect: Effect.fn("MollyPromptPlugin")(function* (ctx) {
    yield* ctx.session.hook("context", (event) =>
      Effect.gen(function* () {
        if (!enabled(process.env)) return
        const system = event.system[0]
        if (system) {
          const own = yield* ctx.agent.get({ agentID: event.agent }).pipe(
            Effect.map((agent) => agent.data.system !== undefined),
            // An agent that cannot be read keeps its prompt: replacing it could drop what the user wrote.
            Effect.orElseSucceed(() => true),
          )
          if (!own)
            event.system[0] = { ...system, text: SessionSystemPrompt.render(BASE.trimEnd(), Object.keys(event.tools)) }
        }
        applyToolDescriptions(event.tools)
      }).pipe(Effect.catch(() => Effect.void)),
    )

    yield* ctx.session.hook("compaction", (event) =>
      Effect.sync(() => {
        const system = event.system[0]
        if (!enabled(process.env) || !system) return
        event.system[0] = { ...system, text: COMPACTION.trimEnd() }
      }),
    )
  }),
})

/**
 * Upstream's `explore` agent carries its read-only text as a `system`, which would replace `base.md`. Here that text
 * becomes the agent's `instructions`, so it sits after the base like every role's does. Registered after the config
 * agent plugin: a `system` the user set for `explore` differs from the stock text, so it is left alone, and the user
 * keeps full control of that agent.
 */
export const Explore = define({
  id: "molly.prompt.explore",
  effect: Effect.fn("MollyPromptExplore")(function* (ctx) {
    yield* ctx.agent.transform((editor) => {
      if (!enabled(process.env)) return
      const explore = editor.get(Agent.ID.make("explore"))
      if (explore?.system !== PROMPT_EXPLORE || explore.instructions !== undefined) return
      editor.update(explore.id, (agent) => {
        agent.instructions = PROMPT_EXPLORE
        delete agent.system
      })
    })
  }),
})
