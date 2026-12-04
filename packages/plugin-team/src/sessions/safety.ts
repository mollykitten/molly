export * as SubsessionSafety from "./safety.js"

import path from "node:path"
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

interface Part {
  readonly type: string
  readonly name?: string
  readonly state?: { readonly input?: unknown }
}

interface Turn {
  readonly id?: string
  readonly type: string
  readonly metadata?: Record<string, unknown>
  readonly content?: ReadonlyArray<Part>
}

/**
 * Who started the current turn: the last user message that carries no session marker is the user's own; one with the
 * marker is another session's; a synthetic message (a note, a background result) is neither.
 */
export function lastInput(messages: ReadonlyArray<Turn>): Source | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message === undefined) continue
    if (message.type === "user") return message.metadata?.source === SOURCE ? "session" : "user"
    if (message.type === "synthetic") return message.metadata?.source === SOURCE ? "session" : "other"
  }
  return undefined
}

/** The id of the last message the user wrote themself: what a counter of automatic wakes starts over on. */
export function lastUserMessageID(messages: ReadonlyArray<Turn>): string | undefined {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.type === "user" && message.metadata?.source !== SOURCE) return message.id
  }
  return undefined
}

/**
 * Tools whose results come from this machine's project and nothing outside it. Every other tool (the web, a browser, an
 * MCP server, another session's transcript, an artifact, a subagent that retells what it read) can carry text somebody else wrote, so a turn that called one
 * is not one where "the user asked" can be taken from the model's word.
 */
const LOCAL = new Set([
  "read",
  "glob",
  "grep",
  "edit",
  "write",
  "patch",
  "todowrite",
  "question",
  "skill",
  "cd",
  "models",
  "session_start",
  "session_message",
  "session_list",
])

/** The input keys a file tool names its target by. */
const PATHS = ["path", "filePath", "file_path", "directory"] as const

const SHELLS = new Set(["shell", "bash"])

/** A shell command that talks to the network: a fetch, a package install, a remote git call, any URL. */
const NETWORK = new RegExp(
  [
    String.raw`(?:^|[\s;&|(\x60])(?:curl|wget|nc|ncat|netcat|ssh|scp|sftp|rsync|ftp|telnet|dig|nslookup|ping|gh|glab|aws|gcloud|az|kubectl|brew|apt|apt-get|pipx|npx|deno)(?=\s|$)`,
    String.raw`\bgit\s+(?:-\S+\s+)*(?:fetch|clone|pull|ls-remote|submodule|remote\s+update)\b`,
    String.raw`\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|ci|add|x|dlx|create|exec|view|info|search|publish|upgrade|update)\b`,
    String.raw`\b(?:pip3?|cargo|go|gem|composer)\s+(?:install|fetch|add|get|download|mod\s+download)\b`,
    String.raw`\b(?:docker|podman)\s+(?:pull|run|build|login)\b`,
    String.raw`https?:\/\/`,
  ].join("|"),
  "i",
)

/** Whether `target` lies inside `directory`. A relative path is read from `directory`. */
const inside = (directory: string, target: string) => {
  const relative = path.relative(directory, path.resolve(directory, target))
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

/** The reason a tool call brought in outside text, or undefined when it did not. */
function external(part: Part, directory: string): string | undefined {
  const name = part.name ?? "unknown"
  const input = typeof part.state?.input === "object" && part.state.input !== null ? (part.state.input as Record<string, unknown>) : {}
  if (SHELLS.has(name)) {
    const command = typeof input.command === "string" ? input.command : ""
    return NETWORK.test(command) ? `${name} (network)` : undefined
  }
  if (!LOCAL.has(name)) return name
  for (const key of PATHS) {
    const value = input[key]
    if (typeof value === "string" && !inside(directory, value)) return `${name} (outside the project)`
  }
  return undefined
}

export interface Trust {
  readonly source: Source | undefined
  /** What brought outside text into the turn after the user's message, when something did. */
  readonly external?: string
}

/**
 * How far a turn can be taken to rest on the user's own words. The source is who wrote the last input; `external` is the
 * first thing since then that brought in text somebody else wrote. It reads the transcript by tool kind, so the model's
 * own account of what happened never enters into it. A compaction since then counts as outside text: what it dropped
 * cannot be checked.
 */
export function turnTrust(messages: ReadonlyArray<Turn>, directory: string): Trust {
  let at = -1
  for (let index = messages.length - 1; index >= 0; index--) {
    const type = messages[index]?.type
    if (type === "user" || type === "synthetic") {
      at = index
      break
    }
  }
  const source = lastInput(messages)
  if (source !== "user") return { source }
  for (const message of messages.slice(at + 1)) {
    if (message.type === "compaction") return { source, external: "compaction" }
    if (message.type !== "assistant") continue
    for (const part of message.content ?? []) {
      if (part.type !== "tool") continue
      const hit = external(part, directory)
      if (hit) return { source, external: hit }
    }
  }
  return { source }
}

/**
 * The initiation a call may use. `user_asked` starts at once and rests on the user having asked for it, which neither a
 * note from another session nor a turn that read outside text can establish: that turn gets the offer card instead,
 * where the user answers for themself. A retold approval ("the user said yes") is therefore never worth more than a card.
 */
export function initiation(requested: Initiation, trust: Trust): Initiation {
  if (requested !== "user_asked") return requested
  return trust.source === "user" && trust.external === undefined ? "user_asked" : "offer"
}

/** Strips the quotes a shell would take off a word, so `git merge "x"` reads as `git merge x`. */
const unquote = (word: string) => word.replace(/^[\x27"\x60]+|[\x27"\x60]+$/g, "")

const names = (branch: string, word: string) =>
  word === branch ||
  word.startsWith(`${branch}:`) ||
  word.endsWith(`/${branch}`) ||
  word.includes(`${branch}..`) ||
  word.includes(`..${branch}`) ||
  word.endsWith(`:${branch}`) ||
  word.endsWith(`=${branch}`)

/**
 * A shell command that joins one of the sub-sessions' branches into another line of work: a merge, a rebase, a cherry-pick,
 * a pull, a hard reset or a path checkout from the branch, a push of it, or `gh pr merge`. Joining a child's work into its
 * parent's is the user's call, so such a command always asks, whatever the allow rules say. It is a heuristic over the text
 * of the command, not a guarantee: a script that builds the command at run time is not seen.
 */
export function mergesBranch(command: string, branches: readonly string[], own: readonly string[] = []): boolean {
  if (branches.length === 0) return false
  return command.split(/&&|\|\||[;|\n]|\$\(|\x60/).some((segment) => {
    const words = segment.trim().split(/\s+/).map(unquote).filter(Boolean)
    const gh = words.indexOf("gh")
    if (gh !== -1 && words[gh + 1] === "pr" && words[gh + 2] === "merge") return true
    const git = words.indexOf("git")
    if (git === -1) return false
    const rest = words.slice(git + 1)
    const joins = rest.some((word) => word === "merge" || word === "rebase" || word === "cherry-pick" || word === "pull")
    const resets = rest.includes("reset") && rest.includes("--hard")
    const checks = (rest.includes("checkout") || rest.includes("restore")) && (rest.includes("--") || rest.some((word) => word.startsWith("--source") || word === "-s"))
    const pushes = rest.includes("push")
    if (!joins && !resets && !checks && !pushes) return false
    // A sub-session pushing its own branch is its normal road to a pull request; sending it to another name is not.
    const onlyPush = pushes && !joins && !resets && !checks
    return branches.some((branch) =>
      rest.some((word) => {
        if (onlyPush && own.includes(branch)) return word.startsWith(`${branch}:`) && word.slice(branch.length + 1) !== branch
        return names(branch, word)
      }),
    )
  })
}

/** A stable key for "this action on these resources", to remember a refusal across the family. */
export const refusalKey = (action: string, resources: readonly string[]) => `${action}\n${[...resources].sort().join("\n")}`
