export * as LinksInherit from "./links-inherit.js"

import fs from "node:fs"
import path from "node:path"
import { MollyHome } from "./home.js"

/**
 * Which directory a worktree borrows its linked repositories from. A sub-session works in a worktree of its own, and a
 * worktree has no `.molly/links.json` the user approved: without this it would have no linked repos at all. The server
 * writes an entry when it starts the sub-session and the links plugin reads the parent's file (and the parent's approval)
 * for that directory instead of its own. The entry lives under `$MOLLY_HOME`, which agents cannot write, so a session
 * cannot name another directory's links as its own.
 */

export const FILE = "inherit.json"
/** Entries kept; a fresh one pushes out the oldest. */
const MAX = 256
const MAX_BYTES = 256 * 1024

type Entries = Record<string, string>

export const file = (env: Record<string, string | undefined> = process.env) => path.join(MollyHome.links(env), FILE)

const read = (target: string): Entries => {
  try {
    if (fs.statSync(target).size > MAX_BYTES) return {}
    const value: unknown = JSON.parse(fs.readFileSync(target, "utf8"))
    const listed = typeof value === "object" && value !== null ? (value as { inherit?: unknown }).inherit : undefined
    if (typeof listed !== "object" || listed === null || Array.isArray(listed)) return {}
    return Object.fromEntries(Object.entries(listed).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
  } catch {
    return {}
  }
}

const write = (target: string, entries: Entries) => {
  fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 })
  const temp = `${target}.${process.pid}.tmp`
  fs.writeFileSync(temp, `${JSON.stringify({ version: 1, inherit: entries }, null, 2)}\n`, { mode: 0o600 })
  fs.renameSync(temp, target)
}

/** The directory `directory` takes its links from, or nothing when it has its own. */
export const parentOf = (directory: string, env: Record<string, string | undefined> = process.env): string | undefined => {
  const parent = read(file(env))[directory]
  return parent !== undefined && parent !== directory ? parent : undefined
}

export const set = (input: { readonly child: string; readonly parent: string }, env: Record<string, string | undefined> = process.env) => {
  if (input.child === input.parent) return
  const target = file(env)
  const entries = read(target)
  delete entries[input.child]
  const kept = Object.entries(entries).slice(-(MAX - 1))
  write(target, Object.fromEntries([...kept, [input.child, input.parent]]))
}

export const remove = (child: string, env: Record<string, string | undefined> = process.env) => {
  const target = file(env)
  const entries = read(target)
  if (!(child in entries)) return
  delete entries[child]
  write(target, entries)
}
