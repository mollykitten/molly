export * as Home from "./home.js"

import { mkdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"

/** The learned-knowledge tree. Everything molly learns lives under `<MOLLY_HOME>/learned`, nothing elsewhere. */
export type Info = {
  readonly root: string
}

/** `MOLLY_HOME`, defaulting to `~/.molly`. molly never reads or writes the installed OpenCode's directories. */
export function resolve(env: Readonly<Record<string, string | undefined>> = process.env): Info {
  const home = env.MOLLY_HOME?.trim() || path.join(homedir(), ".molly")
  return { root: path.join(path.resolve(home), "learned") }
}

export const skills = (home: Info) => path.join(home.root, "skills")
export const skillFile = (home: Info, name: string) => path.join(skills(home), name, "SKILL.md")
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

export const SKILL_NAME = /^[a-z0-9]+(-[a-z0-9]+)*$/
export const CANDIDATE_ID = /^c_[a-z0-9]+$/
export const ENTRY_ID = /^l_[a-z0-9]+$/

export async function readText(file: string): Promise<string | undefined> {
  return readFile(file, "utf8").catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined
    throw error
  })
}

export async function readJson<T>(file: string, fallback: T): Promise<T> {
  const text = await readText(file)
  if (text === undefined) return fallback
  return JSON.parse(text) as T
}

/** Writes through a temp file in the same directory and renames it into place, so readers never see half a file. */
export async function writeAtomic(file: string, text: string) {
  await mkdir(path.dirname(file), { recursive: true })
  const temp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`
  await writeFile(temp, text)
  await rename(temp, file)
}

export async function removeFile(file: string) {
  await rm(file, { force: true })
  // Drop the skill directory once its last file is gone; rmdir refuses a non-empty one.
  await rmdir(path.dirname(file)).catch(() => undefined)
}
