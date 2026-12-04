export * as WorktreesInspect from "./worktrees-inspect.js"

import { statSync } from "node:fs"
import path from "node:path"
import { canonical, isWithin } from "@opencode/plugin-molly-sandbox/paths"
import type { MollyWorktrees } from "@opencode/schema/molly-worktrees"
import type { AppProcess } from "@opencode/util/process"
import { Duration, Effect } from "effect"
import { ChildProcess } from "effect/process"

const SHOWN = 20

/** Time any one git call may take; the calls run as child processes of the server, never blocking it. */
const TIMEOUT = Duration.seconds(15)

const OUTPUT_LIMIT = 16 * 1024 * 1024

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

/** Whether `real` is a folder inside one of the places the server makes worktrees in (the folder itself is not one). */
export const inManagedRoot = (real: string, roots: readonly string[]) =>
  roots.some((root) => canonical(real) !== canonical(root) && isWithin(canonical(real), canonical(root)))

/**
 * Reads what a linked worktree holds. Only a worktree the server made is read (one inside `managed`, the folders it keeps
 * its worktrees in), and only a linked one: not the repository's own checkout, not a folder that is no repository, so the call
 * lists nothing of places the user did not make a worktree in. The git calls are child processes run through `AppProcess`,
 * each with a time limit, so a slow disk or a hung git costs one request and not the server's event loop.
 *
 * What cannot be counted is not zero: when git fails to count the commits only this worktree has, `unmerged` is `null`.
 */
export function inspect(proc: AppProcess.Interface, directory: string, managed: readonly string[]): Effect.Effect<Result> {
  const git = (cwd: string, args: readonly string[]) =>
    proc.run(ChildProcess.make("git", [...args], { cwd, stdin: "ignore", extendEnv: true }), { maxOutputBytes: OUTPUT_LIMIT, timeout: TIMEOUT })

  /** The output of a git call that has to succeed. */
  const output = (cwd: string, args: readonly string[]) =>
    git(cwd, args).pipe(
      Effect.flatMap((result) =>
        result.exitCode === 0 ? Effect.succeed(result.stdout.toString("utf8")) : Effect.fail(new Error(result.stderr.toString("utf8").trim() || `git exited with ${result.exitCode}`)),
      ),
    )

  return Effect.gen(function* () {
    if (!path.isAbsolute(directory)) return { ok: false, message: `${directory} is not an absolute path.` } as const

    const real = canonical(directory)

    try {
      if (!statSync(real).isDirectory()) return { ok: false, message: `${directory} is not a directory.` } as const
    } catch {
      return { ok: false, message: `${directory} does not exist.` } as const
    }

    if (!inManagedRoot(real, managed)) return { ok: false, message: `${directory} is not a worktree molly made.` } as const

    const [gitDir, commonDir] = (yield* output(real, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"])).split("\n").filter(Boolean)

    if (!gitDir || !commonDir || canonical(gitDir) === canonical(commonDir)) return { ok: false, message: `${directory} is not a linked worktree.` } as const

    const status = parseStatus(yield* output(real, ["status", "--porcelain=v1", "-z", "--ignored", "--untracked-files=all"]))

    // `symbolic-ref -q` exits 1 on a detached HEAD: that is an answer, not a failure.
    const head = yield* git(real, ["symbolic-ref", "--short", "-q", "HEAD"]).pipe(
      Effect.map((result) => (result.exitCode === 0 ? result.stdout.toString("utf8").trim() : "")),
      Effect.orElseSucceed(() => ""),
    )

    // A worktree with no commit has nothing unmerged; one whose commits could not be counted is "unknown", never zero.
    const unmerged = yield* git(real, ["rev-parse", "--verify", "-q", "HEAD"]).pipe(
      Effect.flatMap((result) =>
        result.exitCode !== 0
          ? Effect.succeed(0 as number | null)
          : output(real, ["rev-list", "--count", "HEAD", "--not", "--branches", "--remotes"]).pipe(
              Effect.map((count) => {
                const parsed = Number.parseInt(count.trim(), 10)

                return Number.isNaN(parsed) ? null : parsed
              }),
            ),
      ),
      Effect.orElseSucceed(() => null as number | null),
    )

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
    } as const
  }).pipe(Effect.catch((error) => Effect.succeed({ ok: false, message: error instanceof Error ? error.message : String(error) } as const)))
}
