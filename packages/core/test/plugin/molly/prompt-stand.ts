import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { SystemPart } from "@opencode/ai/effect"
import { Agent } from "@opencode/core/agent"
import { AgentInstructions } from "@opencode/core/instructions/agent"
import { InstructionBuiltIns } from "@opencode/core/instructions/builtins"
import { Instructions } from "@opencode/core/instructions/index"
import { InstructionDiscovery } from "@opencode/core/instruction-discovery"
import { Plugin } from "@opencode/core/plugin"
import { AgentPlugin } from "@opencode/core/plugin/agent"
import { PluginHooks } from "@opencode/core/plugin/hooks"
import { PluginHost } from "@opencode/core/plugin/host"
import { IdentityPlugin } from "@opencode/core/plugin/identity"
import { MollyDocsPlugin } from "@opencode/core/plugin/molly/docs"
import { MollyHome } from "@opencode/core/plugin/molly/home"
import { MollyPromptPlugin } from "@opencode/core/plugin/molly/prompt"
import { ClaudeSystemParts } from "@opencode/core/plugin/provider/claude-agent/system-parts"
import { OptimizePlugin } from "@opencode/core/plugin/optimize"
import { PlanPlugin } from "@opencode/core/plugin/plan"
import { SkillPlugin } from "@opencode/core/plugin/skill"
import { Provider } from "@opencode/core/provider"
import { Session } from "@opencode/core/session"
import { SessionSystemPrompt } from "@opencode/core/session/system-prompt"
import { Skill } from "@opencode/core/skill"
import { SubagentTool } from "@opencode/core/tool/plugin/subagent"
import TeamPlugin, { guard as TeamGuardPlugin } from "@molly/plugin-team"
import type { SessionHooks } from "@opencode/plugin/effect/session"
import { Model } from "@opencode/schema/model"
import { Effect } from "effect"
import { readInitial } from "../../lib/instructions"

/**
 * A stand that builds the whole system prompt the way a session does (agent prompt, instructions with the skill
 * listing and the user's own `AGENTS.md`, then every prompt hook), with no model and no network. The snapshot tests in
 * `prompt-layers.test.ts` read it, and `MOLLY_PROMPT_DUMP=<dir>` writes what it builds for a person to read.
 */

export const TOOLS = ["execute", "shell", "read", "grep", "glob", "edit", "write", "subagent", "skill", "question"]

/** Written as a user who came from Claude Code would write it, which is what the import brings over. */
export const SAMPLE_USER_INSTRUCTIONS = [
  "# My rules",
  "",
  "Run long builds with run_in_background in Bash. Start a separate session with start_session for big work.",
  "Use the scout agent from ~/.claude/agents/ for searches. You run on Opus.",
].join("\n")

type Edit = Parameters<Parameters<Agent.Interface["transform"]>[0]>[0]

export const host = (config?: (editor: Edit) => void) =>
  Effect.gen(function* () {
    const agents = yield* Agent.Service
    const plugins = yield* Plugin.Service
    const pluginHost = yield* PluginHost.make(plugins, "test")
    const start = (plugin: { readonly effect: (ctx: typeof pluginHost) => Effect.Effect<unknown, unknown, unknown> }) =>
      plugin.effect(pluginHost) as Effect.Effect<unknown, never, never>
    // The order of `plugin/internal.ts`. Of the Claude Agent provider only its system-part hooks, which run before the
    // model optimizers and Molly's prompt like the rest of the provider plugins.
    yield* Effect.forEach(
      [
        AgentPlugin.Plugin,
        PlanPlugin.Plugin,
        SkillPlugin.Plugin,
        MollyDocsPlugin.Plugin,
        { effect: ClaudeSystemParts.register },
        ...OptimizePlugin.Plugins,
        MollyPromptPlugin.Plugin,
        IdentityPlugin.Plugin,
        TeamPlugin,
      ],
      (plugin) => start(plugin as never),
      { discard: true },
    )
    if (config) yield* agents.transform(config)
    yield* Effect.forEach([TeamGuardPlugin, MollyPromptPlugin.Explore, MollyPromptPlugin.Utility], (plugin) =>
      start(plugin as never),
    )
    // The subagent tool's list of agents, without the tool itself (which needs the job runner).
    yield* Effect.forEach(["context", "compaction", "generate"] as const, (kind) =>
      pluginHost.session.hook(kind, SubagentTool.listAvailable(agents) as never),
    )
    return agents
  })

const skillListing = Effect.gen(function* () {
  const skills = yield* Skill.Service
  return (yield* skills.list()).map((skill) => `${skill.id} | ${skill.name} | ${skill.description}`).join("\n")
})

/** The context event for one request, after every prompt hook ran. */
export const build = (input: {
  readonly agents: Agent.Interface
  readonly agent?: string
  readonly providerID: string
  readonly modelID: string
  readonly kind?: "context" | "compaction" | "generate"
  readonly user?: string
}) =>
  Effect.gen(function* () {
    const hooks = yield* PluginHooks.Service
    const info = yield* input.agents.get(Agent.ID.make(input.agent ?? "molly"))
    if (!info) return yield* Effect.die(new Error(`no agent ${input.agent}`))
    // The date and the environment (core/date, core/environment) and the agent's own text, as a session reads them.
    const rendered = (list: Instructions.List) =>
      readInitial(list).pipe(Effect.map((initial) => Instructions.renderInitial(list, initial.values)))
    const builtins = yield* rendered(yield* (yield* InstructionBuiltIns.Service).load())
    const agent = yield* rendered(AgentInstructions.make(info))
    const user =
      input.user === undefined
        ? ""
        : InstructionDiscovery.render([{ path: MollyHome.instructions(), content: input.user }])
    // The order of `session/context.ts`: skills, the user's instructions file, date and environment, then the agent. The
    // part carries its sources by key, as a session's does.
    const sources = [
      { key: "test/skills", text: yield* skillListing },
      { key: "test/user-instructions", text: user },
      ...builtins,
      ...agent,
    ]
      .map((source) => ({ key: String(source.key), text: source.text }))
      .filter((source) => source.text.length > 0)
    const event: SessionHooks["context"] = {
      sessionID: Session.ID.make("ses_molly_prompt_layers"),
      agent: info.id,
      model: Model.Ref.make({ providerID: Provider.ID.make(input.providerID), id: Model.ID.make(input.modelID) }),
      system: [
        SystemPart.make(info.system ?? SessionSystemPrompt.make(TOOLS)),
        {
          ...SystemPart.make(sources.map((source) => source.text).join("\n\n")),
          metadata: { experimental: { instructions: sources } },
        },
      ].filter((part) => part.text.length > 0),
      messages: [],
      tools: Object.fromEntries(
        TOOLS.map((name) => [name, { description: `stock ${name}`, input: { type: "object" } }]),
      ) as SessionHooks["context"]["tools"],
      options: {},
    }
    yield* hooks.trigger("session", input.kind ?? "context", event)
    return event
  })

/** The system text a provider receives: the parts joined the way `aisdk.ts` joins them. */
export function systemText(event: SessionHooks["context"]) {
  return event.system
    .map((part) => part.text)
    .filter(Boolean)
    .join("\n\n")
}

export function dump(name: string, sections: ReadonlyArray<readonly [string, string]>) {
  const dir = process.env.MOLLY_PROMPT_DUMP
  if (!dir) return
  mkdirSync(dir, { recursive: true })
  writeFileSync(
    join(dir, name),
    sections.map(([title, text]) => `==================== ${title} ====================\n${text}`).join("\n\n") + "\n",
  )
}
