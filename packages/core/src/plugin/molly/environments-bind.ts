export * as EnvironmentsBind from "./environments-bind.js"

import { execFileSync } from "node:child_process"
import { statSync } from "node:fs"
import path from "node:path"
import { canonical, isWithin } from "@opencode/plugin-molly-sandbox/paths"
import type { MollyEnvironments } from "@opencode/schema/molly-environments"

const MAX_FOLDERS = 16

/** The shared git directory of the repository `dir` belongs to, as a real path, or nothing when it is not in one. */
export function commonDir(dir: string): string | undefined {
  try {
    const out = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    })
    const first = out.split("\n").find(Boolean)

    return first ? canonical(first) : undefined
  } catch {
    return undefined
  }
}

/** The top of the working tree `dir` is in, as a real path, or nothing when it is in none. */
export function topLevel(dir: string): string | undefined {
  try {
    const out = execFileSync("git", ["rev-parse", "--path-format=absolute", "--show-toplevel"], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 5000,
    })
    const first = out.split("\n").find(Boolean)

    return first ? canonical(first) : undefined
  } catch {
    return undefined
  }
}

export type Checked = { readonly ok: true; readonly folders: string[] } | { readonly ok: false; readonly message: string }

/**
 * Which of `folders` a session of `environment` may be bound to: each must be a directory that is one of the
 * environment's own folders (the main folder, an additional one) or a worktree of the same repository as one of them.
 * The place a worktree was made is not what is checked (the server keeps those in its own data directory): what is
 * checked is that git itself says it is the top of a working tree that shares its repository with the top of a folder
 * the user listed.
 */
export function check(
  environment: Pick<MollyEnvironments.Environment, "name" | "target">,
  folders: readonly string[],
  git: (dir: string) => string | undefined = commonDir,
  top: (dir: string) => string | undefined = topLevel,
): Checked {
  if (folders.length > MAX_FOLDERS) return { ok: false, message: `At most ${MAX_FOLDERS} folders can be bound to a session.` }

  const listed = [environment.target.cwd, ...environment.target.additionalFolders].map(canonical)
  // Only a folder that is itself the top of a working tree stands for its repository: a folder inside a monorepo is not an
  // invitation to every worktree of the whole repository.
  const repositories = new Set(listed.filter((dir) => top(dir) === dir).map(git).filter((dir): dir is string => dir !== undefined))
  const accepted: string[] = []

  for (const folder of folders) {
    if (!path.isAbsolute(folder)) return { ok: false, message: `${folder} is not an absolute path.` }

    const real = canonical(folder)

    try {
      if (!statSync(real).isDirectory()) return { ok: false, message: `${folder} is not a directory.` }
    } catch {
      return { ok: false, message: `${folder} does not exist.` }
    }

    const own = listed.includes(real)
    const repository = git(real)

    if (!own && !(repository !== undefined && repositories.has(repository) && top(real) === real))
      return { ok: false, message: `${folder} is not a folder of the environment "${environment.name}", nor a worktree of one.` }

    if (!accepted.includes(real)) accepted.push(real)
  }

  return { ok: true, folders: accepted }
}

/**
 * Whether every resource of an `external_directory` request (`<dir>/*`, a directory, or a path) lies inside one of the
 * recorded folders. A request with no resource is not "inside": it asks about nothing the folders can answer for.
 */
export function inside(resources: readonly string[], folders: readonly string[]): boolean {
  if (resources.length === 0 || folders.length === 0) return false

  return resources.every((resource) => {
    const dir = canonical(resource.replace(/[\\/]?\*+$/, "") || "/")

    return folders.some((folder) => isWithin(dir, folder))
  })
}

/**
 * Whether a shell request (a command line, or the `opencode api <method> <path>` a Code Mode fetch asks as) looks like it
 * would reach the RPC of this plugin. **This is a text heuristic, not a boundary**: it reads the text with quoting, `%xx`
 * escapes and a trailing slash undone and looks for the endpoint's path (any host, any flags), or the operation name
 * `rpc.call` next to the plugin's id beside the `opencode` command, and it cannot see through a program that builds the path
 * at run time. It only turns a plain attempt into a refusal with a reason. What actually keeps an agent from changing the
 * folders it may write to is, in this plugin, that `bind` gives folders only to a session that does not exist yet and a
 * binding is written once, and that no closed place (system folders, `~/Library`, `~/.ssh`, ...) can be listed at all; and,
 * for the server's API as a whole, the boundary of the API-boundary work (a secret the agent cannot read, no route to the
 * port), which this branch's merge waits for.
 */
export function reachesApi(resource: string): boolean {
  const texts = [resource]

  try {
    texts.push(decodeURIComponent(resource))
  } catch {}

  return texts.some((text) => {
    const plain = text.replace(/\\\r?\n/g, " ").replace(/["'`\\]/g, " ").replace(/\/{2,}/g, "/").toLowerCase()

    return (
      /\/api\/rpc\/molly\.environments\/[a-z]/.test(plain) ||
      (/\bopencode\b/.test(plain) && /\brpc\.call\b/.test(plain) && plain.includes("molly.environments"))
    )
  })
}

/** The file tools that only read: nothing they do in a folder writes there. */
export const READ_TOOLS: ReadonlySet<string> = new Set(["read", "grep", "glob", "list"])

/**
 * Whether the plugin's permission hook lets a request through without asking: an `ask` for `external_directory` that a
 * read-only file tool made, for paths all inside the session's recorded folders, and that no rule of the user's own asks
 * about. Never a `deny`; never an edit, a `cd` or a directory named by a command.
 */
export function relaxes(input: {
  action: string
  effect: "allow" | "ask" | "deny"
  resources: readonly string[]
  tool: string | undefined
  folders: readonly string[]
  /** A rule the user wrote asks about one of these resources. */
  named: boolean
}): boolean {
  if (input.action !== "external_directory" || input.effect !== "ask") return false
  if (input.tool === undefined || !READ_TOOLS.has(input.tool) || input.named) return false

  return inside(input.resources, input.folders)
}
