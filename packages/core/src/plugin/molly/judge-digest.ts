export * as JudgeDigest from "./judge-digest.js"

import type { VerifyProfile } from "./verify-profile.js"

export const LIMITS = {
  goal: 4_000,
  diff: 4_000,
  claims: 3_000,
  output: 1_500,
} as const

export interface Input {
  /** What the worker was asked to do. */
  readonly goal: string
  /** `git status` and a stat of the diff; not the diff itself. */
  readonly diff: string
  /** The worker's own last message: what it says it did. */
  readonly claims: string
  /** Absent when the repository has no verify profile. */
  readonly profile?: VerifyProfile.Profile
  readonly runs: ReadonlyArray<VerifyProfile.Run>
  readonly round: number
  readonly maxRounds: number
}

/**
 * The compact packet the judge reads. It holds the goal, the change, the check results and the worker's claims, and
 * nothing of how the worker got there: no reasoning, no tool calls, no history. Everything the worker or the
 * repository produced is wrapped as untrusted data.
 */
export function render(input: Input): string {
  const parts = [
    block("goal", clip(input.goal, LIMITS.goal, "start")),
    block("change", clip(input.diff.trim() || "No changes in the working tree.", LIMITS.diff, "start")),
    verifySection(input),
    block("worker_claims", clip(input.claims.trim() || "The worker gave no final message.", LIMITS.claims, "end")),
    `Review round ${input.round + 1}.`,
  ]
  return parts.join("\n\n")
}

function verifySection(input: Input): string {
  if (input.profile === undefined)
    return block(
      "verify_results",
      "This repository has no verify profile (.molly/verify.json), so no commands were run. Judge from the change and the claims only, and do not call the work done on the worker's word alone.",
    )
  if (input.profile.commands.length === 0) return block("verify_results", "The verify profile lists no commands.")
  const lines = input.profile.commands.map((command) => {
    const run = input.runs.find((item) => item.name === command.name && item.run === command.run)
    const label = `${command.required ? "REQUIRED" : "optional"} \`${command.run}\``
    if (run === undefined) return `- ${label}: NOT RUN`
    const status = run.status === "passed" ? "PASSED" : run.status === "failed" ? `FAILED (exit ${run.exitCode ?? "?"})` : run.status.toUpperCase()
    return run.status === "passed" || run.output.trim() === ""
      ? `- ${label}: ${status}`
      : `- ${label}: ${status}\n${indent(clip(run.output.trim(), LIMITS.output, "end"))}`
  })
  return block("verify_results", lines.join("\n"))
}

function block(tag: string, text: string): string {
  return `<untrusted_${tag}>\n${escape(text)}\n</untrusted_${tag}>`
}

function indent(text: string): string {
  return text
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n")
}

/** Keeps the start or the end of long text, with a marker, so the reader knows it was cut. */
export function clip(text: string, limit: number, keep: "start" | "end"): string {
  if (text.length <= limit) return text
  return keep === "start" ? `${text.slice(0, limit)}\n[cut: ${text.length - limit} more characters]` : `[cut: ${text.length - limit} earlier characters]\n${text.slice(-limit)}`
}

export function escape(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
}

// Every quantifier is bounded, so hostile output cannot make the matching slow.
const SECRET_PAIR =
  /([A-Za-z0-9_.-]{0,40}(?:key|token|secret|password|passwd|credential|authorization)[A-Za-z0-9_.-]{0,40}"?)(\s{0,3}[=:]\s{0,3})("[^"\n]{0,300}"|'[^'\n]{0,300}'|(?:Bearer\s+)?[^\s"',;]{1,300})/gi
const URL_CREDENTIALS = /(:\/\/[^\s:@/]{1,64}:)[^\s@/]{1,200}@/g
const KNOWN_TOKEN = /\b(?:sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{16,200}/g
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]{12,300}/g
export const REDACT_LIMIT = 256 * 1024

/**
 * Hides what looks like a credential in command output before it goes to a model or back to the worker: `NAME=value`
 * and JSON `"name": "value"` pairs, `user:password@` in URLs, bearer tokens and common key prefixes. Best effort, not a
 * guarantee. Input beyond 256 KB is cut first.
 */
export function redact(text: string): string {
  return text
    .slice(-REDACT_LIMIT)
    .replace(URL_CREDENTIALS, "$1[redacted]@")
    .replace(SECRET_PAIR, (_all, name: string, separator: string) => `${name}${separator}[redacted]`)
    .replace(BEARER, "Bearer [redacted]")
    .replace(KNOWN_TOKEN, "[redacted]")
}
