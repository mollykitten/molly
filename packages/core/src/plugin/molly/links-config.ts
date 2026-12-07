export * as LinksConfig from "./links-config.js"

import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { Option, Schema } from "effect"
import type { Links } from "@opencode/schema/molly-links"
import { JudgeTrust } from "./judge-trust.js"
import { MollyHome } from "./home.js"
import { LinksInherit } from "./links-inherit.js"

/** Where a project lists the repositories it is linked to. Relative to the project directory. */
export const PROJECT_FILE = ".molly/links.json"
/** The user's reusable groups, in `$MOLLY_HOME/links`. */
export const GROUPS_FILE = "groups.json"
/** The approvals of project files, in `$MOLLY_HOME/links`. Same store as the judge's. */
export const TRUST_FILE = JudgeTrust.FILE

export const MAX_REPOS = 8
/**
 * How many characters of the approval fingerprint `/link trust` asks for. 64 bits would let an agent pad the file until
 * its prefix matches a harmless version the user saw; 16 hex characters is 64 bits of work for it.
 */
export const CODE_LENGTH = 16
const MAX_NAME = 40
const MAX_ROLE = 40
const MAX_REF = 80
const RESERVED = new Set(["files"])

// Everything below reaches the model's prompt, where the text of a file the project ships, or the name of a branch or a
// directory a stranger chose, must stay plain: no newlines, no tags, no quotes. A branch may hold letters, digits and
// `._/-` (ASCII); a role letters and digits of any script, a space and `._/-`; a path anything but a control character,
// a quote, an angle bracket, a backtick or a backslash (names with accents, apostrophes and other scripts are normal).
// A short sentence still fits in a role, but the file is the user's to approve and the role is shown to them first.
const SAFE_REF = /^[A-Za-z0-9._/-]{1,80}$/
const SAFE_ROLE = /^[\p{L}\p{N}._/ -]{1,40}$/u
const SAFE_PATH = /^[^\p{C}"<>`\\]{1,300}$/u

/** Whether a branch name may be shown to the model as it is. */
export const safeBranch = (name: string) => SAFE_REF.test(name)

/**
 * What the brain and scout read once a repo is linked. The list itself (names, paths, roles, branches) comes from the
 * reference instructions, so this stays a rule, not a list. Under 400 characters; a test holds it there.
 */
export const GUIDANCE =
  "Linked repos (see available_references) are read-only context: read and search them freely when a task touches code this repo only calls, such as an API, a protocol or a shared type. Edit only the current repo; an edit in a linked repo asks the user first."

const RawRepo = Schema.Struct({
  path: Schema.String,
  name: Schema.optionalKey(Schema.String),
  role: Schema.optionalKey(Schema.String),
  ref: Schema.optionalKey(Schema.String),
})
const RawProject = Schema.Struct({ repos: Schema.Array(RawRepo) })
const RawGroups = Schema.Struct({ groups: Schema.Record(Schema.String, Schema.Array(RawRepo)) })
const decodeProject = Schema.decodeUnknownOption(Schema.fromJsonString(RawProject))
const decodeGroups = Schema.decodeUnknownOption(Schema.fromJsonString(RawGroups))

/** One repo as written in a file: `path` is absolute, `~/...`, or relative to the project directory. */
export interface Entry {
  readonly path: string
  readonly name: string
  readonly role?: string
  readonly ref?: string
}

export type Parsed = { readonly ok: true; readonly repos: ReadonlyArray<Entry> } | { readonly ok: false; readonly error: string }

/** A name is a reference alias: it is typed after `@`, so it stays one plain word. */
export const validName = (name: string) =>
  name.length > 0 && name.length <= MAX_NAME && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(name) && !RESERVED.has(name.toLowerCase())

const sanitize = (value: string) => value.replace(/[^A-Za-z0-9._-]+/g, "-").replace(/^[^A-Za-z0-9]+/, "").slice(0, MAX_NAME)

function entry(raw: typeof RawRepo.Type, where: string): { readonly ok: true; readonly entry: Entry } | { readonly ok: false; readonly error: string } {
  const written = raw.path.trim()
  if (written === "") return { ok: false, error: `${where}: "path" is empty.` }
  const name = raw.name?.trim() || sanitize(path.basename(written.replace(/[\\/]+$/, "")))
  if (!validName(name))
    return {
      ok: false,
      error: `${where}: "${name}" is not a usable name. Use letters, digits, ".", "_" or "-" (not "files"), at most ${MAX_NAME} characters.`,
    }
  const role = raw.role?.trim()
  const ref = raw.ref?.trim()
  // Both reach the model's prompt, so they stay short and plain.
  if (role !== undefined && !SAFE_ROLE.test(role))
    return { ok: false, error: `${where}: "role" must be at most ${MAX_ROLE} characters of letters, digits, space, ".", "_", "/" or "-".` }
  if (ref !== undefined && !SAFE_REF.test(ref))
    return { ok: false, error: `${where}: "ref" must be at most ${MAX_REF} characters of letters, digits, ".", "_", "/" or "-".` }
  return {
    ok: true,
    entry: { path: written, name, ...(role ? { role } : {}), ...(ref ? { ref } : {}) },
  }
}

/** One repo from a command line, held to the same rules as one read from the file. */
export const make = (raw: { readonly path: string; readonly name?: string; readonly role?: string; readonly ref?: string }) =>
  entry(raw, "/link")

function entries(raws: ReadonlyArray<typeof RawRepo.Type>, label: string): Parsed {
  if (raws.length > MAX_REPOS) return { ok: false, error: `${label} lists more than ${MAX_REPOS} repos.` }
  const repos: Entry[] = []
  for (const [index, raw] of raws.entries()) {
    const made = entry(raw, `${label}: repo ${index + 1}`)
    if (!made.ok) return made
    if (repos.some((item) => item.name === made.entry.name))
      return { ok: false, error: `${label}: the name "${made.entry.name}" is used twice.` }
    repos.push(made.entry)
  }
  return { ok: true, repos }
}

/**
 * The text of `.molly/links.json`. A file that cannot be read is an error, not an empty list: an empty one would let a
 * broken file hide what the project meant to link.
 */
export function parseProject(text: string): Parsed {
  const raw = Option.getOrUndefined(decodeProject(text))
  if (raw === undefined)
    return { ok: false, error: `${PROJECT_FILE} is not valid. Expected {"repos":[{"path":"~/dev/api","name":"api","role":"core","ref":"main"}]}.` }
  return entries(raw.repos, PROJECT_FILE)
}

/** The user's groups, `{ "groups": { "<name>": [ <repo>... ] } }`. Group names follow the same rule as repo names. */
export function parseGroups(text: string): { readonly ok: true; readonly groups: Readonly<Record<string, ReadonlyArray<Entry>>> } | { readonly ok: false; readonly error: string } {
  const raw = Option.getOrUndefined(decodeGroups(text))
  if (raw === undefined)
    return { ok: false, error: `${GROUPS_FILE} is not valid. Expected {"groups":{"acme-kit":[{"path":"~/dev/acme-kit","role":"client"}]}}.` }
  const groups: Record<string, ReadonlyArray<Entry>> = {}
  for (const [name, repos] of Object.entries(raw.groups)) {
    if (!validName(name)) return { ok: false, error: `${GROUPS_FILE}: "${name}" is not a usable group name.` }
    const parsed = entries(repos, `${GROUPS_FILE}: group "${name}"`)
    if (!parsed.ok) return parsed
    groups[name] = parsed.repos
  }
  return { ok: true, groups }
}

export function render(repos: ReadonlyArray<Entry>): string {
  return (
    JSON.stringify(
      {
        repos: repos.map((repo) => ({
          path: repo.path,
          name: repo.name,
          ...(repo.role ? { role: repo.role } : {}),
          ...(repo.ref ? { ref: repo.ref } : {}),
        })),
      },
      null,
      2,
    ) + "\n"
  )
}

export const hash = (text: string) => createHash("sha256").update(text).digest("hex")

/** The text of the file and the real place of each entry, as one value: what an approval is pinned to. */
export const fingerprintOf = (text: string, repos: ReadonlyArray<{ readonly path: string }>) =>
  hash(`${text}\n--\n${repos.map((repo) => repo.path).join("\n")}`)

/** `~/dev/api` for a path under the user's home, so a file shared between machines does not name one user. */
export function tilde(absolute: string, home = os.homedir()): string {
  return absolute === home ? "~" : absolute.startsWith(home + path.sep) ? `~/${path.relative(home, absolute)}` : absolute
}

export function expand(written: string, directory: string, home = os.homedir()): string {
  if (written === "~") return home
  if (written.startsWith("~/")) return path.join(home, written.slice(2))
  return path.isAbsolute(written) ? written : path.resolve(directory, written)
}

/** The branch checked out in a repository, read from `.git` without running git. A detached HEAD reads as its short commit. */
export function branchOf(directory: string): string | undefined {
  try {
    let git = path.join(directory, ".git")
    if (fs.statSync(git).isFile()) {
      const pointer = /^gitdir:\s*(.+)$/m.exec(fs.readFileSync(git, "utf8"))?.[1]?.trim()
      if (!pointer) return undefined
      git = path.resolve(directory, pointer)
    }
    const head = fs.readFileSync(path.join(git, "HEAD"), "utf8").trim()
    const named = /^ref:\s*refs\/heads\/(.+)$/.exec(head)?.[1]
    // The branch name goes into the prompt, and a name can be anything a stranger's clone says: only a plain one is shown.
    if (named) return safeBranch(named) ? named : undefined
    return /^[0-9a-f]{7,}$/i.test(head) ? head.slice(0, 7) : undefined
  } catch {
    return undefined
  }
}

export interface Resolved {
  readonly name: string
  readonly role?: string
  readonly ref?: string
  /** What the file says. */
  readonly written: string
  /** The real directory, or the expanded path when it could not be resolved. */
  readonly path: string
  readonly branch?: string
  readonly state: "ok" | "missing" | "invalid"
  readonly problem?: string
}

// macOS and Windows volumes are case-insensitive by default: `/Users/Me/Repo` and `/users/me/repo` are one directory.
// HFS+ and APFS keep a name in the form it was created with but find it in either Unicode form: `é` as one character
// and as `e` plus an accent are one directory, so both sides are put in one form before they are compared.
const fold = (value: string) =>
  process.platform === "darwin" || process.platform === "win32" ? value.normalize("NFC").toLowerCase() : value

const inside = (root: string, target: string) => {
  const base = fold(root)
  const text = fold(target)
  return text === base || text.startsWith(base.endsWith(path.sep) ? base : base + path.sep)
}

const real = (target: string) => {
  try {
    // `.native` also settles the letter case the volume stores.
    return fs.realpathSync.native(target)
  } catch {
    return undefined
  }
}

/** The real path of a path that may not exist yet: its nearest existing ancestor, resolved, plus the rest. */
export function realish(target: string): string {
  let rest = ""
  let current = path.resolve(target)
  while (true) {
    const found = real(current)
    if (found !== undefined) return rest === "" ? found : path.join(found, rest)
    const parent = path.dirname(current)
    if (parent === current) return path.resolve(target)
    rest = rest === "" ? path.basename(current) : path.join(path.basename(current), rest)
    current = parent
  }
}

/**
 * Checks one entry against the disk. The project itself, its parents, `/` and the home directory are refused: a link
 * that wide would make the whole machine "linked".
 */
export function resolve(item: Entry, input: { readonly directory: string; readonly home?: string }): Resolved {
  const home = input.home ?? os.homedir()
  const expanded = expand(item.path, input.directory, home)
  const base = { name: item.name, ...(item.role ? { role: item.role } : {}), ...(item.ref ? { ref: item.ref } : {}), written: item.path }
  const target = real(expanded)
  if (target === undefined) return { ...base, path: expanded, state: "missing", problem: `${item.path} does not exist.` }
  let directory = false
  try {
    directory = fs.statSync(target).isDirectory()
  } catch {}
  if (!directory) return { ...base, path: target, state: "invalid", problem: `${item.path} is not a directory.` }
  const project = real(input.directory) ?? path.resolve(input.directory)
  const homeReal = real(home) ?? home
  if (target === path.parse(target).root || target === homeReal)
    return { ...base, path: target, state: "invalid", problem: `${item.path} is too wide to link; link one repo.` }
  if (inside(target, project))
    return { ...base, path: target, state: "invalid", problem: `${item.path} is this project or contains it.` }
  if (inside(project, target))
    return { ...base, path: target, state: "invalid", problem: `${item.path} is inside this project; it is already visible.` }
  if (!SAFE_PATH.test(target))
    return { ...base, path: target, state: "invalid", problem: `${item.path} leads to a directory whose name has characters that cannot be shown to the model safely.` }
  const branch = branchOf(target)
  return { ...base, path: target, ...(branch ? { branch } : {}), state: "ok" }
}

export interface Loaded {
  /** `none` when the project has no links file. */
  readonly file: "none" | "ok" | "invalid"
  readonly error?: string
  readonly text?: string
  /**
   * What an approval is pinned to: the text of the file AND where each entry really leads. A relative entry or a symlink
   * repointed after the user approved changes it, and the approval no longer holds.
   */
  readonly fingerprint?: string
  readonly trust: JudgeTrust.State
  readonly repos: ReadonlyArray<Resolved>
  /** Repos that may be used: the file is the user's own (approved) and the directory is fine. */
  readonly active: ReadonlyArray<Resolved>
}

const readText = (file: string): string | undefined => {
  try {
    return fs.readFileSync(file, "utf8")
  } catch {
    return undefined
  }
}

export const trustFile = (env: Record<string, string | undefined> = process.env) => path.join(MollyHome.links(env), TRUST_FILE)

export const readTrust = (env: Record<string, string | undefined> = process.env): JudgeTrust.Projects =>
  JudgeTrust.parse(readText(trustFile(env)))

export const readGroups = (env: Record<string, string | undefined> = process.env) => {
  const text = readText(path.join(MollyHome.links(env), GROUPS_FILE))
  return text === undefined ? ({ ok: true, groups: {} } as const) : parseGroups(text)
}

/**
 * The project's links as they are now. Read from the disk every time: an agent can rewrite the file in the middle of a
 * session, and a changed file is not the one the user approved.
 */
export function load(input: { readonly directory: string; readonly env?: Record<string, string | undefined>; readonly home?: string }): Loaded {
  const env = input.env ?? process.env
  // A sub-session's worktree takes its parent's links, with the parent's approval (`LinksInherit`): one step, never a chain.
  const parent = LinksInherit.parentOf(input.directory, env)
  if (parent !== undefined) return loadOwn({ ...input, directory: parent, env })
  return loadOwn({ ...input, env })
}

function loadOwn(input: { readonly directory: string; readonly env: Record<string, string | undefined>; readonly home?: string }): Loaded {
  const env = input.env
  const text = readText(path.join(input.directory, PROJECT_FILE))
  if (text === undefined) return { file: "none", trust: "trusted", repos: [], active: [] }
  const parsed = parseProject(text)
  if (!parsed.ok) {
    const fingerprint = fingerprintOf(text, [])
    return { file: "invalid", error: parsed.error, text, fingerprint, trust: JudgeTrust.state(readTrust(env), input.directory, fingerprint), repos: [], active: [] }
  }
  const repos = parsed.repos.map((item) => resolve(item, { directory: input.directory, home: input.home }))
  const fingerprint = fingerprintOf(text, repos)
  const trust = JudgeTrust.state(readTrust(env), input.directory, fingerprint)
  return { file: "ok", text, fingerprint, trust, repos, active: trust === "trusted" ? repos.filter((repo) => repo.state === "ok") : [] }
}

/** What the window and `/link status` show: unapproved entries are visible, but marked. */
export function view(loaded: Loaded): Links.State {
  return {
    repos: loaded.repos.map((repo) => ({
      name: repo.name,
      ...(repo.role ? { role: repo.role } : {}),
      path: repo.path,
      ...(repo.branch ? { branch: repo.branch } : {}),
      ...(repo.ref ? { ref: repo.ref } : {}),
      state: repo.state !== "ok" ? repo.state : loaded.trust === "trusted" ? "ok" : "unapproved",
      ...(repo.problem ? { problem: repo.problem } : {}),
    })),
    groups: [],
    ...(loaded.error ? { error: loaded.error } : {}),
  }
}

/** The reference description: what the model reads next to the name and path. */
export function describe(repo: Resolved): string {
  const pinned = repo.ref && repo.branch !== repo.ref ? ` (pinned to ${repo.ref})` : ""
  return `Linked repo ${repo.name}${repo.role ? ` (${repo.role})` : ""} at ${repo.path}, branch ${repo.branch ?? "unknown"}${pinned}. Read-only context.`
}

/**
 * The linked repo a path touches by what it says OR by where it really leads: the check for writes and moves, where an
 * alias (a symlink, `/tmp` for `/private/tmp`, another letter case) must not slip through.
 */
export function touches(repos: ReadonlyArray<Resolved>, target: string, base?: string): Resolved | undefined {
  const stripped = target.replace(/\/\*{1,2}$/, "")
  // A relative resource is relative to the session's directory, which `base` is; without one it cannot be judged.
  if (!path.isAbsolute(stripped) && base === undefined) return undefined
  const lexical = path.resolve(base ?? "/", stripped)
  const actual = realish(lexical)
  return repos.find((repo) => inside(repo.path, lexical) || inside(repo.path, actual))
}

/** Where a path really leads, and whether the path as written is inside a linked repo. For the guard on file tools. */
export function lead(repos: ReadonlyArray<Resolved>, target: string): { readonly written?: Resolved; readonly actual?: Resolved } {
  if (!path.isAbsolute(target)) return {}
  const lexical = path.resolve(target)
  const actual = realish(lexical)
  return {
    written: repos.find((repo) => inside(repo.path, lexical)),
    actual: repos.find((repo) => inside(repo.path, actual)),
  }
}

/** The linked repo that holds a permission resource (a path, or a directory glob such as `/x/y/*`), if any. */
export function owner(repos: ReadonlyArray<Resolved>, resource: string): Resolved | undefined {
  const stripped = resource.replace(/\/\*{1,2}$/, "")
  if (!path.isAbsolute(stripped)) return undefined
  const lexical = path.resolve(stripped)
  // Both the written path and where it really leads must be inside: a symlink in a linked repo does not widen the grant.
  const actual = realish(lexical)
  return repos.find((repo) => inside(repo.path, lexical) && inside(repo.path, actual))
}

/**
 * molly's own data directory (`$MOLLY_HOME`) when a path touches it, by what the path says or by where it really leads.
 * Nothing an agent edits through the file tools may be written there: the user's approvals (linked-repo groups and trust,
 * the judge's profiles and trust, the model profiles' trust), and every setting that decides what a request may cost or
 * which model it goes to (routing and caps, slots, the sandbox config, what molly learned). An approval an agent could
 * forge would approve itself, and a cap it could raise would stop being one.
 *
 * Nothing legitimate writes there through these tools: learn, the board, the judge and the settings pages write through
 * their own plugins, and the bench keeps its working copies in a temporary directory.
 */
export function protectedStore(target: string, base: string, env: Record<string, string | undefined> = process.env): string | undefined {
  const stripped = target.replace(/\/\*{1,2}$/, "")
  const lexical = path.resolve(expand(stripped, base))
  const actual = realish(lexical)
  const home = MollyHome.dir(env)
  const real = realish(home)

  return inside(home, lexical) || inside(real, lexical) || inside(real, actual) ? home : undefined
}
