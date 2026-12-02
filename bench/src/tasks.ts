import { existsSync, readFileSync, readdirSync } from "node:fs"
import { join, resolve } from "node:path"
import { CATEGORIES, type LoadedTask, type Task } from "./types"

export const TASKS_DIR = resolve(import.meta.dir, "../tasks")

const ID = /^[a-z0-9][a-z0-9-]*$/
const SHA = /^[0-9a-f]{7,40}$/

/** Returns a list of problems; an empty list means the task definition is well formed. */
export function validateTask(raw: unknown, dirName?: string): string[] {
  const errors: string[] = []
  const t = raw as Partial<Task> | null
  if (!t || typeof t !== "object") return ["task.json is not an object"]
  const need = (cond: boolean, message: string) => {
    if (!cond) errors.push(message)
  }
  need(typeof t.id === "string" && ID.test(t.id), "id must be lowercase letters, digits and hyphens")
  need(dirName === undefined || t.id === dirName, `id "${t.id}" must equal the directory name "${dirName}"`)
  need(typeof t.title === "string" && t.title.length > 0, "title is required")
  need(CATEGORIES.includes(t.category as never), `category must be one of ${CATEGORIES.join(", ")}`)
  need(t.lang === "go" || t.lang === "dart" || t.lang === "ts", "lang must be go, dart or ts")
  need(typeof t.repo === "string" && t.repo.length > 0, "repo is required")
  need(
    t.setup === undefined || (Array.isArray(t.setup) && t.setup.every((c) => typeof c === "string" && c.length > 0)),
    "setup must be an array of command strings",
  )
  need(typeof t.base === "string" && SHA.test(t.base), "base must be a commit hash")
  need(t.fix === undefined || (typeof t.fix === "string" && SHA.test(t.fix)), "fix must be a commit hash")
  need(
    t.timeoutSec === undefined || (typeof t.timeoutSec === "number" && t.timeoutSec > 0),
    "timeoutSec must be a positive number",
  )
  const c = t.check as Task["check"] | undefined
  if (!c || typeof c !== "object") {
    errors.push("check is required")
  } else if (c.type === "command") {
    need(typeof c.run === "string" && c.run.length > 0, "check.run is required")
    need(
      c.cwd === undefined || (typeof c.cwd === "string" && !c.cwd.startsWith("/") && !c.cwd.split("/").includes("..")),
      "check.cwd must be a relative path without ..",
    )
    need(c.timeoutSec === undefined || (typeof c.timeoutSec === "number" && c.timeoutSec > 0), "check.timeoutSec must be a positive number")
    if (c.overlay !== undefined) {
      need(typeof t.fix === "string", "check.overlay needs task.fix")
      need(
        Array.isArray(c.overlay) &&
          c.overlay.every(
            (f) => !!f && typeof f.path === "string" && !f.path.startsWith("/") && !f.path.includes("..") && /^[0-9a-f]{64}$/.test(f.sha256),
          ),
        "check.overlay entries need a relative path and a 64-hex sha256",
      )
    }
  } else if (c.type === "answer") {
    need(Array.isArray(c.all) && c.all.length > 0 && c.all.every((r) => typeof r === "string"), "check.all needs at least one regex")
    need(c.none === undefined || (Array.isArray(c.none) && c.none.every((r) => typeof r === "string")), "check.none must be an array of regex strings")
    for (const r of [...(c.all ?? []), ...(Array.isArray(c.none) ? c.none : [])].filter((r): r is string => typeof r === "string")) {
      try {
        new RegExp(r, "i")
      } catch {
        errors.push(`invalid regex: ${r}`)
      }
    }
  } else {
    errors.push('check.type must be "command" or "answer"')
  }
  need(
    t.submodules === undefined ||
      Object.values(t.submodules).every((s) => typeof s?.repo === "string"),
    "every submodule needs a repo path",
  )
  return errors
}

export function loadTask(dir: string): LoadedTask {
  const name = dir.split("/").pop()!
  const file = join(dir, "task.json")
  const promptFile = join(dir, "prompt.md")
  if (!existsSync(file)) throw new Error(`${name}: task.json is missing`)
  if (!existsSync(promptFile)) throw new Error(`${name}: prompt.md is missing`)
  const raw = JSON.parse(readFileSync(file, "utf8"))
  const errors = validateTask(raw, name)
  if (errors.length) throw new Error(`${name}: ${errors.join("; ")}`)
  const prompt = readFileSync(promptFile, "utf8").trim()
  if (!prompt) throw new Error(`${name}: prompt.md is empty`)
  if (/^TODO\b/.test(prompt)) throw new Error(`${name}: prompt.md is still the scaffold stub`)
  return { ...(raw as Task), prompt, dir }
}

export function loadAllTasks(tasksDir = TASKS_DIR): LoadedTask[] {
  if (!existsSync(tasksDir)) return []
  return readdirSync(tasksDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => loadTask(join(tasksDir, e.name)))
    .sort((a, b) => a.id.localeCompare(b.id))
}

/** `all`, comma separated ids, or glob-ish `prefix*` patterns. */
export function selectTasks(tasks: LoadedTask[], selector: string | undefined): LoadedTask[] {
  if (!selector || selector === "all") return tasks
  const patterns = selector.split(",").map((s) => s.trim()).filter(Boolean)
  const matches = (id: string, p: string) => (p.endsWith("*") ? id.startsWith(p.slice(0, -1)) : id === p)
  for (const p of patterns) {
    if (!tasks.some((t) => matches(t.id, p))) throw new Error(`no task matches "${p}"`)
  }
  return tasks.filter((t) => patterns.some((p) => matches(t.id, p)))
}
