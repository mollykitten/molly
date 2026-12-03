import { closeSync, fstatSync, openSync, readSync } from "node:fs"
import { decisionsFile, rotatedFile } from "./log.js"
import { mollyHome } from "./paths.js"

/** How much of the end of `decisions.jsonl` is read: the log rotates at 5 MB, the page wants the latest few. */
export const TAIL_BYTES = 512 * 1024
export const DEFAULT_LIMIT = 50
export const MAX_LIMIT = 200

export type Verdict = "asked" | "denied" | "allowed" | "escape-allowed" | "escape-refused"
export type Filter = "all" | "asked" | "denied" | "escapes"

export interface Item {
  /** Epoch milliseconds. */
  readonly time: number
  readonly verdict: Verdict
  readonly rule: string
  readonly command: string
  readonly agent: string
}

/**
 * What a log line means for the page, or nothing for lines that are not decisions about a command:
 * - `permission` is the classifier's verdict as it was written (`allow`, `ask`, `deny`);
 * - `violation` and a `sandbox` refusal are commands the sandbox stopped, shown as denied;
 * - an `escape` is the user's answer to sandbox_escape (`granted`, `refused`); the later `unsandboxed` line only records
 *   that the approved command ran, so it is left out rather than shown twice;
 * - `sandbox` `wrapped`, `off` and `warning` are bookkeeping.
 */
export function verdictOf(kind: unknown, effect: unknown): Verdict | undefined {
  if (kind === "permission") return effect === "allow" ? "allowed" : effect === "ask" ? "asked" : effect === "deny" ? "denied" : undefined
  if (kind === "violation" && effect === "blocked") return "denied"
  if (kind === "sandbox" && effect === "refused") return "denied"
  if (kind === "escape") return effect === "granted" ? "escape-allowed" : effect === "refused" ? "escape-refused" : undefined
  return undefined
}

const matches = (filter: Filter, verdict: Verdict) =>
  filter === "all" || (filter === "escapes" ? verdict.startsWith("escape-") : verdict === filter)

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

/** The last `bytes` of a file as text, without reading the rest. A cut multi-byte character becomes U+FFFD in the first line, which is dropped. */
export function tail(file: string, bytes = TAIL_BYTES): { readonly text: string; readonly partial: boolean } | undefined {
  let descriptor: number
  try {
    descriptor = openSync(file, "r")
  } catch {
    return undefined
  }
  try {
    const { size } = fstatSync(descriptor)
    const length = Math.min(size, bytes)
    const buffer = Buffer.alloc(length)
    let read = 0
    while (read < length) {
      const count = readSync(descriptor, buffer, read, length - read, size - length + read)
      if (count === 0) break
      read += count
    }
    return { text: buffer.subarray(0, read).toString("utf8"), partial: size > length }
  } finally {
    closeSync(descriptor)
  }
}

/** Parses the lines of a log tail, newest first. Lines that are not JSON, or lack a time, are skipped. */
export function parse(text: string, partial: boolean, filter: Filter, limit: number): Item[] {
  const lines = text.split("\n")
  // The first line of a tail that started mid-file is usually cut.
  if (partial) lines.shift()
  const items: Item[] = []
  for (let index = lines.length - 1; index >= 0 && items.length < limit; index--) {
    const line = lines[index]?.trim()
    if (!line) continue
    let entry: unknown
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (!isRecord(entry)) continue
    const verdict = verdictOf(entry.kind, entry.effect)
    if (verdict === undefined || !matches(filter, verdict)) continue
    const time = typeof entry.time === "string" ? Date.parse(entry.time) : Number.NaN
    if (!Number.isFinite(time)) continue
    const resources = Array.isArray(entry.resources) ? entry.resources : []
    const first = resources.find((item): item is string => typeof item === "string" && item !== "")
    const command = first ?? (typeof entry.reason === "string" ? entry.reason : "")
    items.push({
      time,
      verdict,
      rule: typeof entry.rule === "string" && entry.rule !== "" ? entry.rule : "none",
      command,
      agent: typeof entry.agent === "string" ? entry.agent : "",
    })
  }
  return items
}

export const clampLimit = (limit: number | undefined): number =>
  limit === undefined || !Number.isFinite(limit) ? DEFAULT_LIMIT : Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit)))

/**
 * The newest decisions first. Commands come out of the log as it redacted them. The log is read as is; nothing here
 * accepts a path from the caller. Items are in file order, which is time order (lines are appended). When the current
 * file has fewer than `limit` matches, the end of the rotated one (`decisions.jsonl.1`) follows, older still.
 */
export function read(
  filter: Filter,
  limit?: number,
  env: Record<string, string | undefined> = process.env,
  home?: string,
): Item[] {
  const wanted = clampLimit(limit)
  const file = decisionsFile(mollyHome(env, home))
  const current = tail(file)
  const items = current === undefined ? [] : parse(current.text, current.partial, filter, wanted)
  if (items.length >= wanted) return items
  // Right after a rotation the log is nearly empty: the newest older entries are the end of the rotated file.
  const rotated = tail(rotatedFile(file))
  if (rotated === undefined) return items
  return [...items, ...parse(rotated.text, rotated.partial, filter, wanted - items.length)]
}
