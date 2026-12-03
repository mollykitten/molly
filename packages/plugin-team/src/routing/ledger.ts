export * as RoutingLedger from "./ledger.js"

import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readSync, statSync } from "node:fs"
import path from "node:path"
import { Totals, type Entry } from "./spend.js"

export const FILE = "ledger.jsonl"

/**
 * The record of what was spent, one JSON object per line in `$MOLLY_HOME/routing/ledger.jsonl`. It is append-only on
 * purpose: several servers (the desktop's own service and a CLI) can share one home, and a line written with `O_APPEND`
 * does not overwrite another writer's line the way a rewritten JSON file would. Each reader keeps its own totals and
 * reads only the bytes added since it last looked.
 *
 * The first line is `{"since": <ms>}`, the moment the ledger began. A session that already existed then, with a cost
 * from before, is counted from there on, not from zero.
 */
export class Ledger {
  readonly totals = new Totals()
  private offset = 0
  private carry = ""
  /** When the ledger began; set after the first `refresh`. */
  since = 0

  private readonly startedAt: number

  constructor(
    readonly file: string,
    private readonly now: () => number = Date.now,
  ) {
    this.startedAt = now()
  }

  /** Reads what other writers (and this one) appended since the last call. A missing file is an empty ledger. */
  refresh(): void {
    if (!existsSync(this.file)) return
    const size = statSync(this.file).size
    // A file that shrank was replaced or cleaned: start over rather than read from the middle of it.
    if (size < this.offset) this.reset()
    if (size === this.offset) return
    const fd = openSync(this.file, "r")
    try {
      const buffer = Buffer.alloc(size - this.offset)
      readSync(fd, buffer, 0, buffer.length, this.offset)
      this.offset = size
      const text = this.carry + buffer.toString("utf8")
      const lines = text.split("\n")
      // The last piece has no newline yet: another writer is mid-line, or the file ends cleanly with "".
      this.carry = lines.pop() ?? ""
      for (const line of lines) this.read(line)
    } finally {
      closeSync(fd)
    }
  }

  private reset() {
    this.offset = 0
    this.carry = ""
    ;(this as { totals: Totals }).totals = new Totals()
  }

  private read(line: string) {
    if (line.trim() === "") return
    try {
      const value = JSON.parse(line) as Record<string, unknown>
      if (typeof value.since === "number") {
        this.since = this.since === 0 ? value.since : Math.min(this.since, value.since)
        return
      }
      if (typeof value.t !== "number" || typeof value.cost !== "number") return
      if (value.kind !== "session" && value.kind !== "background") return
      this.totals.add(value as unknown as Entry)
    } catch {
      // A torn or foreign line is skipped; it must never take the ledger down.
    }
  }

  /** Writes one entry and counts it. Creates the file, and its `since` line, on the first write. */
  append(entry: Omit<Entry, "t"> & { readonly t?: number }): void {
    const full: Entry = { ...entry, t: entry.t ?? this.now() }
    mkdirSync(path.dirname(this.file), { recursive: true })
    if (!existsSync(this.file)) appendFileSync(this.file, `${JSON.stringify({ since: Math.min(this.startedAt, full.t) })}\n`)
    appendFileSync(this.file, `${JSON.stringify(full)}\n`)
    this.refresh()
  }

  /**
   * Counts the growth of a session's recorded cost since it was last counted. A session never seen that began before
   * the ledger did only sets its baseline; one that began after counts in full.
   */
  record(input: {
    readonly session: string
    readonly root: string
    readonly cumulative: number
    readonly created: number
    readonly model?: string
  }): number {
    this.refresh()
    const seen = this.totals.lastSeen(input.session)
    const known = seen !== undefined
    const baseline = known ? seen : input.created < (this.since || this.startedAt) ? input.cumulative : 0
    const delta = Math.max(0, input.cumulative - baseline)
    if (delta > 0 || !known)
      this.append({
        kind: "session",
        cost: delta,
        session: input.session,
        root: input.root,
        cumulative: input.cumulative,
        ...(input.model ? { model: input.model } : {}),
      })
    return delta
  }
}
