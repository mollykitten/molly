export * as ExtensionDigest from "./extension-digest.js"

import { createHash, createHmac, randomBytes } from "node:crypto"
import { lstatSync, readdirSync, readFileSync, realpathSync, renameSync, statSync } from "node:fs"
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
 *   `.DS_Store`, `.git` and `node_modules`; those three are NOT covered, see docs). A symbolic link that stays inside the
 *   folder counts as the content it points to (the skill scan follows links, so the digest does too). A link that leaves the
 *   folder, dangles or loops makes the skill unpinnable (`link`), and so do two files with one name once normalized (`path`):
 *   such a skill is never approved and never loaded;
 * - a server: its command with the arguments, working directory, address, the names of its variables and headers, and
 *   a fingerprint of each value. A fingerprint is an HMAC with a key that never leaves `$MOLLY_HOME/extensions/digest.key`,
 *   so a value is never printed, stored or guessable from the digest, and a changed value still changes the digest
 *   (`NODE_OPTIONS=--require x.js` is the kind of change this exists to catch).
 *
 * What was approved is `$MOLLY_HOME/extensions/approved.json`: the full digest, the time, how it was approved, and the
 * per-part hashes, so the review can list which parts differ. An agent cannot write there (it is inside `$MOLLY_HOME`), and
 * the only writers are an import the user confirmed, a server saved on the page, and "Review and approve".
 *
 * The first time the check runs, on a home that never had a registry, what is already in `$MOLLY_HOME` is adopted as approved
 * (`adopted`): Molly cannot tell whether it changed before this check existed. That is written down twice, as `adoptedAt` in
 * the registry and as the file `extensions/adopted`. From then on an extension with no entry is `new`, and a registry that is
 * gone or cannot be read does not open the adoption again: nothing is approved until the user reviews each item (`registry`).
 *
 * A skill is a unit by the name of its entry in `$MOLLY_HOME/skills` as it is on disk: the folder `foo`, or the file `foo.md`
 * (a different unit), or `SKILL.md` at the top. `skillUnit` is the one function that maps a path to it, for the digest and for
 * the gate on what loads.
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

export interface FileEntry {
  readonly path: string
  readonly bytes: Uint8Array | string
}

/** The digest of files, whatever order they are given in. Content only: no time, no mode. */
export function treeDigest(files: Iterable<FileEntry>): Tree {
  const parts = new Map<string, string>()
  for (const file of files) parts.set(normalize(file.path), sha(file.bytes))
  const result = fromEntries(parts)
  return { digest: seal(result), parts: result }
}

const SKIP = new Set([".DS_Store", ".git", "node_modules"])
const MAX_ENTRIES = 5000
const MAX_BYTES = 64 * 1024 * 1024
const MAX_DEPTH = 12
const TRUNCATED = "(more files than Molly reads)"

/** Why an extension's content cannot be pinned, or why it is held. */
export type Reason = MollyExtensions.IntegrityReason

/** Reasons that leave nothing to approve: the page offers no approval for them. */
export const UNAPPROVABLE: readonly Reason[] = ["link", "path", "keyUnavailable"]

/** What the first segment under `$MOLLY_HOME/skills` is: the unit a skill is approved as (see the header). */
export const skillUnit = (relative: string): string => relative.split(/[\\/]/)[0] ?? ""

export type Walked = { readonly files: FileEntry[] } | { readonly blocked: Reason }

/**
 * The files under a folder. A link inside the folder is followed to its content (cycles stop the walk), and a link that
 * leaves the folder, dangles or loops blocks it (`link`), as do two files with one name once normalized (`path`). Past the
 * limits the walk stops and says so in one more entry, so a folder that outgrows them has a different digest and is not
 * silently half-checked. `undefined` when it cannot be read.
 */
export function readTree(directory: string): Walked | undefined {
  let root: string
  try {
    root = realpathSync(directory)
  } catch {
    return undefined
  }
  const files: FileEntry[] = []
  const names = new Set<string>()
  let total = 0
  let stopped = false
  let blocked: Reason | undefined
  const inside = (target: string) => target === root || target.startsWith(root + path.sep)
  const add = (relative: string, entry: FileEntry) => {
    const key = normalize(relative)
    if (names.has(key)) blocked ??= "path"
    names.add(key)
    files.push(entry)
  }
  const visit = (current: string, real: string, prefix: string, depth: number, ancestors: readonly string[]): boolean => {
    let listing: string[]
    try {
      listing = readdirSync(current)
    } catch {
      return false
    }
    for (const name of listing) {
      if (blocked) return true
      if (SKIP.has(name)) continue
      if (files.length >= MAX_ENTRIES || depth > MAX_DEPTH) {
        stopped = true
        continue
      }
      const relative = prefix ? `${prefix}/${name}` : name
      const full = path.join(current, name)
      let info
      let target = path.join(real, name)
      try {
        info = lstatSync(full)
        if (info.isSymbolicLink()) {
          target = realpathSync(full)
          if (!inside(target)) {
            blocked = "link"
            return true
          }
          info = statSync(full)
        }
      } catch {
        // dangling, a loop the system cuts off, or gone since the listing
        blocked ??= "link"
        return true
      }
      if (info.isDirectory()) {
        if (ancestors.includes(target)) {
          blocked = "link"
          return true
        }
        if (!visit(full, target, relative, depth + 1, [...ancestors, target])) stopped = true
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
        add(relative, { path: relative, bytes: readFileSync(full) })
        total += info.size
      } catch {
        stopped = true
      }
    }
    return true
  }
  if (!visit(directory, root, "", 0, [root])) return undefined
  if (blocked) return { blocked }
  if (stopped) files.push({ path: TRUNCATED, bytes: String(files.length) })
  return { files }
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

/** A short name of a key, to tell whether the approvals were made with the key that is there now. It is not the key. */
export const keyId = (key: Buffer) => createHash("sha256").update("molly.digest.key\0").update(key).digest("hex").slice(0, 16)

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
  /** Why its content cannot be pinned. Such an item is never approved, so it never loads. */
  readonly blocked?: Reason
  /** A server: the name of the key its fingerprints were made with. */
  readonly keyId?: string
}

export const itemKey = (kind: Kind, id: string) => `${kind}:${id}`

/** What an item that cannot be pinned stands for in the digest: nothing a reader could take for content. */
const unpinned = (reason: Reason): Tree => ({ digest: seal({ unpinned: reason }), parts: {} })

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
    const unit = skillUnit(name)
    if (only !== undefined && only !== unit) continue
    const full = path.join(root, name)
    let info
    try {
      info = lstatSync(full)
      // The import writes plain folders and files; a link here is something put there by hand, and it leaves the folder.
      if (info.isSymbolicLink()) {
        const target = statSync(full)
        if (target.isDirectory() || (target.isFile() && name.endsWith(".md"))) out.push({ kind: "skill", id: unit, tree: unpinned("link"), blocked: "link" })
        continue
      }
    } catch {
      continue
    }
    if (info.isDirectory()) {
      const walked = readTree(full)
      if (!walked) continue
      out.push("blocked" in walked ? { kind: "skill", id: unit, tree: unpinned(walked.blocked), blocked: walked.blocked } : { kind: "skill", id: unit, tree: treeDigest(walked.files) })
    } else if (info.isFile() && name.endsWith(".md")) {
      // A file `<id>.md` in the folder is a skill too (the skill scan reads it); it is its own unit, apart from a folder `<id>`.
      try {
        out.push({ kind: "skill", id: unit, tree: treeDigest([{ path: name, bytes: readFileSync(full) }]) })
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
  let key: Buffer | undefined
  try {
    key = digestKey()
  } catch {
    // The key can be neither read nor made: no server can be pinned, so none is approved (and none connects).
    key = undefined
  }
  for (const [name, config] of Object.entries(store.servers)) {
    if (only !== undefined && only !== name) continue
    out.push(
      key
        ? { kind: "mcp", id: name, tree: mcpDigest(config, key), config, keyId: keyId(key) }
        : { kind: "mcp", id: name, tree: unpinned("keyUnavailable"), config, blocked: "keyUnavailable" },
    )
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
  /** A server: the name of the key the fingerprints were made with (see `keyId`). */
  readonly keyId?: string
}

type Registry =
  | { readonly state: "ok"; readonly items: Readonly<Record<string, Approved>>; readonly adoptedAt: number | undefined }
  | { readonly state: "absent" }
  | { readonly state: "damaged" }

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
    const head = typeof parsed === "object" && parsed !== null ? (parsed as { items?: unknown; adoptedAt?: unknown }) : undefined
    const raw = head?.items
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
        ...(typeof entry.keyId === "string" ? { keyId: entry.keyId } : {}),
      }
    }
    return { state: "ok", items, adoptedAt: typeof head?.adoptedAt === "number" ? head.adoptedAt : undefined }
  } catch {
    return { state: "damaged" }
  }
}

function writeRegistry(items: Readonly<Record<string, Approved>>, adoptedAt: number): void {
  const sorted = Object.fromEntries(Object.entries(items).toSorted(([a], [b]) => byBytes(a, b)))
  writeFileAtomic(registryFile(), `${JSON.stringify({ version: 1, adoptedAt, items: sorted }, null, 2)}\n`)
}

const approvedOf = (item: Item, how: How, source: string | undefined, at: number): Approved => ({
  digest: item.tree.digest,
  approvedAt: at,
  how,
  ...(source ? { source } : {}),
  parts: item.tree.parts,
  ...(item.keyId ? { keyId: item.keyId } : {}),
})

/**
 * The file that says the first adoption happened. It sits beside the registry on purpose: a registry that is deleted or
 * replaced does not take the record of the adoption with it, so the adoption cannot be made to run twice.
 */
const adoptedFile = () => path.join(MollyHome.extensions(), "adopted")

/**
 * Only a file that is not there says the adoption did not happen. Any other failure (a permission, a stat that cannot run)
 * leaves it unknown, and unknown counts as done: nothing is adopted on a guess.
 */
function wasAdopted(): boolean {
  try {
    statSync(adoptedFile())
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code !== "ENOENT"
  }
}

/** Adopts what is in `$MOLLY_HOME` as approved, once, on a home that never had a registry. `undefined` when it cannot be written. */
function adopt(): { readonly items: Readonly<Record<string, Approved>>; readonly adoptedAt: number } | undefined {
  // The key is made now too, so a scan of Claude's files (which shows a server's short digest) never has to write.
  try {
    digestKey()
  } catch {
    // not writable: the registry below fails the same way and nothing is adopted
  }
  const now = Date.now()
  const items = Object.fromEntries(
    inspect()
      .filter((item) => !item.blocked)
      .map((item) => [itemKey(item.kind, item.id), approvedOf(item, "adopted", undefined, now)]),
  )
  try {
    writeRegistry(items, now)
  } catch {
    // Not writable: nothing is adopted either, and the next check tries again.
    return undefined
  }
  try {
    writeFileAtomic(adoptedFile(), `${now}\n`)
  } catch {
    // The registry says it too (`adoptedAt`).
  }
  return { items, adoptedAt: now }
}

interface Standing {
  readonly items: Readonly<Record<string, Approved>>
  readonly adoptedAt: number | undefined
  /** Set when the registry cannot be trusted to say what is approved: every item is then `new` until it is reviewed. */
  readonly problem?: "registry"
}

/**
 * The approvals as they stand. On a home that never had a registry, what is in `$MOLLY_HOME` is adopted and the file is
 * written, so from then on a thing that turns up is `new`. A registry that cannot be read approves nothing, and so does a
 * missing one once the adoption happened: neither is adopted over.
 */
function standing(): Standing {
  const registry = readRegistry()
  if (registry.state === "ok") return { items: registry.items, adoptedAt: registry.adoptedAt }
  if (registry.state === "damaged" || wasAdopted()) return { items: {}, adoptedAt: undefined, problem: "registry" }
  const adopted = adopt()
  return adopted ?? { items: {}, adoptedAt: undefined }
}

export interface Checked {
  readonly item: Item
  readonly state: State
  readonly approved?: Approved
  /** Why it is held, when `state` alone does not say. */
  readonly reason?: Reason
}

/** Every extension (or those of `kinds`) with the state it is in against what was approved. */
export function check(kinds: readonly Kind[] = KINDS, id?: string): Checked[] {
  const registered = standing()
  return inspect(kinds, id).map((item): Checked => {
    if (item.blocked) return { item, state: "new", reason: item.blocked }
    const approved = registered.items[itemKey(item.kind, item.id)]
    if (!approved) return registered.problem ? { item, state: "new", reason: registered.problem } : { item, state: "new" }
    if (approved.digest === item.tree.digest) return { item, state: "approved", approved }
    // A server whose approval was made with another key differs for that reason alone.
    if (item.kind === "mcp" && item.keyId && approved.keyId !== undefined && approved.keyId !== item.keyId) return { item, state: "changed", approved, reason: "keyChanged" }
    return { item, state: "changed", approved }
  })
}

/**
 * Records the extension as it is now as approved. For an import the user confirmed, a server saved on the page, and
 * "Review and approve". A registry that cannot be read is moved aside first (the user is approving something right now),
 * and only this one extension goes into the new one: the others stay unapproved. Nothing is written when there is no such
 * extension, when its content cannot be pinned, or when `expect` is not its digest.
 */
export function approve(
  kind: Kind,
  id: string,
  how: How,
  source?: string,
  /** The digest the user was shown. When the content is different by now nothing is written (`stale`). */
  expect?: string,
): { readonly ok: true; readonly digest: string } | { readonly ok: false; readonly reason: "missing" | "stale" | "blocked" } {
  const current = inspect([kind], id)[0]
  if (!current) return { ok: false, reason: "missing" }
  if (current.blocked) return { ok: false, reason: "blocked" }
  if (expect !== undefined && current.tree.digest !== expect) return { ok: false, reason: "stale" }
  const now = Date.now()
  let base: { readonly items: Readonly<Record<string, Approved>>; readonly adoptedAt: number | undefined }
  if (readRegistry().state === "damaged") {
    try {
      renameSync(registryFile(), `${registryFile()}.broken-${Date.now()}`)
    } catch {
      // writing below replaces it
    }
    // Nothing else is carried over, and nothing is adopted: the others stay unapproved until each is reviewed.
    base = { items: {}, adoptedAt: undefined }
  } else {
    base = standing()
  }
  writeRegistry({ ...base.items, [itemKey(kind, id)]: approvedOf(current, how, source, now) }, base.adoptedAt ?? now)
  try {
    writeFileAtomic(adoptedFile(), `${base.adoptedAt ?? now}\n`)
  } catch {
    // the registry says it too
  }
  return { ok: true, digest: current.tree.digest }
}

/**
 * Why an extension that was just written could not be approved with it (`link`, `path`, `keyUnavailable`), or `undefined`
 * when its content can be pinned. For the places that write and approve in one step and must say so when the second part
 * did not happen.
 */
export function heldReason(kind: Kind, id: string): "link" | "path" | "keyUnavailable" | undefined {
  const reason = inspect([kind], id)[0]?.blocked
  return reason && UNAPPROVABLE.includes(reason) ? (reason as "link" | "path" | "keyUnavailable") : undefined
}

/** Drops an approval, for an extension that was removed. */
export function forget(kind: Kind, id: string): void {
  const registry = readRegistry()
  if (registry.state !== "ok" || !(itemKey(kind, id) in registry.items)) return
  const { [itemKey(kind, id)]: _gone, ...rest } = registry.items
  writeRegistry(rest, registry.adoptedAt ?? Date.now())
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
