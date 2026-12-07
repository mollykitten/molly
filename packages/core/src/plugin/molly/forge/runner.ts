export * as ForgeRunner from "./runner.js"

import { execFile } from "node:child_process"
import { scrubBoundaryEnv } from "@molly/plugin-sandbox/boundary"
import { MollyGit } from "@opencode/schema/molly-git"

/**
 * Runs `gh` (GitHub), `glab` (GitLab) and `git` for the forges. Only through an argument list: no shell reads anything here, and
 * every value in the list is a number, a name that passed `MollyGit.validRepo`, or a constant, so none can pass for a flag. The
 * programs are found through `PATH` and use their own login: molly reads no token, never passes one, and never prints one.
 * What they print is untrusted text that the parsers in `MollyGit` and `MollyGitlab` cut.
 */

export interface Result {
  /** `too-big`: the program printed more than a run may hold (a diff of thousands of files). */
  readonly code: number | "missing" | "timeout" | "too-big"
  readonly stdout: string
  readonly stderr: string
}

export interface Input {
  readonly bin: "gh" | "glab" | "git"
  readonly args: readonly string[]
  readonly cwd?: string
  /** Set after the quiet defaults and the scrubbed environment; only for values molly itself chose (`GITLAB_HOST`). An empty value removes the variable. */
  readonly env?: Readonly<Record<string, string>>
  /** Written to the program's standard input and closed: a body too long or too odd for an argument (`gh pr comment --body-file -`). */
  readonly stdin?: string
}

/** Runs one program. Replaced in tests, so no real host is asked. */
export type Runner = (input: Input) => Promise<Result>

const TIMEOUT_MS = 25_000
const MAX_BUFFER = 8 * 1024 * 1024

/** Quiet, non-interactive, no update check, no colors: what a program run on the person's behalf should be. */
const QUIET = {
  GH_PROMPT_DISABLED: "1",
  GH_NO_UPDATE_NOTIFIER: "1",
  GH_PAGER: "cat",
  GH_SPINNER_DISABLED: "1",
  GLAB_CHECK_UPDATE: "false",
  GLAB_SEND_TELEMETRY: "false",
  GLAB_NO_PROMPT: "1",
  NO_PROMPT: "1",
  NO_COLOR: "1",
  CLICOLOR: "0",
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
} as const

/** The environment of a run: the server's own with the boundary's variables removed, the quiet defaults, then what the caller chose; "" removes. */
export function envOf(base: NodeJS.ProcessEnv, input: Pick<Input, "env">): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...scrubBoundaryEnv(base), ...QUIET, ...input.env }
  for (const [name, value] of Object.entries(input.env ?? {})) if (value === "") delete env[name]
  return env
}

export const run: Runner = (input) =>
  new Promise((resolve) => {
    const child = execFile(
      input.bin,
      [...input.args],
      { cwd: input.cwd, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true, env: envOf(process.env, input) },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout, stderr })
        const failure = error as NodeJS.ErrnoException & { killed?: boolean; code?: number | string }
        if (failure.code === "ENOENT") return resolve({ code: "missing", stdout: "", stderr: "" })
        // Checked before `killed`: Node kills the program over `maxBuffer` too, and that is no timeout to wait out.
        if (failure.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return resolve({ code: "too-big", stdout: "", stderr: "" })
        if (failure.killed) return resolve({ code: "timeout", stdout: String(stdout ?? ""), stderr: String(stderr ?? "") })
        resolve({ code: typeof failure.code === "number" ? failure.code : 1, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") })
      },
    )
    // A program that exits before it reads its input closes the pipe: that is its answer, not an error of ours.
    child.stdin?.on("error", () => undefined)
    child.stdin?.end(input.stdin ?? "")
  })

/** `too-big`: the forge will not give something this large (GitHub's 406 for a diff over 300 files), or it was more than a run holds. */
export type Failure = { readonly kind: "missing" | "auth" | "notfound" | "timeout" | "too-big" | "failed"; readonly message: string }

export const isFailure = <T extends object>(value: T | Failure): value is Failure => "kind" in value && "message" in value

/**
 * A merge that got no answer is not "not merged": the request may have reached the forge. So it says to check, and the caller looks
 * again at once instead of leaving the old state on screen.
 */
export const unsure = (host: MollyGit.Host): Failure => {
  const terms = MollyGit.terms(host)
  return { kind: "timeout", message: `\`${terms.tool}\` did not answer in time, and the ${terms.change} may have been merged. Check its state.` }
}

/** What a failed run means, in a sentence. The program's own words are not repeated: they are text from outside. */
export function failure(host: MollyGit.Host, result: Result, verb: "read" | "merge" | "comment" = "read"): Failure {
  const terms = MollyGit.terms(host)
  const name = terms.tool
  if (result.code === "missing") return { kind: "missing", message: `\`${name}\` is not installed or not on the PATH.` }
  if (result.code === "timeout") return verb === "merge" ? unsure(host) : { kind: "timeout", message: `\`${name}\` did not answer in time.` }
  if (result.code === "too-big") return { kind: "too-big", message: `\`${name}\` gave more than one answer may hold.` }
  const text = `${result.stderr}\n${result.stdout}`.toLowerCase()
  if (/auth login|not logged in|not authenticated|authentication|bad credentials|http 401|401 unauthorized|gh_token|glab auth login|invalid token/.test(text))
    return { kind: "auth", message: `\`${name}\` is not signed in. Run \`${name} auth login\` in a terminal.` }
  if (/could not resolve to a (pull request|repository)|http 404|404 not found|no pull requests? found|not found/.test(text))
    return { kind: "notfound", message: `That ${terms.change} or repository was not found, or this account cannot see it.` }
  return { kind: "failed", message: `\`${name}\` could not ${verb === "comment" ? "post a comment on" : verb} the ${terms.change} (exit ${result.code}).` }
}

/**
 * What a failed diff read means. Only a diff read knows a 406 as "too large": the same status on a merge is GitLab's "cannot
 * be merged", so `failure` itself never reads it that way.
 */
export function diffFailure(host: MollyGit.Host, result: Result): Failure {
  const terms = MollyGit.terms(host)
  const text = `${result.stderr}\n${result.stdout}`.toLowerCase()
  // `gh pr diff` on a pull request of more than 300 files: "HTTP 406: Sorry, the diff exceeded the maximum number of files (300)."
  if (result.code === "too-big" || /http 406|diff exceeded the maximum|\btoo_large\b/.test(text))
    return { kind: "too-big", message: `The ${terms.change} is too large for \`${terms.tool}\` to give its diff.` }
  return failure(host, result)
}

export const json = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
