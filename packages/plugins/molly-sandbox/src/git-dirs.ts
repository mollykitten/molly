import { execFileSync } from "node:child_process"

/**
 * How the engine asks git for a folder's git directories. `git rev-parse` runs synchronously in the hot path of every shell
 * command, so what it costs is bounded here: the session's own root gets the full time, an extra folder of an environment
 * (up to 16 of them) a short one, a failure of an extra folder is remembered much longer, and one that times out makes the
 * other extra folders skip git for a while (their `.git` is still protected by the static answer the engine always adds).
 */
export const ROOT_TIMEOUT_MS = 5000

export const EXTRA_TIMEOUT_MS = 1500

/** A failure of the session's own root is tried again soon; an extra folder's, much later. */
export const ROOT_RETRY_MS = 30_000

export const EXTRA_RETRY_MS = 10 * 60_000

/** After an extra folder's git timed out, the others do not wait for theirs for this long. */
export const SLOW_PAUSE_MS = 60_000

export type RevParse = { readonly dirs: string[]; readonly ok: boolean; readonly timedOut: boolean }

export function revParseGitDirs(root: string, timeout: number): RevParse {
  try {
    const out = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout,
    })

    return { dirs: out.split("\n").filter(Boolean), ok: true, timedOut: false }
  } catch (error) {
    const code = (error as { code?: string; signal?: string }).code
    const signal = (error as { signal?: string }).signal

    return { dirs: [], ok: false, timedOut: code === "ETIMEDOUT" || signal === "SIGTERM" }
  }
}
