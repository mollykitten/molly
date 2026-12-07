export * as PreviewConfig from "./preview-config.js"

import { createHash } from "node:crypto"
import { lstatSync, readFileSync, realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import type { MollyPreview } from "@opencode/schema/molly-preview"

export type Problem = MollyPreview.Problem

/** The launch files, in the order they are read. `.molly` wins a name both have. */
export const FILES = [
  { source: "molly", file: path.join(".molly", "launch.json") },
  { source: "claude", file: path.join(".claude", "launch.json") },
] as const satisfies readonly { readonly source: MollyPreview.Source; readonly file: string }[]

const MAX_BYTES = 64 * 1024
const MAX_CONFIGS = 20
const MAX_ARGS = 50
const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/
/** Ports below 1024 need privileges and the ones here are services of the machine, never a dev server. */
const MIN_PORT = 1024
/** The only keys Molly runs. Others are listed in the problems and ignored, never guessed at. */
const KNOWN = new Set(["name", "runtimeExecutable", "runtimeArgs", "port"])

export interface Entry {
  readonly name: string
  readonly executable: string
  readonly args: readonly string[]
  readonly port: number
  readonly source: MollyPreview.Source
}

export interface Loaded {
  readonly files: readonly { readonly source: MollyPreview.Source; readonly path: string }[]
  readonly entries: readonly Entry[]
  readonly problems: readonly Problem[]
}

/** One shell word, single-quoted: nothing in it is expanded or split. */
export const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

/** The command line Molly runs for an entry, and the one the approval card shows. */
export const commandOf = (entry: Pick<Entry, "executable" | "args">) =>
  [entry.executable, ...entry.args].map(quote).join(" ")

/** The problem in English, for the agent's `preview.list`. The window words the same codes in its own language. */
export function describe(problem: Problem): string {
  const file = problem.file ?? "launch.json"
  const name = problem.name ?? "?"
  const detail = problem.detail ?? ""
  switch (problem.code) {
    case "home":
      return "The project folder is your home folder, so Molly reads no launch file there."
    case "folder-link":
      return `${detail} is a symbolic link, so Molly does not read ${file}.`
    case "unreadable":
      return `Molly cannot read ${file}.`
    case "link":
      return `${file} is a symbolic link, so Molly does not read it.`
    case "not-file":
      return `${file} is not a file.`
    case "too-large":
      return `${file} is larger than ${detail} KB.`
    case "not-json":
      return `${file} is not valid JSON.`
    case "no-list":
      return `${file} has no "configurations" list.`
    case "too-many":
      return `${file} has more than ${detail} configurations. Molly ignores the rest.`
    case "not-object":
      return `${file}: a configuration is not an object.`
    case "bad-name":
      return `${file}: a name uses letters, digits, - _ and . (up to 64 characters).`
    case "twice":
      return `${file}: "${name}" appears twice. Molly keeps the first.`
    case "bad-executable":
      return `${file}: "${name}" needs a runtimeExecutable (one line, no control characters).`
    case "bad-args":
      return `${file}: "${name}" needs runtimeArgs as a list of up to ${detail} one-line strings.`
    case "bad-port":
      return `${file}: "${name}" needs a port in the range ${detail}.`
    case "unsupported":
      return `${file}: "${name}" has ${detail}. Molly does not support those and ignores them.`
    case "shadowed":
      return `${file}: "${name}" is also in .molly/launch.json, which wins. Molly ignores this one.`
    case "server-port":
      return "That port belongs to the Molly server."
  }
}

/** `http://localhost:<port>`: built here from the port, never taken from a file or from the agent. */
export const urlOf = (port: number) => `http://localhost:${port}`

/** What the approval is pinned to: every configuration, by name, with its source, command and port. */
export function fingerprint(entries: readonly Entry[]): string {
  const canonical = entries
    .map((entry) => ({
      source: entry.source,
      name: entry.name,
      executable: entry.executable,
      args: entry.args,
      port: entry.port,
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name) || a.source.localeCompare(b.source))
  return createHash("sha256").update(JSON.stringify(canonical)).digest("hex")
}

const real = (target: string) => {
  try {
    return realpathSync(target)
  } catch {
    return path.resolve(target)
  }
}

/**
 * Whether `directory` is the account's home. A launch file there would be `~/.claude/launch.json`, which Molly never
 * reads (`~/.claude` is only reached through the import). The passwd entry is the one `$HOME` cannot move; the others cover
 * a process whose passwd entry cannot be read.
 */
export function isHome(directory: string, extra: readonly string[] = []): boolean {
  const homes = new Set<string>(extra)
  try {
    homes.add(os.userInfo().homedir)
  } catch {
    // the sources below
  }
  for (const read of [() => os.homedir(), () => process.env.HOME]) {
    try {
      const home = read()
      if (home) homes.add(home)
    } catch {
      // the next source
    }
  }
  const target = real(directory)
  return [...homes].some((home) => real(home) === target)
}

type Read = { readonly text: string } | { readonly absent: true } | { readonly problem: Problem }

/** A file read without following a link: a launch file that is a symlink is refused, whatever it points at. */
function read(file: string, label: string): Read {
  // The folder that holds the file counts too: `.claude` pointing elsewhere would read a file outside the project.
  try {
    const parent = lstatSync(path.dirname(file))
    if (parent.isSymbolicLink())
      return { problem: { code: "folder-link", file: label, detail: path.basename(path.dirname(file)) } }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { absent: true }
    return { problem: { code: "unreadable", file: label } }
  }
  let stat
  try {
    stat = lstatSync(file)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT"
      ? { absent: true }
      : { problem: { code: "unreadable", file: label } }
  }
  if (stat.isSymbolicLink()) return { problem: { code: "link", file: label } }
  if (!stat.isFile()) return { problem: { code: "not-file", file: label } }
  if (stat.size > MAX_BYTES) return { problem: { code: "too-large", file: label, detail: String(MAX_BYTES / 1024) } }
  try {
    return { text: readFileSync(file, "utf8") }
  } catch {
    return { problem: { code: "unreadable", file: label } }
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
/**
 * What an approval card could not show honestly: control characters (a line break would draw a second "command"), and the
 * characters that reorder or hide text (bidi marks and overrides, zero-width marks, line and paragraph separators). A tab
 * is fine.
 */
const UNSAFE: readonly (readonly [number, number])[] = [
  [0x00, 0x08],
  [0x0a, 0x1f],
  [0x7f, 0x9f],
  [0x061c, 0x061c],
  [0x200b, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x2069],
  [0xfeff, 0xfeff],
]
/** A string the card shows as it is. */
export const clean = (value: string) => {
  for (const char of value) {
    const code = char.codePointAt(0)!
    if (UNSAFE.some(([low, high]) => code >= low && code <= high)) return false
  }
  return true
}
const plain = (value: string) => value.length > 0 && clean(value)

function parse(text: string, source: MollyPreview.Source, label: string): { entries: Entry[]; problems: Problem[] } {
  const problems: Problem[] = []
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return { entries: [], problems: [{ code: "not-json", file: label }] }
  }
  const list = isRecord(data) ? data.configurations : undefined
  if (!Array.isArray(list)) return { entries: [], problems: [{ code: "no-list", file: label }] }
  if (list.length > MAX_CONFIGS) problems.push({ code: "too-many", file: label, detail: String(MAX_CONFIGS) })
  const entries: Entry[] = []
  const seen = new Set<string>()
  for (const item of list.slice(0, MAX_CONFIGS)) {
    if (!isRecord(item)) {
      problems.push({ code: "not-object", file: label })
      continue
    }
    const name = item.name
    if (typeof name !== "string" || !NAME.test(name)) {
      problems.push({ code: "bad-name", file: label })
      continue
    }
    const fail = (code: MollyPreview.ProblemCode, detail?: string) =>
      problems.push({ code, file: label, name, ...(detail !== undefined ? { detail } : {}) })
    if (seen.has(name)) {
      fail("twice")
      continue
    }
    seen.add(name)
    const executable = item.runtimeExecutable
    if (typeof executable !== "string" || !plain(executable) || executable.length > 200) {
      fail("bad-executable")
      continue
    }
    const args = item.runtimeArgs ?? []
    if (
      !Array.isArray(args) ||
      args.length > MAX_ARGS ||
      args.some((arg) => typeof arg !== "string" || !clean(arg) || arg.length > 500)
    ) {
      fail("bad-args", String(MAX_ARGS))
      continue
    }
    const port = item.port
    if (typeof port !== "number" || !Number.isInteger(port) || port < MIN_PORT || port > 65_535) {
      fail("bad-port", `${MIN_PORT}–65535`)
      continue
    }
    const ignored = Object.keys(item).filter((key) => !KNOWN.has(key))
    if (ignored.length > 0) fail("unsupported", ignored.map((key) => `"${key}"`).join(", "))
    entries.push({ name, executable, args: args as string[], port, source })
  }
  return { entries, problems }
}

/**
 * The launch files of a project folder. Only `<root>/.molly/launch.json` and `<root>/.claude/launch.json` are read, not
 * followed through links and not looked for in a parent, and not at all when `root` is the account's home.
 */
export function load(root: string, extraHomes: readonly string[] = []): Loaded {
  if (isHome(root, extraHomes))
    return {
      files: [],
      entries: [],
      problems: [{ code: "home" }],
    }
  const files: { source: MollyPreview.Source; path: string }[] = []
  const entries = new Map<string, Entry>()
  const problems: Problem[] = []
  for (const { source, file } of FILES) {
    const full = path.join(root, file)
    const result = read(full, file)
    if ("absent" in result) continue
    files.push({ source, path: full })
    if ("problem" in result) {
      problems.push(result.problem)
      continue
    }
    const parsed = parse(result.text, source, file)
    problems.push(...parsed.problems)
    // `.molly` is read first and keeps a name both files have.
    for (const entry of parsed.entries) {
      if (entries.has(entry.name))
        problems.push({ code: "shadowed", file, name: entry.name })
      else entries.set(entry.name, entry)
    }
  }
  return { files, entries: [...entries.values()], problems }
}
