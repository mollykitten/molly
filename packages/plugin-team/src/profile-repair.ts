export * as ProfileRepair from "./profile-repair.js"

import type { ModelProfile } from "./profile.js"

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/**
 * Input fields that hold file content or a patch. A fenced block there may be exactly what the model meant to write
 * (a Markdown file that is one code block), so no rule may unwrap it.
 */
export const FILE_CONTENT_FIELDS: ReadonlySet<string> = new Set(["content", "oldString", "newString", "patchText", "text"])

const FENCE = /^\s*```[^\n`]*\n([\s\S]*?)\n?```\s*$/

/** The text inside one fenced block when that is all the value holds; otherwise the value itself. */
export function unfence(value: string): string {
  const match = FENCE.exec(value)
  return match?.[1] === undefined ? value : match[1]
}

/**
 * Applies a profile's repair rules to one tool call's input. Returns the same object when no rule changed anything,
 * so a caller can tell. Runs before upstream's schema-driven repair (`tool-input-repair.ts`), which would otherwise
 * drop a misnamed key from a closed object before a rule could rename it. A rule only ever moves a key into an empty
 * slot or unwraps a fence; it never overwrites a value the model sent under the right name.
 */
export function apply(rules: ReadonlyArray<ModelProfile.RepairRule>, tool: string, input: unknown): unknown {
  if (!isRecord(input)) return input
  let next: Record<string, unknown> = input
  const set = (key: string, value: unknown, drop?: string) => {
    if (next === input) next = { ...input }
    next[key] = value
    if (drop !== undefined) delete next[drop]
  }
  for (const rule of rules) {
    // A rule names its tool; there is no wildcard, so a rule can never touch a tool nobody wrote it for.
    if (rule.tool !== tool) continue
    for (const [wrong, right] of Object.entries(rule.renameKeys ?? {})) {
      if (Object.hasOwn(next, wrong) && !Object.hasOwn(next, right)) set(right, next[wrong], wrong)
    }
    for (const field of rule.stripFence ?? []) {
      if (FILE_CONTENT_FIELDS.has(field)) continue
      const value = next[field]
      if (typeof value !== "string") continue
      const plain = unfence(value)
      if (plain !== value) set(field, plain)
    }
  }
  return next
}
