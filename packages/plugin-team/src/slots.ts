export * as TeamSlots from "./slots.js"

import { readFileSync, statSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import type { Slot } from "./models.js"

/**
 * The user's choice of model per slot (`fast`, `standard`, `advisor`, and `autoReviewer`, which follows `fast` while unset), in `$MOLLY_HOME/team/slots.json`:
 *
 * ```json
 * { "fast": "claude-agent/haiku", "standard": "claude-agent/sonnet" }
 * ```
 *
 * It sits before the built-in defaults of `TeamModels.defaults`, and is used only while that model is available, so a
 * provider that went away does not leave a role without a model. It is the user's file only: a project cannot name one,
 * because a repository must not choose which model a role of the user's runs on. `agents.<role>.model` in config
 * still wins over a slot.
 */

export const SLOTS: readonly Slot[] = ["fast", "standard", "advisor", "autoReviewer"]
export const FILE = "slots.json"
/** The most the file may weigh, in bytes. */
const MAX_FILE = 64 * 1024

export type Choices = Partial<Record<Slot, string>>

/** `provider/model`, the provider is everything before the first slash. */
export const isRef = (value: string) => {
  const text = value.trim()
  const slash = text.indexOf("/")
  return slash > 0 && slash < text.length - 1 && !/\s/.test(text)
}

/** `$MOLLY_HOME` (a leading `~` expanded, as the rest of molly does), or `~/.molly`. */
export function home(env: Record<string, string | undefined> = process.env): string {
  const value = env.MOLLY_HOME?.trim()
  const base = os.homedir()
  if (!value) return path.join(base, ".molly")
  if (value === "~" || value === "$HOME" || value === "${HOME}") return path.resolve(base)
  for (const prefix of ["~/", "$HOME/", "${HOME}/"]) if (value.startsWith(prefix)) return path.resolve(base, value.slice(prefix.length))
  return path.resolve(value)
}

export const file = (env: Record<string, string | undefined> = process.env) => path.join(home(env), "team", FILE)

/** One file's text. A slot with something other than `provider/model` is reported and left out; the rest still applies. */
export function parse(text: string): { readonly value: Choices; readonly warning?: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { value: {}, warning: "not valid JSON" }
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { value: {}, warning: "expected an object" }
  const value: Choices = {}
  const bad: string[] = []
  for (const [key, model] of Object.entries(raw)) {
    if (!(SLOTS as readonly string[]).includes(key)) {
      bad.push(`${key}: unknown slot (use ${SLOTS.join(", ")})`)
      continue
    }
    if (typeof model !== "string" || !isRef(model)) {
      bad.push(`${key}: not provider/model`)
      continue
    }
    value[key as Slot] = model.trim()
  }
  return bad.length === 0 ? { value } : { value, warning: bad.join("; ") }
}

/** The user's slot file as it is now. A missing, oversized or unreadable file is "no choices". Read again on every call. */
export function load(env: Record<string, string | undefined> = process.env): { readonly value: Choices; readonly warning?: string } {
  const target = file(env)
  try {
    const info = statSync(target)
    if (!info.isFile() || info.size > MAX_FILE) return { value: {}, warning: "not a settings file" }
    const parsed = parse(readFileSync(target, "utf8"))
    return parsed.warning ? { value: parsed.value, warning: `${target}: ${parsed.warning}` } : parsed
  } catch {
    return { value: {} }
  }
}
