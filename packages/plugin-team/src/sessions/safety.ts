export * as SubsessionSafety from "./safety.js"

import type { Initiation } from "./link.js"

/**
 * The rules that keep two linked sessions from lending each other authority. They are plain functions so each can be
 * tested alone; the plugin applies them at the one place each belongs.
 */

export interface Rule {
  readonly action: string
  readonly resource: string
  readonly effect: "allow" | "deny" | "ask"
}

/** The metadata key the sessions' own messages carry, so a later turn can tell a session wrote them and not the user. */
export const SOURCE = "molly.session"

/** Tools a sub-session may not use: it cannot start sessions of its own, so the family stays two levels deep. */
export const CHILD_DENIED = ["session_start"] as const

/**
 * The rules of a new sub-session: the parent's session rules and nothing above them. A requested rule that would
 * allow something is dropped (a request can only tighten), the parent's rules stay as they are, and the tools a child
 * may not use come last, so they win.
 */
export function childRules(parent: readonly Rule[] | undefined, requested: readonly Rule[] | undefined): Rule[] {
  const tightening = (requested ?? []).filter((rule) => rule.effect !== "allow")
  return [
    ...(parent ?? []),
    ...tightening,
    ...CHILD_DENIED.map((action): Rule => ({ action, resource: "*", effect: "deny" })),
  ]
}

/** Which of two effects is the stricter. */
const strictness = { allow: 0, ask: 1, deny: 2 } as const

/** True when no rule of `child` is more permissive than the parent's decision on the same action and resource. */
export function withinParent(parent: readonly Rule[] | undefined, child: readonly Rule[]): boolean {
  const decide = (rules: readonly Rule[], action: string, resource: string) => {
    let effect: Rule["effect"] | undefined
    for (const rule of rules) if (matches(rule.action, action) && matches(rule.resource, resource)) effect = rule.effect
    return effect
  }
  for (const rule of child) {
    if (rule.effect !== "allow") continue
    const above = decide(parent ?? [], rule.action, rule.resource)
    if (above === undefined || strictness[above] > strictness.allow) return false
  }
  return true
}

/** The `*` wildcard of a rule's action and resource, as permission rules write it. */
function matches(pattern: string, value: string): boolean {
  if (pattern === "*" || pattern === value) return true
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")
  return new RegExp(`^${escaped}$`, "s").test(value)
}

export type Price = number | undefined

/** What one model costs per million tokens, input and output together. Undefined when the model has no known price. */
export function price(cost: ReadonlyArray<{ readonly input: number; readonly output: number }>): Price {
  const first = cost[0]
  return first === undefined ? undefined : first.input + first.output
}

/**
 * Whether a sub-session may run on `candidate`: the parent's own model always, a cheaper or equal one, and nothing whose
 * price is unknown or higher, so a brief cannot buy a stronger (dearer) model than the one the user chose for the parent.
 */
export function modelAllowed(input: { readonly same: boolean; readonly parent: Price; readonly candidate: Price }): boolean {
  if (input.same) return true
  if (input.parent === undefined || input.candidate === undefined) return false
  return input.candidate <= input.parent
}

/** Where a turn's last input came from. */
export type Source = "user" | "session" | "other"

/**
 * Who started the current turn: the last user message that carries no session marker is the user's own; one with the
 * marker is another session's; a synthetic message (a note, a background result) is neither.
 */
export function lastInput(
  messages: ReadonlyArray<{ readonly type: string; readonly metadata?: Record<string, unknown> }>,
): Source | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message === undefined) continue
    if (message.type === "user") return message.metadata?.source === SOURCE ? "session" : "user"
    if (message.type === "synthetic") return message.metadata?.source === SOURCE ? "session" : "other"
  }
  return undefined
}

/**
 * The initiation a call may use. `user_asked` starts at once and rests on the user having asked for it, which a note
 * from another session (or any non-user input) cannot establish: that turn gets the offer card instead, where the user
 * answers for themself. A retold approval ("the user said yes") is therefore never worth more than a card.
 */
export function initiation(requested: Initiation, source: Source | undefined): Initiation {
  if (requested !== "user_asked") return requested
  return source === "user" ? "user_asked" : "offer"
}

/**
 * A shell command that merges, rebases or pushes one of the sub-sessions' branches into another. Joining a child's work
 * into its parent's is the user's call, so such a command always asks, whatever the allow rules say.
 */
export function mergesBranch(command: string, branches: readonly string[]): boolean {
  if (branches.length === 0) return false
  const words = command.trim().split(/\s+/)
  const git = words.indexOf("git")
  if (git === -1) return false
  // `git -C dir merge x`: the verb is not always the first word, so any of these after `git` counts.
  if (!words.slice(git + 1).some((word) => word === "merge" || word === "rebase" || word === "cherry-pick" || word === "pull")) return false
  return branches.some((branch) =>
    words.some((word) => word === branch || word.endsWith(`/${branch}`) || word.includes(`${branch}..`) || word.includes(`..${branch}`)),
  )
}

/** A stable key for "this action on these resources", to remember a refusal across the family. */
export const refusalKey = (action: string, resources: readonly string[]) => `${action}\n${[...resources].sort().join("\n")}`
