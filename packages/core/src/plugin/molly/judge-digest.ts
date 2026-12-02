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

/**
 * Hides what looks like a credential in command output before it goes to a model or back to the worker. This is a
 * best effort for the common shapes (`NAME=value`, bearer tokens, `sk-` keys), not a guarantee.
 */
export function redact(text: string): string {
  return text
    .replace(/\b([A-Za-z0-9_.-]*(?:key|token|secret|password|passwd|credential|authorization)[A-Za-z0-9_.-]*)(\s*[=:]\s*)(?:Bearer\s+)?\S+/gi, "$1$2[redacted]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/g, "Bearer [redacted]")
    .replace(/\b(?:sk|pk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{16,}/g, "[redacted]")
}
