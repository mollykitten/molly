export * as TeamRoles from "./roles.js"

import type { Slot } from "./models.js"
import { TeamPrompts } from "./prompts.js"

export type Effect = "allow" | "deny" | "ask"
export interface Rule {
  readonly action: string
  readonly resource: string
  readonly effect: Effect
}

/** A built-in agent molly ships: the brain, a role, or the advisor. */
export interface Role {
  readonly id: string
  readonly name: string
  /** Drives role choice: the brain reads it in the `subagent` tool's list of available agents. */
  readonly description: string
  /** One short line for lists that must stay small: the brain's team block and the `subagent` list Claude sees. */
  readonly summary: string
  readonly mode: "primary" | "subagent"
  /** The kind of model this role wants; undefined for the brain, which runs on the user's selected model. */
  readonly slot: Slot | undefined
  readonly color: string
  /** Added to the base prompt while the agent runs, so the harness rules stay intact. */
  readonly instructions: string
  /**
   * The role cannot change anything: no edit tools and no shell that writes. A hard layer re-applies its rules after
   * config, so a global `allow` cannot reopen them. False for a role that has an unrestricted shell.
   */
  readonly readOnly: boolean
  readonly permissions: readonly Rule[]
}

const rule = (action: string, effect: Effect, resource = "*"): Rule => ({ action, resource, effect })

/** Shell commands a read-only role may run without asking. */
export const readOnlyShell = [
  "rg *",
  "grep *",
  "find *",
  "ls *",
  "wc *",
  "head *",
  "tail *",
  // Readers and text filters; a pattern `x *` matches a bare `x` too, as it stands in a pipe. Not `uniq` (`uniq in out` writes a file), not `sort` (`--compress-program` runs a program, and its flags can hide in quotes the text rules cannot see), not `echo` or `jq` (they print the environment).
  "cat *",
  "cut *",
  "tr *",
  "nl *",
  "stat *",
  "du *",
  "diff *",
  "basename *",
  "dirname *",
  "realpath *",
  "pwd *",
  "git log *",
  "git blame *",
  "git show *",
  "git diff *",
  "git status *",
  "git grep *",
  "git ls-files *",
  "git rev-parse *",
  "git merge-base *",
] as const

const safeShell = readOnlyShell.map((pattern) => rule("shell", "allow", pattern))
// `find` can write or run commands; the rest of the read-only list cannot.
/**
 * Read-only shell commands that still write or run something: a redirect, `find -delete`/`-exec`/`-fprint`, `git --output`,
 * `rg --pre`. A redirect that writes no file (`2>/dev/null`, `2>&1`) never reaches the rules: the shell scan leaves it out. Each shell command and each redirect reaches the rules as separate resources (`rg x > f` is one resource),
 * so they come last in every read-only role: the last match wins, so nothing before them (a `gh pr view *` allow, a user's rule) can reopen a write.
 */
const shellGuards = () => [
  rule("shell", "deny", "find* -delete*"),
  rule("shell", "deny", "find* -exec*"),
  rule("shell", "deny", "find* -ok*"),
  rule("shell", "deny", "find* -fprint*"),
  rule("shell", "deny", "find* -fls*"),
  rule("shell", "deny", "rg* --pre*"),
  rule("shell", "deny", "rg* --hostname-bin*"),
  rule("shell", "deny", "git* --output*"),
  rule("shell", "deny", "git grep* -O*"),
  rule("shell", "deny", "git grep* --open-files-in-pager*"),
  rule("shell", "deny", "*>*"),
]
const envFiles = [rule("read", "ask", "*.env"), rule("read", "ask", "*.env.*"), rule("read", "allow", "*.env.example")]
// `molly_docs` only reads the Molly Docs bundled with the app, so every read-only role may answer questions about Molly.
// `molly_settings` reads Molly's own settings; a change it proposes is a card the person answers.
const reading = [
  rule("read", "allow"),
  rule("grep", "allow"),
  rule("glob", "allow"),
  rule("molly_docs", "allow"),
  rule("molly_settings", "allow"),
  ...envFiles,
]
// A read-only role looks at Molly's settings and never proposes a change: its card (`molly.settings`) is denied by name, so
// the deny does not hang on the role's `*` rule (the researcher's is "ask") or on the order of the rules around it.
const readOnlyReading = [...reading, rule("molly.settings", "deny")]
// The roles work inside the brain's turn: no subagents, no questions to the user, and no sessions of their own.
const noDelegation = [
  rule("subagent", "deny"),
  rule("question", "deny"),
  rule("session_start", "deny"),
  rule("session_message", "deny"),
  rule("session_read", "deny"),
  rule("session_list", "deny"),
]
const destructiveShell = [
  rule("shell", "ask", "git commit*"),
  rule("shell", "ask", "git push*"),
  rule("shell", "ask", "git reset --hard*"),
  rule("shell", "ask", "git checkout -- *"),
  rule("shell", "ask", "git clean*"),
  rule("shell", "ask", "rm -rf*"),
]

export const scout: Role = {
  id: "scout",
  name: "Scout",
  description:
    "Code scout (cheap model). Finds where things are and how they work in the current repository (files, symbols, call sites, configs, git history) and returns facts with `path:line`. Read only, draws no design conclusions. Use instead of reading files yourself when you would have to go through more than two or three files.",
  summary: "finds where things are and how they work in this repository. Read only, cheap model.",
  mode: "subagent",
  slot: "fast",
  color: "#22d3ee",
  instructions: TeamPrompts.scout,
  readOnly: true,
  permissions: [
    rule("*", "deny"),
    rule("external_directory", "ask"),
    ...readOnlyReading,
    ...safeShell,
    rule("edit", "deny"),
    ...shellGuards(),
  ],
}

export const researcher: Role = {
  id: "researcher",
  name: "Researcher",
  description:
    "Researcher of outside information (cheap model). Library documentation, web search, error tracker, logs, support tickets, CI pipelines, dependency changelogs. Returns a digest with a source for every fact. Read only: takes no action outside.",
  summary: "reads outside sources: library docs, the web, the error tracker, tickets, CI. Read only, cheap model.",
  mode: "subagent",
  slot: "fast",
  color: "#3b82f6",
  instructions: TeamPrompts.researcher,
  readOnly: true,
  permissions: [
    // Connected tools are unknown here, so anything not listed asks first; a user allows specific ones in config.
    rule("*", "ask"),
    rule("edit", "deny"),
    rule("external_directory", "ask"),
    ...readOnlyReading,
    rule("webfetch", "allow"),
    rule("websearch", "allow"),
    rule("shell", "ask"),
    ...safeShell,
    rule("shell", "allow", "gh pr view *"),
    rule("shell", "allow", "gh pr diff *"),
    rule("shell", "allow", "gh pr checks *"),
    rule("shell", "allow", "gh run view *"),
    rule("shell", "allow", "gh issue view *"),
    rule("shell", "allow", "glab mr view *"),
    rule("shell", "allow", "glab ci status *"),
    ...noDelegation,
    rule("edit", "deny"),
    ...shellGuards(),
  ],
}

export const implementer: Role = {
  id: "implementer",
  name: "Implementer",
  description:
    "Executor of a change to a precise brief (mid-tier model), from one file to several. Does not design. If the brief is missing something, it stops and returns a question. Not for large work that needs its own branch or pull request.",
  summary: "makes a precise change from a precise brief. Mid-tier model.",
  mode: "subagent",
  slot: "standard",
  color: "#eab308",
  instructions: TeamPrompts.implementer,
  readOnly: false,
  permissions: [rule("*", "allow"), ...envFiles, ...destructiveShell, ...noDelegation],
}

export const verifier: Role = {
  id: "verifier",
  name: "Verifier",
  description:
    "Verifier (mid-tier model). Runs typecheck, lint, tests and builds, drives the app in a browser, simulator or emulator, and brings evidence: command output, logs, screenshots. Never edits code. Use to confirm that something works before saying it is done.",
  summary:
    "runs typecheck, lint, tests and builds, drives the app, and brings evidence. Fixes nothing. Mid-tier model.",
  mode: "subagent",
  slot: "standard",
  color: "#22c55e",
  instructions: TeamPrompts.verifier,
  // It has the shell, and a shell can write; the edit tools are denied, nothing more is promised.
  readOnly: false,
  permissions: [
    rule("*", "ask"),
    rule("edit", "deny"),
    rule("external_directory", "ask"),
    ...reading,
    rule("webfetch", "allow"),
    rule("shell", "allow"),
    rule("shell", "ask", "git commit*"),
    rule("shell", "ask", "git push*"),
    rule("shell", "ask", "rm -rf*"),
    ...noDelegation,
  ],
}

export const reviewer: Role = {
  id: "code-reviewer",
  name: "Code reviewer",
  description:
    "Diff reviewer (mid-tier model). Looks for bugs, violations of the project's rules, security holes and missing tests in the current changes. Does not edit code. Use after a significant change.",
  summary: "reviews a diff against the project's rules. Fixes nothing. Mid-tier model.",
  mode: "subagent",
  slot: "standard",
  color: "#ef4444",
  instructions: TeamPrompts.reviewer,
  readOnly: true,
  permissions: [
    rule("*", "deny"),
    rule("external_directory", "ask"),
    ...readOnlyReading,
    // Static analysis is allowed to run, but it is the shell: anything beyond the read-only list asks.
    rule("shell", "ask"),
    ...safeShell,
    rule("edit", "deny"),
    ...shellGuards(),
  ],
}

export const advisor: Role = {
  id: "advisor",
  name: "Advisor",
  description:
    "Senior advisor (the strongest reasoning model connected, from another vendor than the brain) with a compact brief: a second opinion on an architecture fork, heavy engineering (concurrency, performance, security, protocols, hard migrations), or a bug that survived two or three hypotheses, and a last look before a large task is declared done. Does not execute. Answers the brain only. Expensive: call only on those triggers.",
  summary: "a second opinion from the strongest model of another vendor, for hard decisions only. Expensive.",
  mode: "subagent",
  slot: "advisor",
  color: "#a855f7",
  instructions: TeamPrompts.advisor,
  readOnly: true,
  permissions: [
    rule("*", "deny"),
    rule("external_directory", "ask"),
    ...readOnlyReading,
    ...safeShell,
    rule("edit", "deny"),
    ...shellGuards(),
  ],
}

/** The brain's team block, built from the roles themselves so a new or renamed role shows up without a second edit. */
export function teamBlock(roles: readonly Role[]) {
  return [
    "Delegate with the `subagent` tool, naming a role by its id. Its description lists every role in full; in short:",
    ...roles.map((role) => `- ${role.id}: ${role.summary}`),
  ].join("\n")
}

export const brain: Role = {
  id: "molly",
  name: "Molly",
  description:
    "The brain: talks with the user, plans, delegates to the team roles, accepts their results and calls the advisor on hard decisions.",
  summary: "talks with the user, plans, delegates to the team and accepts results.",
  mode: "primary",
  slot: undefined,
  color: "#8b7cf6",
  instructions: TeamPrompts.brain.replace(
    TeamPrompts.TEAM,
    teamBlock([scout, researcher, implementer, verifier, reviewer, advisor]),
  ),
  readOnly: false,
  permissions: [rule("*", "allow"), ...envFiles, rule("question", "allow"), rule("subagent", "allow")],
}

/** The roles molly ships, brain first, then the team in the order the Team panel lists them. */
export const all: readonly Role[] = [brain, scout, researcher, implementer, verifier, reviewer, advisor]

/** The ids of the roles the brain delegates to. */
export const team: readonly string[] = all.filter((role) => role.mode === "subagent").map((role) => role.id)

export const byID = (id: string): Role | undefined => all.find((role) => role.id === id)
