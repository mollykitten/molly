export * as SubsessionSafety from "./safety.js"

import { realpathSync } from "node:fs"
import os from "node:os"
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

/** A model's price per million tokens, and whether it is only the list price of a model its provider runs on a plan. */
export type Price = { readonly value: number; readonly listed: boolean } | undefined

type Cost = ReadonlyArray<{ readonly input: number; readonly output: number }>

/**
 * What one model costs per million tokens, input and output together: its own price, else the catalog price of the
 * model its provider runs (a subscription has no price per token of its own). Undefined when neither is known.
 */
export function price(model: { readonly cost: Cost; readonly experimental?: { readonly listCost?: Cost } }): Price {
  const own = model.cost[0]
  if (own) return { value: own.input + own.output, listed: false }
  const list = model.experimental?.listCost?.[0]
  return list === undefined ? undefined : { value: list.input + list.output, listed: true }
}

/**
 * Whether a sub-session may run on `candidate`: the parent's own model always, a cheaper or equal one, and nothing whose
 * price is unknown or higher, so a brief cannot buy a stronger (dearer) model than the one the user chose for the parent.
 * A parent priced by its list price runs on a plan that does not charge per token, so its child stays on such a plan
 * too: a model that does charge per token would spend money the parent never did, however cheap it is.
 */
export function modelAllowed(input: { readonly same: boolean; readonly parent: Price; readonly candidate: Price }): boolean {
  if (input.same) return true
  if (input.parent === undefined || input.candidate === undefined) return false
  if (input.parent.listed && !input.candidate.listed) return false
  return input.candidate.value <= input.parent.value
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
  readonly status?: string
  readonly text?: string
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
 * Tools whose results are this session's own work in its own folder and nothing outside it. Every other tool (the web,
 * a browser, an MCP server, another session's transcript or list, an artifact, a subagent that retells what it read, a
 * program run through Code Mode, and above all the shell, whose output is whatever a program prints) can carry text
 * somebody else wrote. There is no list of "safe" shell commands: one that is not the shell is the only kind that is
 * known beforehand.
 */
const LOCAL = new Set([
  "read",
  "grep",
  "glob",
  "list",
  "edit",
  "write",
  "patch",
  "update_plan",
  "question",
  "skill",
  "cd",
  "models",
  "session_start",
  "session_message",
])

/** The input keys a file tool names its target by. */
const PATHS = ["path", "filePath", "file_path", "directory", "workdir", "cwd"] as const

/** A leading environment ("local:/etc/hosts", "gpu:/…"): the path is on another machine, not under this folder. */
const ENVIRONMENT = /^[A-Za-z_][\w-]*:/

/** A path as core reads it: a leading `~` is the home folder, anything else is read from `directory`. */
function expand(directory: string, input: string, home: string): string {
  const windows = process.platform === "win32"
  const target =
    input === "~" ? home : input.startsWith("~/") || (windows && input.startsWith("~\\")) ? path.join(home, input.slice(2)) : input
  return path.resolve(directory, target)
}

/** `target` with every symlink along it resolved: the part that does not exist yet is kept as it is. */
function real(target: string): string {
  const rest: string[] = []
  let current = target
  for (;;) {
    try {
      return path.join(realpathSync(current), ...rest.toReversed())
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return target
      rest.push(path.basename(current))
      current = parent
    }
  }
}

/**
 * Whether `target` lies inside `directory` once `~` is expanded the way core does it and symlinks are followed, so a link
 * in the project that points outside it is outside. A path with an environment prefix, or with `~user`, is outside.
 */
export function inside(directory: string, target: string, home = os.homedir()): boolean {
  if (ENVIRONMENT.test(target) || (target.startsWith("~") && target !== "~" && !target.startsWith("~/"))) return false
  const root = real(path.resolve(directory))
  const relative = path.relative(root, real(expand(directory, target, home)))
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

/** A glob's fixed front: what it names before the first wildcard, which is the folder it searches. */
const globBase = (pattern: string) => {
  const wild = pattern.search(/[*?[\]{}!]/)
  const fixed = wild === -1 ? pattern : pattern.slice(0, wild)
  return fixed.endsWith("/") ? fixed : fixed.slice(0, fixed.lastIndexOf("/") + 1)
}

/** The reason a tool call brought in outside text, or undefined when it did not. */
function external(part: Part, directory: string): string | undefined {
  const name = part.name ?? "unknown"
  let input: unknown = part.state?.input
  // A call still streaming has its input as the text so far: read it, and when it cannot be read, count it.
  if (typeof input === "string") {
    try {
      input = JSON.parse(input)
    } catch {
      return `${name} (unreadable)`
    }
  }
  if (!LOCAL.has(name)) return name
  const fields = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {}
  for (const key of PATHS) {
    const value = fields[key]
    if (typeof value === "string" && !inside(directory, value)) return `${name} (outside the project)`
  }
  if (name === "glob" && typeof fields.pattern === "string") {
    const pattern = fields.pattern
    if (pattern.startsWith("/") || pattern.startsWith("~") || ENVIRONMENT.test(pattern)) return `${name} (outside the project)`
    const base = typeof fields.path === "string" ? fields.path : "."
    if (!inside(directory, path.join(base, globBase(pattern)))) return `${name} (outside the project)`
  }
  return undefined
}

export interface Trust {
  readonly source: Source | undefined
  /** What brought outside text into the session, when something did. */
  readonly external?: string
  /** True when the user's own last message asks, in so many words, for a session of its own or a parallel one. */
  readonly asked?: boolean
}

/**
 * What the user may be taken to have asked for in words. The last message they wrote themself names a session of its
 * own, a sub-session, a parallel or background one, or a separate one. It is a plain match on their text, and a miss
 * only means the card.
 */
const ASKS = /session|сесси|сабсесси|параллельн|в фоне|background|отдельн/i

export function asksForSession(messages: ReadonlyArray<Turn>): boolean {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message?.type === "user") return message.metadata?.source !== SOURCE && ASKS.test(message.text ?? "")
    if (message?.type === "synthetic") return false
  }
  return false
}

/**
 * How far a session can be taken to rest on the user's own words. The source is who wrote the last input. `external` is
 * the first thing in the session that brought in text somebody else wrote: a tool that reads the outside (by kind of
 * tool, never from what the model says) or a note from another session. It lasts for the rest of the session: an
 * injection in one turn and a bare "ok" in the next must not start a session unasked. A compaction does not clear it: it
 * keeps what the history held before it, and when nothing of that history is left to look at, it counts as outside.
 */
export function turnTrust(messages: ReadonlyArray<Turn>, directory: string): Trust {
  const source = lastInput(messages)
  if (source !== "user") return { source }
  const asked = asksForSession(messages)
  const first = messages.findIndex((message) => message.type === "compaction" && message.status === "completed")
  if (first === 0) return { source, asked, external: "compaction (the history before it is gone)" }
  for (const message of messages) {
    // A note from another session or a background result is text somebody else wrote.
    if (message.type === "synthetic") return { source, asked, external: "a note from another session or a background result" }
    if (message.type !== "assistant") continue
    for (const part of message.content ?? []) {
      if (part.type !== "tool") continue
      const hit = external(part, directory)
      if (hit) return { source, asked, external: hit }
    }
  }
  return { source, asked }
}

/**
 * The initiation a call may use. `user_asked` starts at once, and it is honoured on two roads: the turn began with the
 * user's own message and the session has no outside text in it; or the user's own last message asks in words for a
 * session of its own, a parallel or a background one, which is their request and not the model's account of it. Anything
 * else gets the offer card, where the user answers for themself. A retold approval ("the user said yes") is never worth
 * more than a card. The card is also what keeps a session from multiplying itself on somebody else's text: a sub-session
 * gets no more rights than its parent, but it is a whole model run that nobody asked for.
 */
export function initiation(requested: Initiation, trust: Trust): Initiation {
  if (requested !== "user_asked") return requested
  if (trust.source !== "user") return "offer"
  return trust.external === undefined || trust.asked ? "user_asked" : "offer"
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
