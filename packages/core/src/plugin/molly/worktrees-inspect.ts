export * as WorktreesInspect from "./worktrees-inspect.js"

import { execFileSync } from "node:child_process"
import { statSync } from "node:fs"
import path from "node:path"
import { canonical } from "@opencode/plugin-molly-sandbox/paths"
import type { MollyWorktrees } from "@opencode/schema/molly-worktrees"

const SHOWN = 20

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15_000, maxBuffer: 16 * 1024 * 1024 })

export type Result = { readonly ok: true; readonly value: MollyWorktrees.Inspection } | { readonly ok: false; readonly message: string }

/** `porcelain` of `git status --porcelain=v1 -z --ignored`, split into ignored and changed entries. */
export function parseStatus(text: string): { ignored: string[]; changed: string[] } {
  const ignored: string[] = []
  const changed: string[] = []
  const parts = text.split("\0").filter(Boolean)

  for (let index = 0; index < parts.length; index++) {
    const entry = parts[index]!
    const code = entry.slice(0, 2)
    const file = entry.slice(3)

    // A rename or a copy is followed by the path it came from.
    if (code[0] === "R" || code[0] === "C") index++

    if (code === "!!") ignored.push(file)
    else changed.push(file)
  }

  return { ignored, changed }
}

/**
 * Reads what a linked worktree holds. Only a linked worktree is read (not the repository's own checkout, not a folder
 * that is no repository), so the call lists nothing of places the user did not make a worktree in.
 */
export function inspect(directory: string): Result {
  if (!path.isAbsolute(directory)) return { ok: false, message: `${directory} is not an absolute path.` }

  const real = canonical(directory)

  try {
    if (!statSync(real).isDirectory()) return { ok: false, message: `${directory} is not a directory.` }
  } catch {
    return { ok: false, message: `${directory} does not exist.` }
  }

  try {
    const [gitDir, commonDir] = git(real, "rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir").split("\n").filter(Boolean)

    if (!gitDir || !commonDir || canonical(gitDir) === canonical(commonDir))
      return { ok: false, message: `${directory} is not a linked worktree.` }

    const status = parseStatus(git(real, "status", "--porcelain=v1", "-z", "--ignored", "--untracked-files=all"))
    // `symbolic-ref -q` exits 1 on a detached HEAD: that is an answer, not a failure.
    const head = (() => {
      try {
        return git(real, "symbolic-ref", "--short", "-q", "HEAD").trim()
      } catch {
        return ""
      }
    })()
    // Fails without a commit to count; a worktree with no commit has nothing unmerged either.
    const unmerged = (() => {
      try {
        return Number.parseInt(git(real, "rev-list", "--count", "HEAD", "--not", "--branches", "--remotes").trim(), 10) || 0
      } catch {
        return 0
      }
    })()

    return {
      ok: true,
      value: {
        ...(head ? { branch: head } : {}),
        ignored: status.ignored.slice(0, SHOWN),
        ignoredCount: status.ignored.length,
        changed: status.changed.slice(0, SHOWN),
        changedCount: status.changed.length,
        unmerged,
      },
    }
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) }
  }
}
