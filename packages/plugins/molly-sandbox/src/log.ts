import { appendFileSync, chmodSync, mkdirSync, renameSync, statSync } from "node:fs"
import path from "node:path"

export interface Decision {
  /** `permission` for classifier verdicts, `sandbox` for wrapping decisions, `violation` for blocked operations. */
  readonly kind: "permission" | "sandbox" | "violation" | "escape"
  readonly effect: string
  readonly reason: string
  readonly rule?: string
  readonly action?: string
  readonly resources?: readonly string[]
  readonly sessionID?: string
  readonly agent?: string
  /** `mode` is a permission mode answering a question (Bypass, Accept edits); `auto` is the Auto reviewer. */
  readonly source?: "rule" | "model" | "fallback" | "mode" | "auto"
}

export function decisionsFile(home: string): string {
  return path.join(home, "sandbox", "decisions.jsonl")
}

/** Where the log goes when it passes `MAX_BYTES`: one older file, replaced at the next rotation. */
export function rotatedFile(file: string): string {
  return `${file}.1`
}

const MAX_BYTES = 5 * 1024 * 1024
const MAX_FIELD = 500

/** Masks the usual ways a secret sits in a command line. Best effort: the log is still private (0600). */
export function redact(input: string, limit = MAX_FIELD): string {
  // Cut first: the patterns below are quadratic on very long input.
  const text = input.slice(0, limit * 2)
  return text
    .replace(/(-u\s*|--user[=\s]\s*)[^\s:'"]+:[^\s'"]+/g, "$1[redacted]")
    .replace(/(sshpass\s+-p\s*)[^\s'"]+/g, "$1[redacted]")
    .replace(/(docker\s+login\b[^\n;|&]*?\s-p\s*)[^\s'"]+/g, "$1[redacted]")
    .replace(/(aws\s+configure\s+set\s+\S*(?:secret|token|key)\S*\s+)\S+/gi, "$1[redacted]")
    .replace(/([?&](?:key|sig|signature|token|access_token|api_key|apikey|password|secret)=)[^&\s'"]+/gi, "$1[redacted]")
    .replace(/(\bmysql(?:dump)?\b[^\n;|&]*?\s-p)[^\s'"-][^\s'"]*/g, "$1[redacted]")
    .replace(/(pass:)[^\s'"]+/gi, "$1[redacted]")
    .replace(/("(?:[^"]*(?:token|secret|password|passwd|api_?key|credential)[^"]*)"\s*:\s*)"[^"]*"/gi, '$1"[redacted]"')
    .replace(/(cookie:\s*)[^'"\n]+/gi, "$1[redacted]")
    .replace(/\b(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g, "[redacted]")
    .replace(/(x-[a-z-]*(?:key|token|secret)[a-z-]*:\s*)[^\s'"]+/gi, "$1[redacted]")
    .replace(/(authorization:\s*)(bearer\s+|basic\s+|token\s+)?[^\s'"]+/gi, "$1[redacted]")
    .replace(/\b(bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, "$1[redacted]")
    .replace(/(\b[A-Za-z0-9_]*(?:token|secret|password|passwd|passphrase|api[_-]?key|apikey|credential)[A-Za-z0-9_]*\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi, "$1[redacted]")
    .replace(/(--?(?:token|password|passwd|secret|api-key|apikey|auth)\s+)\S+/gi, "$1[redacted]")
    .replace(/(:\/\/[^/\s:@]+:)[^@\s/]+@/g, "$1[redacted]@")
    .slice(0, limit)
}

/** Appends one JSON line. Logging never throws: a full disk must not turn into an allowed or a failed command. */
export function record(home: string, decision: Decision, now: () => Date = () => new Date()): void {
  try {
    const file = decisionsFile(home)
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    try {
      // A file or directory that already existed keeps its old mode otherwise.
      chmodSync(path.dirname(file), 0o700)
      chmodSync(file, 0o600)
    } catch {
      // not created yet
    }
    try {
      if (statSync(file).size > MAX_BYTES) renameSync(file, rotatedFile(file))
    } catch {
      // no file yet
    }
    const line = JSON.stringify({
      time: now().toISOString(),
      ...decision,
      reason: redact(decision.reason),
      // `redact(item)` and not `.map(redact)`: map would pass the index as the length limit and cut every resource to nothing.
      resources: decision.resources?.slice(0, 20).map((item) => redact(item)),
    })
    appendFileSync(file, line + "\n", { mode: 0o600 })
  } catch {
    // intentionally ignored
  }
}
