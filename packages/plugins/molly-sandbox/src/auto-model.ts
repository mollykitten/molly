import { readFileSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { mollyHome } from "./paths.js"

// Which model the Auto reviewer runs on. The user's choice is the "Auto reviewer" slot of Settings → Models, kept with the
// other slots in `$MOLLY_HOME/team/slots.json` (`autoReviewer`); with none it follows the `fast` slot, and with none of that
// the built-in fast defaults. `permissions.auto.model` in the sandbox file wins over all of it. A model that is not
// connected is never the answer; the last resort is the session's own model, so Auto still works with one provider.

// This package does not depend on `plugin-team`, so the lists are copied; a test in `packages/core` (`models-defaults.test.ts`)
// fails when they drift from `TeamModels.defaults.autoReviewer` and `TeamModels.viaClaudeAgent.autoReviewer`.

/** The built-in fast models, OpenRouter's, as `plugin-team`'s `defaults.autoReviewer`. No Claude model is a default. */
export const DEFAULT_FAST: readonly string[] = [
  "openrouter/deepseek/deepseek-v4-flash",
  "openrouter/z-ai/glm-5.3-flash",
  "openrouter/minimax/minimax-m3.1-flash",
]

/** Used only when none of the above is connected and Claude Agent is: not a default of the app. */
export const CLAUDE_AGENT_FAST: readonly string[] = ["claude-agent/haiku"]

const isRef = (value: unknown): value is string => {
  if (typeof value !== "string") return false
  const text = value.trim()
  const slash = text.indexOf("/")
  return slash > 0 && slash < text.length - 1 && !/\s/.test(text)
}

/** The slot choices in the user's file; a missing, oversized or damaged file is no choices. */
export function readSlots(env: Record<string, string | undefined> = process.env, home?: string): { autoReviewer?: string; fast?: string } {
  const file = path.join(mollyHome(env, home ?? os.homedir()), "team", "slots.json")
  try {
    if (statSync(file).size > 64 * 1024) return {}
    const value: unknown = JSON.parse(readFileSync(file, "utf8"))
    if (typeof value !== "object" || value === null) return {}
    const record = value as Record<string, unknown>
    return {
      ...(isRef(record.autoReviewer) ? { autoReviewer: record.autoReviewer.trim() } : {}),
      ...(isRef(record.fast) ? { fast: record.fast.trim() } : {}),
    }
  } catch {
    return {}
  }
}

/** The reviewer's model as `provider/model`, or undefined when not even the session's model is known. */
export function reviewerModel(input: {
  readonly configured?: string
  readonly slots: { autoReviewer?: string; fast?: string }
  /** Connected models as `provider/model`. */
  readonly available: ReadonlySet<string>
  readonly session?: string
}): string | undefined {
  const candidates = [input.configured, input.slots.autoReviewer, input.slots.fast, ...DEFAULT_FAST, ...CLAUDE_AGENT_FAST]
  const found = candidates.find((ref) => ref !== undefined && input.available.has(ref))
  if (found) return found
  return input.session
}
