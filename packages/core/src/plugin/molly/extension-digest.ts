export * as ExtensionDigest from "./extension-digest.js"

import { createHash, createHmac, randomBytes } from "node:crypto"
import { lstatSync, readdirSync, readFileSync, readlinkSync, renameSync, statSync } from "node:fs"
import path from "node:path"
import { writeFileAtomic } from "@molly/plugin-sandbox/user-config"
import type { Mcp } from "@opencode/schema/mcp"
import type { MollyExtensions } from "@opencode/schema/molly-extensions"
import { ExtensionsStore } from "./extensions-store.js"
import { MollyHome } from "./home.js"

/**
 * Molly does not load a skill, an agent or an MCP server whose content differs from what the user approved.
 *
 * An extension is a skill folder or an agent file in `$MOLLY_HOME`, or a server the user keeps in `mcp/servers.json`. Its
 * digest is a SHA-256 over a normalized description of its content:
 *
 * - a skill's or an agent's files: each path (NFC, `/` separators), sorted by its bytes, with the SHA-256 of the file's content.
 *   Modification times, permission bits and the order the system lists files in do not count; hidden files do (except
 *   `.DS_Store`, `.git` and `node_modules`). A symbolic link counts as its target text, it is not followed;
 * - a server: its command with the arguments, working directory, address, the names of its variables and headers, and
 *   a fingerprint of each value. A fingerprint is an HMAC with a key that never leaves `$MOLLY_HOME/extensions/digest.key`,
 *   so a value is never printed, stored or guessable from the digest, and a changed value still changes the digest
 *   (`NODE_OPTIONS=--require x.js` is the kind of change this exists to catch).
 *
 * What was approved is `$MOLLY_HOME/extensions/approved.json`: the full digest, the time, how it was approved, and the
 * per-part hashes, so the review can list which parts differ. An agent cannot write there (it is inside `$MOLLY_HOME`), and
 * the only writers are an import the user confirmed, a server saved on the page, and "Review and approve".
 *
 * The first time the check runs, with no registry yet, what is already in `$MOLLY_HOME` is adopted as approved (`adopted`):
 * Molly cannot tell whether it changed before this check existed. From then on an extension with no entry is `new`.
 */

export type Kind = MollyExtensions.IntegrityKind
export type State = MollyExtensions.IntegrityState
export type How = MollyExtensions.IntegrityHow
export type Change = MollyExtensions.IntegrityChange

export const KINDS = ["skill", "agent", "mcp"] as const satisfies readonly Kind[]

/** Per-part hashes: a path (or `command`, `env:NAME`, …) to what it holds. */
export type Parts = Readonly<Record<string, string>>

export interface Tree {
  /** `sha256:<64 hex>`. */
  readonly digest: string
  readonly parts: Parts
}

export const REGISTRY_FILE = "approved.json"
export const KEY_FILE = "digest.key"
export const registryFile = () => path.join(MollyHome.extensions(), REGISTRY_FILE)
export const keyFile = () => path.join(MollyHome.extensions(), KEY_FILE)

const sha = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex")

/** How a digest is shown: the first 12 hex characters. */
export const SHORT = 12
export const short = (digest: string) => digest.replace(/^sha256:/, "").slice(0, SHORT)

const byBytes = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b))
const normalize = (file: string) => file.normalize("NFC").replaceAll("\\", "/")

/** The digest of a set of parts. Each part is length-prefixed, so no name can pass for another part's value. */
export function seal(parts: Parts): string {
  const lines = Object.keys(parts)
    .sort(byBytes)
    .map((name) => `${Buffer.byteLength(name)}:${name}\0${parts[name]}\n`)
  return `sha256:${sha(lines.join(""))}`
}

const fromEntries = (entries: Iterable<readonly [string, string]>): Parts => Object.fromEntries(entries)

// --- a tree of files --------------------------------------------------------------------------------------------------

export type FileEntry =
  | { readonly path: string; readonly bytes: Uint8Array | string }
  | { readonly path: string; readonly link: string }

/** The digest of files, whatever order they are given in. Content only: no time, no mode. */
export function treeDigest(files: Iterable<FileEntry>): Tree {
  const parts = new Map<string, string>()
  for (const file of files) parts.set(normalize(file.path), "link" in file ? `link:${sha(file.link)}` : sha(file.bytes))
  const result = fromEntries(parts)
  return { digest: seal(result), parts: result }
}

const SKIP = new Set([".DS_Store", ".git", "node_modules"])
const MAX_ENTRIES = 5000
const MAX_BYTES = 64 * 1024 * 1024
const MAX_DEPTH = 12
const TRUNCATED = "(more files than Molly reads)"

/**
 * The files under a folder, read without following links. Past the limits the walk stops and says so in one more entry, so
 * a folder that outgrows them has a different digest and is not silently half-checked. `undefined` when it cannot be read.
 */
export function readTree(directory: string): FileEntry[] | undefined {
  const files: FileEntry[] = []
  let total = 0
  let stopped = false
  const visit = (current: string, prefix: string, depth: number): boolean => {
    let names: string[]
    try {
      names = readdirSync(current)
    } catch {
      return false
    }
    for (const name of names) {
      if (SKIP.has(name)) continue
      if (files.length >= MAX_ENTRIES || depth > MAX_DEPTH) {
        stopped = true
        continue
      }
      const relative = prefix ? `${prefix}/${name}` : name
      const full = path.join(current, name)
      let info
      try {
        info = lstatSync(full)
      } catch {
        stopped = true
        continue
      }
      if (info.isSymbolicLink()) {
        try {
          files.push({ path: relative, link: readlinkSync(full) })
        } catch {
          stopped = true
        }
        continue
      }
      if (info.isDirectory()) {
        if (!visit(full, relative, depth + 1)) stopped = true
        continue
      }
      if (!info.isFile()) {
        stopped = true
        continue
      }
      if (total + info.size > MAX_BYTES) {
        stopped = true
        continue
      }
      try {
        files.push({ path: relative, bytes: readFileSync(full) })
        total += info.size
      } catch {
        stopped = true
      }
    }
    return true
  }
  if (!visit(directory, "", 0)) return undefined
  if (stopped) files.push({ path: TRUNCATED, bytes: String(files.length) })
  return files
}

// --- a server ---------------------------------------------------------------------------------------------------------

const keys = new Map<string, Buffer>()

/** The key the server fingerprints are made with. Created the first time it is needed, 0600, and never shown. */
export function digestKey(): Buffer {
  const file = keyFile()
  const known = keys.get(file)
  if (known) return known
  let key: Buffer | undefined
  try {
    const text = readFileSync(file, "utf8").trim()
    if (/^[0-9a-f]{64}$/.test(text)) key = Buffer.from(text, "hex")
  } catch {
    // not there yet
  }
  if (!key) {
    key = randomBytes(32)
    writeFileAtomic(file, `${key.toString("hex")}\n`)
  }
  keys.set(file, key)
  return key
}

/** Forgets the key kept in memory (a test that switches `MOLLY_HOME` between cases). */
export const forgetKey = () => keys.clear()

const mac = (key: Buffer, text: string) => createHmac("sha256", key).update(text).digest("hex").slice(0, 32)

/**
 * The digest of a server's definition. The values (arguments, variables, headers, the address) go in as fingerprints, so the
 * digest changes with them and shows none of them. `disabled` and `timeout` are the page's own switches, not content.
 */
export function mcpDigest(config: Mcp.ServerConfig, key: Buffer = digestKey()): Tree {
  const parts = new Map<string, string>()
  const put = (name: string, value: unknown) => parts.set(name, mac(key, ExtensionsStore.canonical(value)))
  if (config.type === "local") {
    put("command", config.command)
    if (config.cwd !== undefined) put("cwd", config.cwd)
    for (const [name, value] of Object.entries(config.environment ?? {})) put(`env:${name}`, value)
  } else {
    put("url", config.url)
    for (const [name, value] of Object.entries(config.headers ?? {})) put(`header:${name}`, value)
    if (config.oauth !== undefined) put("oauth", JSON.parse(JSON.stringify(config.oauth)))
  }
  const options = { protocol: config.protocol, codemode: config.codemode, pool: config.pool }
  if (Object.values(options).some((value) => value !== undefined)) put("options", options)
  const result = fromEntries(parts)
  return { digest: seal(result), parts: result }
}

// --- what is in $MOLLY_HOME -------------------------------------------------------------------------------------------

export interface Item {
  readonly kind: Kind
  readonly id: string
  readonly tree: Tree
  /** A server's definition, for the card that shows what it would run. */
  readonly config?: Mcp.ServerConfig
}

export const itemKey = (kind: Kind, id: string) => `${kind}:${id}`

function skillItems(only?: string): Item[] {
  const root = MollyHome.skills()
  let names: string[]
  try {
    names = readdirSync(root)
  } catch {
    return []
  }
  const out: Item[] = []
  for (const name of names.toSorted(byBytes)) {
    // A folder being written (`.<id>.<pid>.new`) is not a skill, and neither is a hidden entry.
    if (name.startsWith(".")) continue
    const full = path.join(root, name)
    let info
    try {
      info = statSync(full)
    } catch {
      continue
    }
    if (info.isDirectory()) {
      if (only !== undefined && only !== name) continue
      const files = readTree(full)
      if (files) out.push({ kind: "skill", id: name, tree: treeDigest(files) })
    } else if (info.isFile() && name.endsWith(".md")) {
      // A loose `<id>.md` in the folder is a skill too (the skill scan reads it).
      const id = name.slice(0, -3)
      if (only !== undefined && only !== id) continue
      try {
        out.push({ kind: "skill", id, tree: treeDigest([{ path: name, bytes: readFileSync(full) }]) })
      } catch {
        // unreadable: not an item
      }
    }
  }
  return out
}

function agentItems(only?: string): Item[] {
  const dir = MollyHome.agents()
  let names: string[]
  try {
    names = readdirSync(dir)
  } catch {
    return []
  }
  const out: Item[] = []
  for (const name of names.toSorted(byBytes)) {
    if (!name.endsWith(".md")) continue
    const id = name.slice(0, -3)
    if (only !== undefined && only !== id) continue
    const full = path.join(dir, name)
    try {
      // A link is not an agent: the loader does not follow it.
      if (!lstatSync(full).isFile()) continue
      out.push({ kind: "agent", id, tree: treeDigest([{ path: name, bytes: readFileSync(full) }]) })
    } catch {
      // unreadable: not an item
    }
  }
  return out
}

function serverItems(only?: string): Item[] {
  const out: Item[] = []
  const store = ExtensionsStore.readMcp()
  for (const [name, config] of Object.entries(store.servers)) {
    if (only !== undefined && only !== name) continue
    out.push({ kind: "mcp", id: name, tree: mcpDigest(config), config })
  }
  return out
}

/** The extensions in `$MOLLY_HOME` as they are now. `id` narrows it to one. */
export function inspect(kinds: readonly Kind[] = KINDS, id?: string): Item[] {
  return [
    ...(kinds.includes("skill") ? skillItems(id) : []),
    ...(kinds.includes("agent") ? agentItems(id) : []),
    ...(kinds.includes("mcp") ? serverItems(id) : []),
  ]
}

// --- the registry of approvals ----------------------------------------------------------------------------------------

export interface Approved {
  readonly digest: string
  readonly approvedAt: number
  readonly how: How
  /** Where it came from, as a label with `~` (an import). */
  readonly source?: string
  readonly parts: Parts
}

type Registry = { readonly state: "ok"; readonly items: Readonly<Record<string, Approved>> } | { readonly state: "absent" } | { readonly state: "damaged" }

const HOWS: readonly string[] = ["import", "page", "review", "adopted"]

function readRegistry(): Registry {
  let text: string
  try {
    text = readFileSync(registryFile(), "utf8")
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT" ? { state: "absent" } : { state: "damaged" }
  }
  try {
    const parsed: unknown = JSON.parse(text)
    const raw = typeof parsed === "object" && parsed !== null ? (parsed as { items?: unknown }).items : undefined
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return { state: "damaged" }
    const items: Record<string, Approved> = {}
    for (const [key, value] of Object.entries(raw)) {
      const entry = value as Partial<Approved> | null
      if (!entry || typeof entry.digest !== "string" || typeof entry.approvedAt !== "number" || typeof entry.how !== "string" || !HOWS.includes(entry.how))
        continue
      const parts = entry.parts && typeof entry.parts === "object" && !Array.isArray(entry.parts) ? entry.parts : {}
      items[key] = {
        digest: entry.digest,
        approvedAt: entry.approvedAt,
        how: entry.how as How,
        ...(typeof entry.source === "string" ? { source: entry.source } : {}),
        parts: fromEntries(Object.entries(parts).filter((pair): pair is [string, string] => typeof pair[1] === "string")),
      }
    }
    return { state: "ok", items }
  } catch {
    return { state: "damaged" }
  }
}

function writeRegistry(items: Readonly<Record<string, Approved>>): void {
  const sorted = Object.fromEntries(Object.entries(items).toSorted(([a], [b]) => byBytes(a, b)))
  writeFileAtomic(registryFile(), `${JSON.stringify({ version: 1, items: sorted }, null, 2)}\n`)
}

const approvedOf = (item: Item, how: How, source: string | undefined, at: number): Approved => ({
  digest: item.tree.digest,
  approvedAt: at,
  how,
  ...(source ? { source } : {}),
  parts: item.tree.parts,
})

/**
 * The approvals as they stand. With no registry yet, what is in `$MOLLY_HOME` is adopted and the file is written, so from
 * then on a thing that turns up is `new`. A registry that cannot be read approves nothing (it is not adopted over).
 */
function approvals(): Readonly<Record<string, Approved>> {
  const registry = readRegistry()
  if (registry.state === "ok") return registry.items
  if (registry.state === "damaged") return {}
  // The key is made now too, so a scan of Claude's files (which shows a server's short digest) never has to write.
  try {
    digestKey()
  } catch {
    // not writable: the adoption below fails the same way and nothing is adopted
  }
  const now = Date.now()
  const items = Object.fromEntries(inspect().map((item) => [itemKey(item.kind, item.id), approvedOf(item, "adopted", undefined, now)]))
  try {
    writeRegistry(items)
  } catch {
    // Not writable: nothing is adopted either, and the next check tries again.
    return {}
  }
  return items
}

export interface Checked {
  readonly item: Item
  readonly state: State
  readonly approved?: Approved
}

/** Every extension (or those of `kinds`) with the state it is in against what was approved. */
export function check(kinds: readonly Kind[] = KINDS, id?: string): Checked[] {
  const registered = approvals()
  return inspect(kinds, id).map((item): Checked => {
    const approved = registered[itemKey(item.kind, item.id)]
    if (!approved) return { item, state: "new" }
    return { item, state: approved.digest === item.tree.digest ? "approved" : "changed", approved }
  })
}

/**
 * Records the extension as it is now as approved. For an import the user confirmed, a server saved on the page, and
 * "Review and approve". A registry that cannot be read is moved aside first (the user is approving something right now).
 * Nothing is written when there is no such extension, or when `expect` is not its digest.
 */
export function approve(
  kind: Kind,
  id: string,
  how: How,
  source?: string,
  /** The digest the user was shown. When the content is different by now nothing is written (`stale`). */
  expect?: string,
): { readonly ok: true; readonly digest: string } | { readonly ok: false; readonly reason: "missing" | "stale" } {
  const current = inspect([kind], id)[0]
  if (!current) return { ok: false, reason: "missing" }
  if (expect !== undefined && current.tree.digest !== expect) return { ok: false, reason: "stale" }
  if (readRegistry().state === "damaged") {
    try {
      renameSync(registryFile(), `${registryFile()}.broken-${Date.now()}`)
    } catch {
      // writing below replaces it
    }
  }
  const items = approvals()
  writeRegistry({ ...items, [itemKey(kind, id)]: approvedOf(current, how, source, Date.now()) })
  return { ok: true, digest: current.tree.digest }
}

/** Drops an approval, for an extension that was removed. */
export function forget(kind: Kind, id: string): void {
  const registry = readRegistry()
  if (registry.state !== "ok" || !(itemKey(kind, id) in registry.items)) return
  const { [itemKey(kind, id)]: _gone, ...rest } = registry.items
  writeRegistry(rest)
}

// --- loading ----------------------------------------------------------------------------------------------------------

/** What each kind was last gated on, so the page can tell that the disk no longer matches what is loaded. */
const applied = new Map<Kind, string>()
const signature = (checked: readonly Checked[]) =>
  checked
    .filter((entry) => entry.state !== "approved")
    .map((entry) => entry.item.id)
    .toSorted(byBytes)
    .join("\n")

/**
 * The extensions of `kind` that may load: the list without the ones that are `changed` or `new`. Called where the registries
 * are filled (a transform), each time they are, so a reload always checks again.
 */
export function gate<T>(kind: Kind, list: readonly T[], idOf: (entry: T) => string): { readonly allowed: T[]; readonly held: string[] } {
  const checked = check([kind])
  applied.set(kind, signature(checked))
  const held = new Set(checked.filter((entry) => entry.state !== "approved").map((entry) => entry.item.id))
  return { allowed: list.filter((entry) => !held.has(idOf(entry))), held: [...held] }
}

/**
 * The kinds whose state differs from what was gated at the last load (a file edited, or an approval given, since), judged
 * from a check the caller already made. Reloading those registries brings what is loaded back in line with the disk.
 */
export function drifted(checked: readonly Checked[]): Kind[] {
  return [...applied].filter(([kind, last]) => signature(checked.filter((entry) => entry.item.kind === kind)) !== last).map(([kind]) => kind)
}

/** Whether a server may connect: its definition is the approved one. */
export function mcpAllowed(name: string): boolean {
  return check(["mcp"], name)[0]?.state === "approved"
}

// --- the review -------------------------------------------------------------------------------------------------------

/** The parts that differ: what is there now against what was approved (everything is `added` for a thing never approved). */
export function diff(before: Parts | undefined, after: Parts): Change[] {
  const out: Change[] = []
  for (const part of Object.keys(after).toSorted(byBytes)) {
    if (before === undefined || !Object.hasOwn(before, part)) out.push({ part, change: "added" })
    else if (before[part] !== after[part]) out.push({ part, change: "changed" })
  }
  for (const part of Object.keys(before ?? {}).toSorted(byBytes)) if (!Object.hasOwn(after, part)) out.push({ part, change: "removed" })
  return out
}
