export * as ModelsConfig from "./models-config.js"

import { mkdirSync, renameSync, statSync, writeFileSync, readFileSync, rmSync } from "node:fs"
import path from "node:path"
import { applyEdits, modify, parse, type ParseError } from "jsonc-parser"

/**
 * The file edits behind Settings → Models. Every edit is a patch of the file's own text (`jsonc-parser`), so comments,
 * formatting and every key the page does not know survive, and a file that does not parse is refused whole: nothing is
 * rewritten from a guess. The functions are pure on text; the few that touch the disk say so.
 */

/** A request the page may not make, or a file that must not be touched. The message is shown to the user as it is. */
export class Invalid extends Error {
  readonly _tag = "Invalid"
}

/** The most a settings file may weigh, in bytes: the same limit the routing plugin reads with. */
export const MAX_FILE = 64 * 1024

const FORMAT = { formattingOptions: { tabSize: 2, insertSpaces: true } } as const

/** The names the config loader reads in a directory, in its order (the last that exists wins). */
export const CONFIG_NAMES = ["opencode.json", "opencode.jsonc"] as const

/** `provider/model`: the provider is everything before the first slash, and the model id has no spaces. */
export function isRef(value: string): boolean {
  const text = value.trim()
  const slash = text.indexOf("/")

  return slash > 0 && slash < text.length - 1 && !/\s/.test(text)
}

export function requireRef(value: string, what: string): string {
  if (!isRef(value)) throw new Invalid(`${what} must be written provider/model, like anthropic/claude-sonnet-5-5.`)

  return value.trim()
}

/** A cap is a positive amount of dollars; cents are the smallest step. */
export function requireAmount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) throw new Invalid("A cap is a positive amount in dollars.")

  return Math.round(value * 100) / 100
}

/**
 * The most a project may set for a cap: the user's own (their file, lowered by `MOLLY_CAP_*`). A project can only lower
 * a cap, so an amount above this is refused; with no user cap any amount is a new cap.
 */
export function requireProjectCap(amount: number, userCap: number | undefined): number {
  if (userCap !== undefined && amount > userCap)
    throw new Invalid(`A project can only lower a cap. Yours is $${userCap}; ask for $${amount} in your own settings instead.`)

  return amount
}

function parsed(text: string, label: string): Record<string, unknown> {
  const errors: ParseError[] = []
  const value: unknown = parse(text.trim() === "" ? "{}" : text, errors, { allowTrailingComma: true })

  if (errors.length > 0 || typeof value !== "object" || value === null || Array.isArray(value))
    throw new Invalid(`${label} is not valid JSON, so nothing was written. Fix the file by hand.`)

  return value as Record<string, unknown>
}

function exists(text: string, jsonPath: string[]): boolean {
  let node: unknown = parse(text, [], { allowTrailingComma: true })

  for (const key of jsonPath) {
    if (typeof node !== "object" || node === null || !Object.hasOwn(node, key)) return false

    node = (node as Record<string, unknown>)[key]
  }

  return true
}

function set(text: string, jsonPath: string[], value: unknown, label: string): string {
  // Removing what is not there is not an edit.
  if (value === undefined && !exists(text, jsonPath)) return text

  try {
    return applyEdits(text, modify(text, jsonPath, value, FORMAT))
  } catch {
    throw new Invalid(`${label} has an unexpected shape at ${jsonPath.join(".")}, so nothing was written.`)
  }
}

/** Removes `agents`-style containers that an edit left empty, so clearing a setting leaves no `{}` behind. */
function prune(text: string, label: string, ...paths: string[][]): string {
  let next = text

  for (const jsonPath of paths) {
    let node: unknown = parsed(next, label)

    for (const key of jsonPath) node = typeof node === "object" && node !== null ? (node as Record<string, unknown>)[key] : undefined

    if (typeof node === "object" && node !== null && !Array.isArray(node) && Object.keys(node).length === 0)
      next = set(next, jsonPath, undefined, label)
  }

  return next
}

const withNewline = (text: string) => (text.endsWith("\n") ? text : `${text}\n`)

/** `agents.<role>.model` as a file says it, `provider/model` with any `#variant` dropped; null when it says nothing. */
export function readRoleModel(text: string | undefined, role: string): string | null {
  if (text === undefined) return null

  try {
    const agents = parsed(text, "config").agents
    const entry = typeof agents === "object" && agents !== null ? (agents as Record<string, unknown>)[role] : undefined
    const model = typeof entry === "object" && entry !== null ? (entry as Record<string, unknown>).model : undefined

    if (typeof model === "string") return model.split("#")[0]!.trim() || null

    if (typeof model === "object" && model !== null) {
      const { providerID, model: id } = model as Record<string, unknown>

      return typeof providerID === "string" && typeof id === "string" ? `${providerID}/${id}` : null
    }
  } catch {
    // A file that does not parse says nothing here; the write path reports it.
  }

  return null
}

/** Sets or clears `agents.<role>.model`. `label` names the file in the messages. */
export function editRoleModel(text: string, role: string, model: string | null, label: string): string {
  parsed(text, label)

  if (model !== null) return withNewline(set(text.trim() === "" ? "{}" : text, ["agents", role, "model"], model, label))

  const cleared = set(text, ["agents", role, "model"], undefined, label)

  return withNewline(prune(cleared, label, ["agents", role], ["agents"]))
}

/**
 * Sets or clears one slot in the slot file. That file is plain JSON, read by `TeamSlots` with `JSON.parse`, so a file
 * with comments or trailing commas is refused rather than rewritten into something the reader would drop.
 */
export function editSlot(text: string, slot: string, model: string | null, label: string): string {
  let value: unknown

  try {
    value = text.trim() === "" ? {} : JSON.parse(text)
  } catch {
    throw new Invalid(`${label} is not plain JSON, so nothing was written. Fix the file by hand.`)
  }

  if (typeof value !== "object" || value === null || Array.isArray(value))
    throw new Invalid(`${label} is not a JSON object, so nothing was written.`)

  const next = { ...(value as Record<string, unknown>) }

  if (model === null) delete next[slot]
  else next[slot] = requireRef(model, "The model")

  return `${JSON.stringify(next, null, 2)}\n`
}

export type RoutingPatch = {
  readonly cheap?: string | null
  readonly escalationModel?: string | null
  readonly auto?: boolean
}

/** Patches the routing file in place: `cheap`, `escalation.model` and `escalation.auto`. Every other key is left alone. */
export function editRouting(text: string, patch: RoutingPatch, label: string): string {
  parsed(text, label)
  let next = text.trim() === "" ? "{}" : text

  if (patch.cheap !== undefined) next = set(next, ["cheap"], patch.cheap === null ? undefined : requireRef(patch.cheap, "The cheap model"), label)

  if (patch.escalationModel !== undefined)
    next = set(
      next,
      ["escalation", "model"],
      patch.escalationModel === null ? undefined : requireRef(patch.escalationModel, "The stronger model"),
      label,
    )

  if (patch.auto !== undefined) next = set(next, ["escalation", "auto"], patch.auto, label)

  return withNewline(prune(next, label, ["escalation"]))
}

/** Sets or removes `caps.<scope>` in a routing file, leaving every other key alone. */
export function editCap(text: string, scope: "session" | "day" | "month", amount: number | null, label: string): string {
  parsed(text, label)
  const next = set(text.trim() === "" ? "{}" : text, ["caps", scope], amount === null ? undefined : requireAmount(amount), label)

  return withNewline(prune(next, label, ["caps"]))
}

/** `caps.<scope>` as a routing file says it, null when it says none. */
export function readCap(text: string | undefined, scope: "session" | "day" | "month"): number | null {
  if (text === undefined) return null

  try {
    const caps = parsed(text, "routing").caps
    const value = typeof caps === "object" && caps !== null ? (caps as Record<string, unknown>)[scope] : undefined

    return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null
  } catch {
    return null
  }
}

/** The config file a write goes to in `directory`: the one the loader would read last, else `opencode.jsonc`. */
export function configFile(directory: string, isFile: (file: string) => boolean = isRegularFile): string {
  const existing = CONFIG_NAMES.map((name) => path.join(directory, name)).filter(isFile)

  return existing.at(-1) ?? path.join(directory, "opencode.jsonc")
}

// ---- the disk -------------------------------------------------------------------------------------------------------

export function isRegularFile(file: string): boolean {
  try {
    return statSync(file).isFile()
  } catch {
    return false
  }
}

/**
 * A file's text, `undefined` when there is no file. Anything that is not a small regular file (a link to a pipe, a huge
 * file) is refused: this is the reader of a repository's own files.
 */
export function readText(file: string): string | undefined {
  let info
  try {
    info = statSync(file)
  } catch {
    return undefined
  }

  if (!info.isFile() || info.size > MAX_FILE) throw new Invalid(`${file} is not a settings file (a regular file under 64 KB), so it was left alone.`)

  return readFileSync(file, "utf8")
}

/** Writes through a temporary file and a rename, so a reader never sees half a file. */
export function writeText(file: string, text: string): void {
  mkdirSync(path.dirname(file), { recursive: true })
  const temporary = `${file}.${process.pid}.tmp`

  try {
    writeFileSync(temporary, text)
    renameSync(temporary, file)
  } catch (error) {
    rmSync(temporary, { force: true })
    throw error
  }
}
