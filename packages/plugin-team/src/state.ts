export * as TeamState from "./state.js"

import { ReportContract } from "./contract.js"
import type { Team } from "./rpc.js"
import type { Role } from "./roles.js"

/** The part of a session the Team data reads. A `Session.Info` satisfies it. */
export interface SessionLike {
  readonly id: string
  readonly parentID?: string | undefined
  readonly agent?: string | undefined
  readonly title?: string | undefined
  readonly model?: { readonly providerID: string; readonly id: string } | undefined
  readonly cost: number
  readonly tokens: {
    readonly input: number
    readonly output: number
    readonly reasoning: number
    readonly cache: { readonly read: number; readonly write: number }
  }
  readonly outcome?: "succeeded" | "failed" | "interrupted" | undefined
  readonly time: {
    readonly updated: number
    /** Start of the latest execution; while it runs, `idle` still holds the previous execution's end. */
    readonly busy?: number | undefined
    readonly idle?: number | undefined
  }
}

/** What the configured agents say about each role's model. */
export interface AgentModel {
  readonly id: string
  readonly model?: { readonly providerID: string; readonly id: string } | undefined
}

export interface Input {
  readonly session: SessionLike
  /** Direct children of the session, in any order. */
  readonly children: readonly SessionLike[]
  readonly roles: readonly Role[]
  readonly agents: readonly AgentModel[]
  /** `providerID/modelID` of the default slot model that is available for a role, when no config sets one. */
  readonly defaults: ReadonlyMap<string, string>
  /** The last report text of each child, by session id, to read the verdict from. */
  readonly reports: ReadonlyMap<string, string>
  /** The agent each child was spawned as, by session id. A child later switched to another agent keeps its first role. */
  readonly spawned?: ReadonlyMap<string, string>
  /**
   * The profile name for a model (`providerID/modelID`), or null. When set, every role carries `profile`; when absent
   * the field is left out, so the panel shows nothing.
   */
  readonly profileFor?: (model: string) => string | null
  /** True when a model (`providerID/modelID`) works on a plan with no per-token price, so its spend shows no money. */
  readonly planFor?: (model: string) => boolean
}

export const emptyTokens: Team.Tokens = { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0, total: 0 }

export function tokensOf(tokens: SessionLike["tokens"]): Team.Tokens {
  return {
    input: tokens.input,
    output: tokens.output,
    reasoning: tokens.reasoning,
    cacheRead: tokens.cache.read,
    cacheWrite: tokens.cache.write,
    total: tokens.input + tokens.output + tokens.reasoning + tokens.cache.read + tokens.cache.write,
  }
}

export function addTokens(a: Team.Tokens, b: Team.Tokens): Team.Tokens {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    reasoning: a.reasoning + b.reasoning,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite: a.cacheWrite + b.cacheWrite,
    total: a.total + b.total,
  }
}

const ref = (model: { readonly providerID: string; readonly id: string }) => `${model.providerID}/${model.id}`

/** True while the session's latest execution has started and not yet ended. */
export const isRunning = (session: SessionLike) =>
  session.time.busy !== undefined && (session.time.idle === undefined || session.time.busy > session.time.idle)

/** A run's state: running while its latest execution is, else by how it ended; idle before it ever ran. */
export function runState(session: SessionLike): Team.RoleState {
  if (isRunning(session)) return "running"
  if (session.outcome === "succeeded") return "done"
  if (session.outcome === "failed" || session.outcome === "interrupted") return "failed"
  return "idle"
}

/**
 * A role's state over all its runs: running when any run is; else failed when the newest run failed (a later success
 * clears an earlier failure); else done when any run finished; idle when it was never called.
 */
export function roleState(runs: readonly Team.Run[]): Team.RoleState {
  if (runs.some((run) => run.state === "running")) return "running"
  const finished = runs.filter((run) => run.state === "done" || run.state === "failed")
  const newest = finished.toSorted((a, b) => b.updated - a.updated)[0]
  if (newest === undefined) return "idle"
  return newest.state
}

function run(session: SessionLike, state: Input): Team.Run {
  const report = state.reports.get(session.id)
  const parsed = report === undefined ? undefined : ReportContract.parse(report)
  const tokens = tokensOf(session.tokens)
  const model = session.model ? ref(session.model) : null
  return {
    sessionID: session.id,
    title: session.title ?? "",
    state: runState(session),
    model,
    verdict: parsed?.verdict ?? null,
    note: parsed?.note ?? "",
    cost: session.cost,
    plan: model !== null && (state.planFor?.(model) ?? false),
    tokens,
    updated: session.time.updated,
  }
}

/** Builds what the Team panel shows: every role with its state, model, spend and runs, the advisor's calls, and the total. */
export function build(input: Input): Team.State {
  const byAgent = new Map<string, Team.Run[]>()
  for (const child of input.children) {
    const agent = input.spawned?.get(child.id) ?? child.agent
    if (agent === undefined) continue
    const runs = byAgent.get(agent) ?? []
    runs.push(run(child, input))
    byAgent.set(agent, runs)
  }

  const roles = input.roles.map((role): Team.Role => {
    const isBrain = role.mode === "primary"
    const runs = (isBrain ? [] : (byAgent.get(role.id) ?? [])).toSorted((a, b) => a.updated - b.updated)
    const configured = input.agents.find((agent) => agent.id === role.id)?.model
    const fallback = input.defaults.get(role.id)
    const model = isBrain
      ? input.session.model
        ? ref(input.session.model)
        : null
      : configured
        ? ref(configured)
        : (fallback ?? null)
    // The advisor never inherits: with no model of its own it is unavailable.
    const noModel = !isBrain && !configured && !fallback
    const modelSource: Team.Role["modelSource"] =
      noModel && role.slot === "advisor" ? "none" : isBrain || noModel ? "inherited" : configured ? "config" : "default"
    const own = isBrain ? input.session : undefined
    const cost = isBrain ? input.session.cost : runs.reduce((sum, item) => sum + item.cost, 0)
    // A role with no model of its own runs on the session's, so before its first run it pays the way the brain does.
    const would = model ?? (modelSource === "inherited" && input.session.model ? ref(input.session.model) : null)
    const plan = runs.length > 0 ? runs.some((item) => item.plan === true) : would !== null && (input.planFor?.(would) ?? false)
    const tokens = own ? tokensOf(own.tokens) : runs.reduce((sum, item) => addTokens(sum, item.tokens), emptyTokens)
    const state: Team.RoleState = isBrain
      ? isRunning(input.session)
        ? "running"
        : input.session.outcome === "failed"
          ? "failed"
          : "idle"
      : roleState(runs)
    return {
      id: role.id,
      name: role.name,
      description: role.description,
      kind: isBrain ? "brain" : role.id === "advisor" ? "advisor" : "role",
      readOnly: role.readOnly,
      model,
      ...(input.profileFor ? { profile: model === null ? null : input.profileFor(model) } : {}),
      modelSource,
      available: modelSource !== "none",
      state,
      runs: runs.length,
      cost,
      plan,
      tokens,
      children: runs,
    }
  })

  const advisor = roles.find((role) => role.kind === "advisor")
  const brain = roles.find((role) => role.kind === "brain")
  const roleSpend = roles.filter((role) => role.kind !== "brain")
  const brainTokens = tokensOf(input.session.tokens)
  return {
    sessionID: input.session.id,
    agent: input.session.agent ?? null,
    roles,
    advisor: {
      calls: advisor?.runs ?? 0,
      state: advisor?.state ?? "idle",
      cost: advisor?.cost ?? 0,
      tokens: advisor?.tokens ?? emptyTokens,
      runs: advisor?.children ?? [],
    },
    total: {
      cost: input.session.cost + roleSpend.reduce((sum, role) => sum + role.cost, 0),
      tokens: roleSpend.reduce((sum, role) => addTokens(sum, role.tokens), brainTokens),
      // Only spent parts count: a role that was never called has no spend on its plan.
      plan: (brain?.plan ?? false) || roleSpend.some((role) => role.children.some((item) => item.plan === true)),
    },
  }
}

/** The text of the last assistant message of a session, from its context messages. */
export function lastReport(
  messages: ReadonlyArray<{ readonly type: string; readonly content?: ReadonlyArray<{ readonly type: string; readonly text?: string }> }>,
): string | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.type !== "assistant") continue
    const text = (message.content ?? [])
      .flatMap((item) => (item.type === "text" && item.text !== undefined ? [item.text] : []))
      .join("\n\n")
    if (text.trim() !== "") return text
  }
  return undefined
}
