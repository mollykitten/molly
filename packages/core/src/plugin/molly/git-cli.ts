export * as GitCli from "./git-cli.js"

import { execFile } from "node:child_process"
import { scrubBoundaryEnv } from "@opencode/plugin-molly-sandbox/boundary"
import { MollyGit } from "@opencode/schema/molly-git"

/**
 * Runs `gh` (GitHub), `glab` (GitLab) and `git` for the pull request of a session. Only through an argument list: no
 * shell reads anything here, and every value in the list is a number, a name that passed `MollyGit.validRepo`, or a
 * constant, so none can pass for a flag. The programs are found through `PATH` and use their own login: molly reads no
 * token, never passes one, and never prints one. What they print is untrusted text that `MollyGit` parses and cuts.
 */

export interface Result {
  readonly code: number | "missing" | "timeout"
  readonly stdout: string
  readonly stderr: string
}

/** Runs one program. Replaced in tests, so no real host is asked. */
export type Runner = (input: { readonly bin: "gh" | "glab" | "git"; readonly args: readonly string[]; readonly cwd?: string }) => Promise<Result>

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
  NO_PROMPT: "1",
  NO_COLOR: "1",
  CLICOLOR: "0",
  GIT_TERMINAL_PROMPT: "0",
  GIT_OPTIONAL_LOCKS: "0",
} as const

export const run: Runner = (input) =>
  new Promise((resolve) => {
    execFile(
      input.bin,
      [...input.args],
      { cwd: input.cwd, timeout: TIMEOUT_MS, maxBuffer: MAX_BUFFER, windowsHide: true, env: { ...scrubBoundaryEnv(process.env), ...QUIET } },
      (error, stdout, stderr) => {
        if (!error) return resolve({ code: 0, stdout, stderr })
        const failure = error as NodeJS.ErrnoException & { killed?: boolean; code?: number | string }
        if (failure.code === "ENOENT") return resolve({ code: "missing", stdout: "", stderr: "" })
        if (failure.killed) return resolve({ code: "timeout", stdout: String(stdout ?? ""), stderr: String(stderr ?? "") })
        resolve({ code: typeof failure.code === "number" ? failure.code : 1, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") })
      },
    )
  })

export type Failure = { readonly kind: "missing" | "auth" | "notfound" | "timeout" | "failed"; readonly message: string }

const tool = (host: MollyGit.Host) => (host === "gitlab" ? "glab" : "gh")

/** What a failed run means, in a sentence. The program's own words are not repeated: they are text from outside. */
export function failure(host: MollyGit.Host, result: Result, verb: "read" | "merge" = "read"): Failure {
  const name = tool(host)
  if (result.code === "missing") return { kind: "missing", message: `\`${name}\` is not installed or not on the PATH.` }
  if (result.code === "timeout") return { kind: "timeout", message: `\`${name}\` did not answer in time.` }
  const text = `${result.stderr}\n${result.stdout}`.toLowerCase()
  if (/auth login|not logged in|not authenticated|authentication|bad credentials|http 401|401 unauthorized|gh_token|glab auth login/.test(text))
    return { kind: "auth", message: `\`${name}\` is not signed in. Run \`${name} auth login\` in a terminal.` }
  if (/could not resolve to a (pull request|repository)|http 404|404 not found|no pull requests? found|not found/.test(text))
    return { kind: "notfound", message: "That pull request or repository was not found, or this account cannot see it." }
  return { kind: "failed", message: `\`${name}\` could not ${verb} the pull request (exit ${result.code}).` }
}

const json = (text: string): unknown => {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export type Fetched = { readonly ok: true; readonly snapshot: MollyGit.Snapshot } | { readonly ok: false; readonly failure: Failure }

/** One look at a pull request: the view, and for GitHub the checks list too. */
export async function fetch(ref: MollyGit.Ref, now: number, runner: Runner = run, cwd?: string): Promise<Fetched> {
  if (!MollyGit.validRepo(ref.repo) || !MollyGit.validHostname(ref.hostname) || !MollyGit.validNumber(ref.number))
    return { ok: false, failure: { kind: "failed", message: "That pull request's address does not look right." } }
  const repo = MollyGit.repoArg(ref)
  const number = String(ref.number)

  if (ref.host === "gitlab") {
    const result = await runner({ bin: "glab", args: ["mr", "view", number, "--repo", repo, "-F", "json"], cwd })
    const snapshot = result.code === 0 ? MollyGit.parseGlabView(json(result.stdout), ref, now) : undefined
    return snapshot ? { ok: true, snapshot } : { ok: false, failure: failure("gitlab", result.code === 0 ? { ...result, code: 1 } : result) }
  }

  const viewing = runner({ bin: "gh", args: ["pr", "view", number, "--repo", repo, "--json", MollyGit.GH_VIEW_FIELDS.join(",")], cwd })
  // `gh pr checks` exits non-zero while checks fail (1) or run (8) and still prints the list; "no checks" prints nothing.
  const checking = runner({ bin: "gh", args: ["pr", "checks", number, "--repo", repo, "--json", MollyGit.GH_CHECK_FIELDS.join(",")], cwd })
  const [view, checks] = await Promise.all([viewing, checking])
  if (view.code !== 0) return { ok: false, failure: failure("github", view) }
  const parsed = json(checks.stdout)
  const snapshot = MollyGit.parseGhView(json(view.stdout), ref, now, Array.isArray(parsed) ? MollyGit.parseGhChecks(parsed) : undefined)
  return snapshot ? { ok: true, snapshot } : { ok: false, failure: failure("github", { ...view, code: 1 }) }
}

/** The `origin` remote of a folder (or the only remote there is), parsed. */
export async function remote(directory: string, runner: Runner = run): Promise<MollyGit.Remote | undefined> {
  const origin = await runner({ bin: "git", args: ["remote", "get-url", "origin"], cwd: directory })
  if (origin.code === 0) return MollyGit.parseRemote(origin.stdout)
  const names = await runner({ bin: "git", args: ["remote"], cwd: directory })
  const first = names.code === 0 ? names.stdout.split("\n").map((line) => line.trim()).find((line) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(line)) : undefined
  if (!first) return undefined
  const url = await runner({ bin: "git", args: ["remote", "get-url", first], cwd: directory })
  return url.code === 0 ? MollyGit.parseRemote(url.stdout) : undefined
}

/**
 * Merges the pull request: one method, pinned to `sha` (`--match-head-commit` / `--sha`; the caller has checked it is the commit
 * the person confirmed), never with auto-merge, never as an administrator, and the branch is left alone.
 */
export async function merge(ref: MollyGit.Ref, method: MollyGit.MergeMethod, sha: string, runner: Runner = run, cwd?: string): Promise<Result | Failure> {
  if (!MollyGit.validRepo(ref.repo) || !MollyGit.validHostname(ref.hostname) || !MollyGit.validNumber(ref.number) || !/^[0-9a-f]{7,64}$/i.test(sha))
    return { kind: "failed", message: "That pull request's address or commit does not look right." }
  const repo = MollyGit.repoArg(ref)
  const number = String(ref.number)
  const result =
    ref.host === "gitlab"
      ? await runner({
          bin: "glab",
          args: ["mr", "merge", number, "--repo", repo, "--yes", "--auto-merge=false", "--sha", sha, ...(method === "squash" ? ["--squash"] : method === "rebase" ? ["--rebase"] : [])],
          cwd,
        })
      : await runner({
          bin: "gh",
          args: ["pr", "merge", number, "--repo", repo, `--${method}`, "--match-head-commit", sha],
          cwd,
        })
  return result.code === 0 ? result : failure(ref.host, result, "merge")
}

export const isFailure = (value: Result | Failure): value is Failure => "kind" in value

/** Whether the tool is signed in on `hostname` (`gh auth status --hostname`): what lets a host outside GitHub and GitLab be linked. */
export async function knowsHost(host: MollyGit.Host, hostname: string, runner: Runner = run): Promise<boolean> {
  if (!MollyGit.validHostname(hostname)) return false
  const result = await runner({ bin: host === "gitlab" ? "glab" : "gh", args: ["auth", "status", "--hostname", hostname] })

  return result.code === 0
}
