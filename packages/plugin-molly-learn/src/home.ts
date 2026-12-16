export * as Home from "./home.js"

import { appendFile, mkdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"

/** The learned-knowledge tree. Everything molly learns lives under `<MOLLY_HOME>/learned`, nothing elsewhere. */
export type Info = {
  readonly root: string
}

/** `MOLLY_HOME` was set to something that cannot name one stable directory. The plugin stays off rather than guess. */
export class InvalidHome extends Error {
  constructor(readonly value: string, readonly why: string) {
    super(`MOLLY_HOME=${JSON.stringify(value)} ${why}. Set it to an absolute path (or leave it unset for ~/.molly).`)
  }
}

/** Private to the owner: learned text can quote the user and shapes later prompts. */
export const DIR_MODE = 0o700
export const FILE_MODE = 0o600

/**
 * `MOLLY_HOME`, defaulting to `~/.molly`. A leading `~` is expanded; any other relative value is refused, because it
 * would resolve against whatever directory the server happens to start in and grow a second tree. molly never reads or
 * writes the installed OpenCode's directories.
 */
export function resolve(env: Readonly<Record<string, string | undefined>> = process.env): Info {
  const raw = env.MOLLY_HOME?.trim()
  if (!raw) return { root: path.join(homedir(), ".molly", "learned") }
  if (raw.includes("\0")) throw new InvalidHome(raw, "contains a NUL byte")
  const expanded = raw === "~" ? homedir() : raw.startsWith("~/") ? path.join(homedir(), raw.slice(2)) : raw
  if (expanded.startsWith("~")) throw new InvalidHome(raw, "uses ~user, which is not supported")
  if (!path.isAbsolute(expanded)) throw new InvalidHome(raw, "is not an absolute path")
  const home = path.resolve(expanded)
  if (home === path.parse(home).root) throw new InvalidHome(raw, "is the filesystem root")
  return { root: path.join(home, "learned") }
}

export const skills = (home: Info) => path.join(home.root, "skills")

/** A learned skill: its name and, for a project skill, the slug of the project it belongs to. */
export type Ref = { readonly name: string; readonly project?: string }
export const ref = (value: string | Ref): Ref => (typeof value === "string" ? { name: value } : value)
/** The key of a skill in the state files. A global skill's key is its bare name. */
export const refKey = (value: string | Ref) => {
  const { name, project } = ref(value)
  return project ? `${project}/${name}` : name
}

/** The skill's directory relative to the learned root; an archived skill keeps the same path under `archive/`. */
export function skillDir(value: string | Ref, archived = false) {
  const { name, project } = ref(value)
  const dir = project ? `projects/${project}/skills/${name}` : `skills/${name}`
  return archived ? `archive/${dir}` : dir
}
export const skillTarget = (value: string | Ref, file = "SKILL.md") => `${skillDir(value)}/${file}`
export const skillFile = (home: Info, value: string | Ref) => path.join(home.root, ...skillTarget(value).split("/"))

const SKILL_TARGET = /^(archive\/)?(?:projects\/([a-z0-9-]+)\/)?skills\/([a-z0-9-]+)\/(.+)$/

/** Which skill and file a ledger target is, or undefined for anything else (a fact file). */
export function parseSkillTarget(target: string): { ref: Ref; file: string; archived: boolean } | undefined {
  const match = SKILL_TARGET.exec(target)
  if (!match) return undefined
  const [, archived, project, name, file] = match
  return { ref: project ? { name: name!, project } : { name: name! }, file: file!, archived: archived !== undefined }
}
export const inbox = (home: Info) => path.join(home.root, "inbox")
export const ledger = (home: Info) => path.join(home.root, "ledger.jsonl")
export const blobs = (home: Info) => path.join(home.root, "blobs")
export const snapshots = (home: Info) => path.join(home.root, "snapshots")
export const state = (home: Info, name: string) => path.join(home.root, "state", name)

/** A path relative to the learned root, always with forward slashes; this is how ledger entries name files. */
export const relative = (home: Info, file: string) => path.relative(home.root, file).split(path.sep).join("/")
/** Resolves a ledger target to a file, refusing anything that would land outside the learned root. */
export function absolute(home: Info, target: string): string {
  const file = path.resolve(home.root, ...target.split("/"))
  if (file !== home.root && !file.startsWith(home.root + path.sep)) throw new Error(`Path escapes the learned directory: ${target}`)
  return file
}

/** Facts the user approved: `memory/user.md`, `memory/environment.md` and `memory/projects/<slug>/notes.md`. */
export const memory = (home: Info) => path.join(home.root, "memory")

export const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/
/** A support file of a skill: one level under one of the three folders, so no path can leave the skill's own directory. */
export const SUPPORT_FILE = /^(references|templates|scripts)\/[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/
export const isSupportFile = (file: string) => SUPPORT_FILE.test(file) && !file.includes(".tmp-")
export const PROJECT_SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/
export const CANDIDATE_ID = /^c_[a-z0-9]+$/
export const ENTRY_ID = /^l_[a-z0-9]+$/

export async function readText(file: string): Promise<string | undefined> {
  return readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined
    throw error
  })
}

/** A state file exists but is not valid JSON. The message names the file so the user can fix or delete it. */
export class Corrupt extends Error {
  constructor(readonly file: string) {
    super(`${file} is not valid JSON; fix or delete it.`)
  }
}

/** Reads JSON, returning `fallback` when the file is absent. A file that exists but does not parse throws `Corrupt`. */
export async function readJson<T>(file: string, fallback: T): Promise<T> {
  const text = await readText(file)
  if (text === undefined) return fallback
  try {
    return JSON.parse(text) as T
  } catch {
    throw new Corrupt(file)
  }
}

/** Like `readJson` for files whose loss is harmless (candidates, usage, snapshots): a corrupt one reads as `fallback`. */
export async function readJsonLoose<T>(file: string, fallback: T): Promise<T> {
  return readJson(file, fallback).catch((error) => {
    if (error instanceof Corrupt) return fallback
    throw error
  })
}

/** Creates a directory and any missing parents, owner-only. */
export const ensureDir = (directory: string) => mkdir(directory, { recursive: true, mode: DIR_MODE })

/** Writes through a temp file in the same directory and renames it into place, so readers never see half a file. */
export async function writeAtomic(file: string, text: string) {
  await ensureDir(path.dirname(file))
  const temp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  await writeFile(temp, text, { mode: FILE_MODE })
  await rename(temp, file)
}

/** Appends to a file, creating it owner-only. */
export async function append(file: string, text: string) {
  await ensureDir(path.dirname(file))
  await appendFile(file, text, { mode: FILE_MODE })
}

export async function removeFile(file: string) {
  await rm(file, { force: true })
  // Drop the folders a skill leaves empty (`references/`, then the skill's own); rmdir refuses a non-empty one.
  const parent = path.dirname(file)
  const removed = await rmdir(parent).then(
    () => true,
    () => false,
  )
  if (removed && /^(references|templates|scripts)$/.test(path.basename(parent)))
    await rmdir(path.dirname(parent)).catch(() => undefined)
}
