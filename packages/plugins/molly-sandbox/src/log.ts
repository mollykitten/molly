import { appendFileSync, mkdirSync } from "node:fs"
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
  readonly source?: "rule" | "model" | "fallback"
}

export function decisionsFile(home: string): string {
  return path.join(home, "sandbox", "decisions.jsonl")
}

/** Appends one JSON line. Logging never throws: a full disk must not turn into an allowed or a failed command. */
export function record(home: string, decision: Decision, now: () => Date = () => new Date()): void {
  try {
    const file = decisionsFile(home)
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 })
    const line = JSON.stringify({ time: now().toISOString(), ...decision, resources: decision.resources?.slice(0, 20) })
    appendFileSync(file, line + "\n", { mode: 0o644 })
  } catch {
    // intentionally ignored
  }
}
