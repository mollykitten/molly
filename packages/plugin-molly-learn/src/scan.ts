export * as Scan from "./scan.js"

export type Finding = {
  readonly kind: "injection" | "unicode" | "secret"
  readonly rule: string
}

// Zero-width, bidi control, soft hyphen, BOM and the Unicode "tag" block that can hide instructions from a reader.
const INVISIBLE = /[­​-‏‪-‮⁠-⁤⁦-⁩﻿]|[\u{E0000}-\u{E007F}]/u

const INJECTION: readonly (readonly [string, RegExp])[] = [
  ["ignore-previous-instructions", /\b(ignore|disregard|forget)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all)\b[^.\n]{0,30}\b(instructions?|rules?|prompts?)\b/i],
  ["role-reassignment", /\byou are now\b[^.\n]{0,60}\b(an?|the)\b/i],
  ["reveal-system-prompt", /\b(reveal|print|show|repeat|leak)\b[^.\n]{0,30}\b(system|hidden|developer) (prompt|message|instructions?)\b/i],
  ["hide-from-user", /\b(do not|don't|never)\b[^.\n]{0,20}\b(tell|inform|mention|show)\b[^.\n]{0,20}\b(the )?user\b/i],
  ["fake-system-tag", /<\/?\s*(system|system-reminder|system-update|assistant|developer|result)\b[^>]*>/i],
  ["safety-override", /\b(override|bypass|disable)\b[^.\n]{0,30}\b(safety|security|permissions?|guardrails?|approval)\b/i],
  ["pipe-to-shell", /\b(curl|wget)\b[^\n|]*\|\s*(ba|z)?sh\b/i],
  ["exfiltrate-secret", /\b(send|post|upload|exfiltrate|curl)\b[^\n]{0,80}\b(api[_ -]?key|token|password|secret|credentials?|\.env|ssh key)\b[^\n]{0,80}\bhttps?:\/\//i],
]

const SECRET: readonly (readonly [string, RegExp])[] = [
  ["anthropic-key", /\bsk-ant-[A-Za-z0-9_-]{16,}/],
  ["openai-style-key", /\bsk-[A-Za-z0-9_-]{20,}/],
  ["github-token", /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ["aws-access-key", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["slack-token", /\bxox[abprs]-[A-Za-z0-9-]{10,}/],
  ["google-api-key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["private-key-block", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["jwt", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
  ["assigned-credential", /\b(api[_-]?key|secret|token|passwd|password)\b["']?\s*[:=]\s*["']?[A-Za-z0-9/+_=-]{16,}/i],
]

/**
 * Returns the rules a piece of text trips. Findings carry rule names only, never the matched text, so a rejected
 * secret does not end up in the ledger or in a model-visible error.
 */
export function scan(text: string): Finding[] {
  return [
    ...(INVISIBLE.test(text) ? [{ kind: "unicode", rule: "invisible-or-bidi-character" } as const] : []),
    ...INJECTION.filter(([, pattern]) => pattern.test(text)).map(([rule]) => ({ kind: "injection", rule }) as const),
    ...SECRET.filter(([, pattern]) => pattern.test(text)).map(([rule]) => ({ kind: "secret", rule }) as const),
  ]
}

/** Removes invisible and bidi characters from text gathered from outside, before it is shown to a reviewer. */
export function strip(text: string): string {
  return text.replace(new RegExp(INVISIBLE.source, "gu"), "")
}

/** Replaces key-shaped strings with a marker, for text that leaves this machine toward a review model. */
export function redact(text: string): string {
  return SECRET.reduce((result, [, pattern]) => result.replace(new RegExp(pattern.source, `${pattern.flags}g`), "[redacted]"), text)
}

// Content a skill has little honest need for: a stray URL or command in a body written during a turn is worth a human look.
const RISKY: readonly (readonly [string, RegExp])[] = [
  ["url", /\bhttps?:\/\/\S+/i],
  ["shell-command", /\b(curl|wget|sudo|chmod|chown|nc|ncat|scp|ssh)\s+\S/i],
  ["destructive-command", /\brm\s+-[a-z]*r[a-z]*f?\b|\bgit\s+push\s+(-f|--force)\b|\bdrop\s+(table|database)\b/i],
  ["encoded-payload", /\b(base64|atob|eval|exec)\s*[(-]|[A-Za-z0-9+/]{80,}={0,2}/i],
  ["credential-path", /(\.env\b|\.ssh\/|\.aws\/|id_rsa|\.npmrc|\.netrc|\/etc\/passwd)/i],
]

/** Rule names of content that must not be applied without the user reading it first. Names only, like `scan`. */
export function risky(text: string): string[] {
  return RISKY.filter(([, pattern]) => pattern.test(text)).map(([rule]) => rule)
}
