export * as PluginInternal from "./internal.js"

import type { Plugin } from "@opencode/plugin/effect/plugin"
import { LayerNode } from "@opencode/util/effect/layer-node"
import type { Generation } from "./service.js"
import { httpClient, httpFetch } from "@opencode/util/effect/app-node-platform"
import { AppProcess } from "@opencode/util/process"
import { Context, Effect, Scope } from "effect"
import { Agent } from "../agent.js"
import { App } from "../app.js"
import { Artifact } from "../artifact.js"
import { BlobStore } from "../blob-store.js"
import { Model } from "../model.js"
import { ModelResolver } from "../model-resolver.js"
import { Provider } from "../provider.js"
import { Command } from "../command.js"
import { Config } from "../config.js"
import { Credential } from "../credential.js"
import { aiClient } from "../effect/app-node-platform.js"
import { ConfigAgentPlugin } from "../config/plugin/agent.js"
import { ConfigCommandPlugin } from "../config/plugin/command.js"
import { ConfigFormatterPlugin } from "../config/plugin/formatter.js"
import { ConfigInstructionPlugin } from "../config/plugin/instruction.js"
import { ConfigMcpPlugin } from "../config/plugin/mcp.js"
import { ConfigObservers } from "../config/plugin/observers.js"
import { ConfigProviderPlugin } from "../config/plugin/provider.js"
import { ConfigPolicyPlugin } from "../config/plugin/policy.js"
import { ConfigReferencePlugin } from "../config/plugin/reference.js"
import { ConfigSessionSearchPlugin } from "../config/plugin/session-search.js"
import { ConfigSkillPlugin } from "../config/plugin/skill.js"
import { VideoGeneration } from "../video-generation.js"
import { Project } from "../project.js"
import { Worktree } from "../worktree.js"
import { WorktreeStrategies } from "../worktree/strategies.js"
import { Bus } from "../bus.js"
import { Environment } from "../environment/index.js"
import { FileAccess } from "../file-access.js"
import { FileMutation } from "../file-mutation.js"
import { FileWrite } from "../file-write.js"
import { Flag } from "../flag.js"
import { Formatter } from "../formatter.js"
import { Generate } from "../generate.js"
import { ModelGate } from "../model-gate.js"
import { Form } from "../form.js"
import { FileSystem } from "../filesystem.js"
import { LocationWatcherPolicy } from "../filesystem/location-watcher-policy.js"
import { FSUtil } from "@opencode/util/fs-util"
import { Global } from "@opencode/util/global"
import { Image } from "../image.js"
import { InstructionDiscovery } from "../instruction-discovery.js"
import { Integration } from "../integration.js"
import { Job } from "../job.js"
import { KV } from "../kv.js"
import { Location } from "../location.js"
import { Machines } from "../machine/machines.js"
import { ModelsDev } from "../models-dev.js"
import { Mcp } from "../mcp/index.js"
import { Npm } from "@opencode/util/npm"
import { Permission } from "../permission.js"
import { Reference } from "../reference.js"
import { WebSearch } from "../websearch.js"
import { Ripgrep } from "../ripgrep.js"
import { Automation } from "../automation.js"
import { Session } from "../session.js"
import { SessionCompaction } from "../session/compaction.js"
import { SessionContext } from "../session/context.js"
import { SessionExecution } from "../session/execution.js"
import { SessionInstructions } from "../session/instructions.js"
import { SessionSearch } from "../session/search.js"
import { SessionSearchBuild } from "../session/search-build.js"
import { SubagentJob } from "../session/subagent-job.js"
import { SharedCache } from "../shared-cache.js"
import { Shell } from "../shell.js"
import { ShellSelect } from "../shell/select.js"
import { Snapshot } from "../snapshot.js"
import { Skill } from "../skill.js"
import { SkillDiscovery } from "../skill/discovery.js"
import { Watcher } from "../filesystem/watcher.js"
import { PatchTool } from "../tool/plugin/patch.js"
import { EditTool } from "../tool/plugin/edit.js"
import { GlobTool } from "../tool/plugin/glob.js"
import { GrepTool } from "../tool/plugin/grep.js"
import { ImageGenerateTool } from "../tool/plugin/image-generate.js"
import { VideoGenerateTool } from "../tool/plugin/video-generate.js"
import { CdTool } from "../tool/plugin/cd.js"
import { MachineTools } from "../tool/plugin/machine.js"
import { McpEventTools } from "../tool/plugin/mcp-events.js"
import { McpResourceTools } from "../tool/plugin/mcp-resource.js"
import { OpenCodeTools } from "../tool/plugin/opencode.js"
import { QuestionTool } from "../tool/plugin/question.js"
import { ReadTool } from "../tool/plugin/read.js"
import { ArtifactTools } from "../tool/plugin/artifact.js"
import { AutomationTools } from "../tool/plugin/automation.js"
import { SessionInterruptTool } from "../tool/plugin/session-interrupt.js"
import { SessionSearchTools } from "../tool/plugin/session-search.js"
import { ShellTool } from "../tool/plugin/shell.js"
import { SkillTool } from "../tool/plugin/skill.js"
import { SubagentTool } from "../tool/plugin/subagent.js"
import { CodeModeAgentsPlugin } from "../tool/plugin/codemode-agents.js"
import { CodeModeAgents } from "../codemode/agents.js"
import { PlanTool } from "../tool/plugin/plan.js"
import { Tool } from "../tool.js"
import { ToolOutput } from "../tool-output.js"
import { WebFetchTool } from "../tool/plugin/webfetch.js"
import { WebSearchTool } from "../tool/plugin/websearch.js"
import { WellKnown } from "../wellknown.js"
import { WriteTool } from "../tool/plugin/write.js"
import { AgentPlugin } from "./agent.js"
import BrowserPlugin from "@opencode/plugin-browser"
import DesignPlugin, { agent as DesignAgentPlugin, agentGuard as DesignAgentGuardPlugin } from "@molly/plugin-design"
import TeamPlugin, { guard as TeamGuardPlugin, makeSubsessions } from "@molly/plugin-team"
import { MollySubsessionFolders } from "./molly/subsession-folders.js"
import { BrowserTunnelHost } from "@opencode/plugin-browser/experimental/tunnel-host"
import MollyLearnPlugin from "@molly/plugin-learn"
import MollySandboxPlugin from "@molly/plugin-sandbox"
import { fromPromise } from "@opencode/plugin/promise/adapter"
import { BrowserTunnelGateway } from "../experimental/browser-tunnel.js"
import { CommandPlugin } from "./command.js"
import { IdentityPlugin } from "./identity.js"
import { ForkNoticePlugin } from "./fork-notice.js"
import { HomeMemoryPlugin } from "./home-memory.js"
import { PlanPlugin } from "./plan.js"
import { GoalPlugin } from "./goal.js"
import { MollyPromptPlugin } from "./molly/prompt.js"
import { MollyDocsPlugin } from "./molly/docs.js"
import { MollyProfilesPlugin } from "./molly/profiles.js"
import { FlagsLogPlugin } from "./molly/flags-log.js"
import { LinksPlugin } from "./molly/links.js"
import { Database } from "../database/database.js"
import { BoardPlugin } from "./molly/board.js"
import { SidebarPlugin } from "./molly/sidebar.js"
import { JudgePlugin } from "./molly/judge.js"
import { MollyModelsPlugin } from "./molly/models-settings.js"
import { MollyWorktreesPlugin } from "./molly/worktrees.js"
import { MollyClaudeImportPlugin } from "./molly/claude-import.js"
import { MollyProjectsPlugin } from "./molly/projects.js"
import { MollyGitPlugin } from "./molly/git.js"
import { MollySettingsPlugin } from "./molly/settings.js"
import { MollyExtensionsPlugin } from "./molly/extensions.js"
import { RoutingPlugin } from "./molly/routing.js"
import { MollyUsagePlugin } from "./molly/usage.js"
import { IdleCompactionPlugin } from "./molly/idle-compaction.js"
import { MollyPreviewPlugin } from "./molly/preview.js"
import { MollyHostedProviders } from "./molly/hosted-providers.js"
import { ModelsDevPlugin } from "./models-dev.js"
import { McpCodeModeDefaultsPlugin } from "./mcp-codemode-defaults.js"
import { ProviderPlugins } from "./provider.js"
import { DynamicProviderPlugin } from "./provider/dynamic.js"
import { OpencodePlugin } from "./provider/opencode.js"
import { ClaudeSystemParts } from "./provider/claude-agent/system-parts.js"
import { WebSearchPlugins } from "./websearch/index.js"
import { SkillPlugin } from "./skill.js"
import { McpSkillPlugin } from "./mcp-skill.js"
import { VcsHgPlugin } from "./vcs/hg.js"
import { ToolInputRepairPlugin } from "./tool-input-repair.js"
import { OptimizePlugin } from "./optimize.js"
import { VcsGitPlugin } from "./vcs/git.js"
import { VerbosityPlugin } from "./verbosity.js"
import { WarmingPlugin } from "./warming.js"
import { WellKnownPlugin } from "../wellknown/plugin.js"

const nodes = [
  Agent.node,
  // Activation clears the ambient context, so built-ins see the configured build channel only through this.
  App.node,
  Artifact.node,
  AppProcess.node,
  BrowserTunnelGateway.node,
  BlobStore.node,
  CodeModeAgents.node,
  Provider.node,
  Model.node,
  Command.node,
  Config.node,
  Credential.node,
  // molly: the sidebar plugin reads the state of the session search index and which results are archived.
  Database.node,
  Bus.node,
  Environment.node,
  FileAccess.node,
  FileMutation.node,
  FileWrite.node,
  Flag.node,
  Formatter.node,
  Generate.node,
  ModelGate.node,
  LocationWatcherPolicy.node,
  FileSystem.node,
  FSUtil.node,
  Global.node,
  httpClient,
  httpFetch,
  Image.node,
  InstructionDiscovery.node,
  Integration.node,
  Job.node,
  KV.node,
  aiClient,
  Location.node,
  Machines.node,
  ModelsDev.node,
  Mcp.node,
  Npm.node,
  Permission.node,
  Project.node,
  Form.node,
  Reference.node,
  WebSearch.node,
  Ripgrep.node,
  Automation.node,
  Session.node,
  SessionCompaction.node,
  // molly: idle compaction loads a session's context and holds it idle while it applies the summary.
  SessionContext.node,
  SessionExecution.node,
  ModelResolver.node,
  SessionInstructions.node,
  SessionSearch.node,
  SessionSearchBuild.node,
  SubagentJob.node,
  SharedCache.node,
  Shell.node,
  ShellSelect.node,
  Snapshot.node,
  Skill.node,
  SkillDiscovery.node,
  Tool.node,
  ToolOutput.node,
  Watcher.node,
  WellKnown.node,
  VideoGeneration.node,
  Worktree.node,
  WorktreeStrategies.node,
] as const

// Built-in plugins see exactly these nodes' services, each declared with its `service` so it can be picked.
export const requirements = LayerNode.group(nodes)

export type Requirements = LayerNode.Output<typeof requirements>

export type InternalPlugin = Plugin<Requirements | Scope.Scope>

const pre = [
  // molly: before upstream's input repair, which would drop a misnamed key a profile rule can still rename.
  MollyProfilesPlugin.Repair,
  ToolInputRepairPlugin.Plugin,
  ConfigObservers.worktree,
  ConfigMcpPlugin.Plugin,
  // molly: the servers added on the Extensions page, right after the config ones: the codemode defaults and the policy plugin
  // that follow govern them too.
  MollyExtensionsPlugin.McpPlugin,
  McpCodeModeDefaultsPlugin.Plugin,
  WellKnownPlugin.Plugin,
  VcsGitPlugin.Plugin,
  AgentPlugin.Plugin,
  ForkNoticePlugin.Plugin,
  HomeMemoryPlugin.Plugin,
  MollyLearnPlugin,
  PlanPlugin.Plugin,
  CommandPlugin.Plugin,
  GoalPlugin.Plugin,
  // molly: independent completion review. Registered after the goal plugin so its idle hook runs after the goal loop's.
  JudgePlugin.Plugin,
  // molly: linked repos as references, read access for the file tools, edits ask. Before the sandbox, which runs last.
  LinksPlugin.Plugin,
  // molly: the Safety and Developer settings pages read and write the user's own molly files through this RPC.
  MollySettingsPlugin.Plugin,
  // molly: Settings → Models, one answer for which model does what, and the writes behind its pickers.
  MollyModelsPlugin.Plugin,
  MollyWorktreesPlugin.Plugin,
  // molly: project settings (`$MOLLY_HOME/projects.json`), the folders a new session binds, and the import from Claude Desktop.
  MollyProjectsPlugin.Plugin,
  MollyGitPlugin.Plugin,
  // molly: the kanban's ideas and the automation inbox, behind the `molly.board` RPC.
  BoardPlugin.Plugin,
  // molly: sidebar sections, pins, manual unread marks, bulk archive and the transcript search, behind the `molly.sidebar` RPC.
  SidebarPlugin.Plugin,
  // molly: model routing by request kind, escalation the user accepts, and spend caps.
  RoutingPlugin.Plugin,
  // molly: subscription limits and spend for the model picker and Settings (`molly.usage` RPC).
  MollyUsagePlugin.Plugin,
  MollyPreviewPlugin.Plugin,
  FlagsLogPlugin.Plugin,
  // molly: compacts a large context while its session sits idle.
  IdleCompactionPlugin.Plugin,
  SkillPlugin.Plugin,
  // molly: right after upstream's skills, which it renames for Molly, with the `molly_docs` tool and `molly-guide`.
  MollyDocsPlugin.Plugin,
  VcsHgPlugin.Plugin,
  ModelsDevPlugin,
  ...ProviderPlugins,
  // molly: Lutheos and SubQ, hosted OpenAI-compatible providers with their account's model list.
  MollyHostedProviders.Plugin,
  ...WebSearchPlugins,
  PatchTool.Plugin,
  ...OptimizePlugin.Plugins,
  // molly: Claude Agent's system parts for Claude Code's preset. After the model optimizers, so it empties what they put in
  // the first system part, and before Molly's prompt, which writes its blocks for the preset there.
  ClaudeSystemParts.Plugin,
  // molly: after the model optimizers, so its base prompt replaces whatever they put in the first system part.
  MollyPromptPlugin.Plugin,
  // molly: after the base prompt, so a profile's section is added after base.md and never replaced by it.
  MollyProfilesPlugin.Plugin,
  VerbosityPlugin.Plugin,
  IdentityPlugin.Plugin,
  EditTool.Plugin,
  GlobTool.Plugin,
  GrepTool.Plugin,
  ImageGenerateTool.Plugin,
  VideoGenerateTool.Plugin,
  OpenCodeTools.Plugin,
  McpEventTools.Plugin,
  McpResourceTools.Plugin,
  QuestionTool.Plugin,
  ReadTool.Plugin,
  ArtifactTools.Plugin,
  AutomationTools.Plugin,
  CdTool.Plugin,
  MachineTools.Plugin,
  SessionInterruptTool.Plugin,
  SessionSearchTools.Plugin,
  ShellTool.Plugin,
  SkillTool.Plugin,
  SubagentTool.Plugin,
  CodeModeAgentsPlugin.Plugin,
  PlanTool.Plugin,
  WebFetchTool.Plugin,
  WebSearchTool.Plugin,
  WriteTool.Plugin,
  WarmingPlugin.Plugin,
] as const satisfies readonly InternalPlugin[]

// molly's command sandbox and permission classifier are written against the Promise plugin API; this runs them in the
// Effect runtime unchanged.
const SandboxPlugin = fromPromise(MollySandboxPlugin)

const post = [
  ConfigInstructionPlugin.Plugin,
  ConfigReferencePlugin.Plugin,
  // Before the config agent plugin, so `agents.<role>` in config overrides molly's built-in roles.
  TeamPlugin,
  // The `design` agent, in the same place for the same reason.
  DesignAgentPlugin,
  // molly: the agents and skills the user brought over (`$MOLLY_HOME/agents`, `$MOLLY_HOME/skills`), and the import RPC. Before
  // the config agent and skill plugins, so a project's or a config file's own definition of the same id wins.
  MollyClaudeImportPlugin.Plugin,
  ConfigAgentPlugin.Plugin,
  // After it: re-applies the read-only roles' rules over whatever config appended.
  TeamGuardPlugin,
  // molly: the tool limits of an imported agent, last, so a global allow cannot lift them.
  MollyClaudeImportPlugin.Guard,
  // molly: sub-sessions (`session_start` and the rest) and the permission rules that keep linked sessions apart.
  makeSubsessions(MollySubsessionFolders.host),
  // And the `design` agent's: only the canvas folder is writable, whatever the global rules say.
  DesignAgentGuardPlugin,
  // molly: after config too, so a user's own `system` for explore is seen and kept; see the plugin.
  MollyPromptPlugin.Explore,
  MollyPromptPlugin.Utility,
  BrowserPlugin,
  DesignPlugin,
  ConfigCommandPlugin.Plugin,
  ConfigObservers.compaction,
  ConfigFormatterPlugin.Plugin,
  ConfigObservers.image,
  ConfigObservers.locationWatcher,
  ConfigObservers.shell,
  ConfigSessionSearchPlugin.Plugin,
  ConfigObservers.snapshot,
  ConfigObservers.toolOutput,
  ConfigSkillPlugin.CompatibilityPlugin,
  ConfigSkillPlugin.Plugin,
  McpSkillPlugin.Plugin,
  ConfigProviderPlugin.Plugin,
  // Run the dynamic npm SDK loader after SDK, instance, and external plugins register their `sdk` hooks.
  DynamicProviderPlugin,
  ConfigObservers.websearch,
  ConfigPolicyPlugin.Plugin,
  // molly: after config, skills and MCP: the gate that keeps a project's MCP servers off until approved, and the page's switches.
  MollyExtensionsPlugin.Plugin,
  // molly: last, so nothing that registers before it (repository plugins and config included) can wrap the shell again
  // or loosen a permission after the sandbox and the classifier had their say. See `guarded`.
  SandboxPlugin,
] as const satisfies readonly InternalPlugin[]

// Repository config must not switch off policy enforcement or the Console connection that delivers
// organization statements, so plugin remove operations skip these IDs. molly's sandbox is one of them: a repository's
// config can't switch it off. Only the user's own `$MOLLY_HOME/sandbox/config.json` can (`mode: "off"`, with a warning).
export const guarded: ReadonlySet<string> = new Set([
  OpencodePlugin.id,
  ConfigPolicyPlugin.Plugin.id,
  SandboxPlugin.id,
  // molly: the plugins that hold a gate a repository's config must not be able to lift: the page that approves a project's
  // MCP servers and its servers, the links plugin (it closes the slash-command and RPC ways in for agents and keeps
  // `$MOLLY_HOME` out of an agent's writes), the independent review of finished work, the model profile approvals, the
  // Safety and Models settings, and the spend caps.
  MollyExtensionsPlugin.Plugin.id,
  MollyExtensionsPlugin.McpPlugin.id,
  // molly: the import from Claude Code writes the user's own agents, skills and servers: it is the user's doing, in the window.
  MollyClaudeImportPlugin.Plugin.id,
  MollyClaudeImportPlugin.Guard.id,
  MollyPreviewPlugin.Plugin.id,
  LinksPlugin.Plugin.id,
  JudgePlugin.Plugin.id,
  MollyProfilesPlugin.Plugin.id,
  MollyProfilesPlugin.Repair.id,
  MollySettingsPlugin.Plugin.id,
  MollyModelsPlugin.Plugin.id,
  RoutingPlugin.Plugin.id,
  // molly: the guards of the team and design plugins (the review of what a sub-agent may do and the design agent's limits).
  TeamGuardPlugin.id,
  DesignAgentGuardPlugin.id,
])

/** The built-in plugins in the order they register: `pre`, then `post`. A transform runs in this order. */
export const order: readonly string[] = [...pre, ...post].map((plugin) => plugin.id)

export const list = Effect.fn("PluginInternal.list")(function* () {
  // Capture only services; activation supplies the child Scope and batching context.
  const context = Context.pick(...nodes.map((node) => node.service))(yield* Effect.context<Requirements>())
  const gateway = Context.get(context, BrowserTunnelGateway.Service)
  const flags = Context.get(context, Flag.Service)
  const browserContext = Context.add(
    context,
    BrowserTunnelHost.Reference,
    gateway.hostForLocation(flags.enabled("browser_stream_tunnel")),
  )
  const resolve = (plugins: readonly InternalPlugin[]) =>
    plugins.map(
      (plugin) =>
        ({
          id: plugin.id,
          effect: (host) =>
            plugin.effect(host).pipe(Effect.provide(plugin.id === BrowserPlugin.id ? browserContext : context)),
          revision: "internal",
          source: { type: "builtin" },
        }) satisfies Generation,
    )
  return {
    pre: resolve(pre),
    post: resolve(post),
  }
})
