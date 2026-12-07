export * as GitCli from "./git-cli.js"

import { MollyGit } from "@opencode/schema/molly-git"
import { ForgeProvider } from "./forge/provider.js"
import { ForgeRegistry } from "./forge/registry.js"
import { ForgeRunner } from "./forge/runner.js"

/**
 * What the git plugin asks of the forges, in one place: look at a pull request, merge it, tell whether a tool is signed in, read
 * a folder's remote. It checks that every value is one that cannot pass for a flag (a number, a name that passed `MollyGit.validRepo`
 * or `validHostname`, a commit), then hands the call to the forge's adapter in `./forge/`, which runs `gh` or `glab` with an
 * argument list. molly reads no token and keeps none: the tools use their own login.
 */

export type Result = ForgeRunner.Result
export type Runner = ForgeRunner.Runner
export type Failure = ForgeRunner.Failure
export type Fetched = ForgeProvider.Fetched

export const run: Runner = ForgeRunner.run
export const failure = ForgeRunner.failure
export const isFailure = ForgeRunner.isFailure

const refOk = (ref: Pick<MollyGit.Ref, "repo" | "hostname" | "number">) => MollyGit.validRepo(ref.repo) && MollyGit.validHostname(ref.hostname) && MollyGit.validNumber(ref.number)

/** One look at a pull request, by the forge it is on. */
export async function fetch(ref: MollyGit.Ref, now: number, runner: Runner = run, cwd?: string): Promise<Fetched> {
  if (!refOk(ref)) return { ok: false, failure: { kind: "failed", message: "That pull request's address does not look right." } }
  return ForgeRegistry.provider(ref.host).fetch(ref, now, runner, cwd)
}

/** The `origin` remote of a folder (or the only remote there is), parsed; `hosts` are the self-hosted ones the person told molly about. */
export async function remote(directory: string, runner: Runner = run, hosts: readonly MollyGit.ForgeHost[] = []): Promise<MollyGit.Remote | undefined> {
  const origin = await runner({ bin: "git", args: ["remote", "get-url", "origin"], cwd: directory })
  if (origin.code === 0) return MollyGit.parseRemote(origin.stdout, hosts)
  const names = await runner({ bin: "git", args: ["remote"], cwd: directory })
  const first = names.code === 0 ? names.stdout.split("\n").map((line) => line.trim()).find((line) => /^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(line)) : undefined
  if (!first) return undefined
  const url = await runner({ bin: "git", args: ["remote", "get-url", first], cwd: directory })
  return url.code === 0 ? MollyGit.parseRemote(url.stdout, hosts) : undefined
}

/**
 * Merges the pull request: one method, pinned to `sha` (the caller has checked it is the commit the person confirmed), never with
 * auto-merge, never as an administrator, and the branch is left alone.
 */
export async function merge(ref: MollyGit.Ref, method: MollyGit.MergeMethod, sha: string, runner: Runner = run, cwd?: string): Promise<Result | Failure> {
  if (!refOk(ref) || !/^[0-9a-f]{7,64}$/i.test(sha)) return { kind: "failed", message: "That pull request's address or commit does not look right." }
  return ForgeRegistry.provider(ref.host).merge(ref, method, sha, runner, cwd)
}

/** The open pull request from `branch` in `remote`'s repository, by its forge. */
export async function forBranch(remote: MollyGit.Remote, branch: string, runner: Runner = run, cwd?: string): Promise<MollyGit.Ref | Failure | undefined> {
  return ForgeRegistry.provider(remote.host).forBranch(remote, branch, runner, cwd)
}

/** The end of a failed job's log, when the forge has jobs. */
export async function failedLog(ref: MollyGit.Ref, checkId: string, runner: Runner = run, cwd?: string): Promise<ForgeProvider.Log | Failure> {
  if (!refOk(ref)) return { kind: "failed", message: "That pull request's address does not look right." }
  return ForgeRegistry.provider(ref.host).failedLog(ref, checkId, runner, cwd)
}

/** Whether the forge's tool is signed in on `hostname`: what lets a host outside GitHub and GitLab be linked, and what Settings shows. */
export async function authState(host: MollyGit.Host, hostname: string, runner: Runner = run): Promise<ForgeProvider.AuthState> {
  if (!MollyGit.validHostname(hostname)) return "signed-out"
  return ForgeRegistry.provider(host).auth(hostname, runner)
}

export async function knowsHost(host: MollyGit.Host, hostname: string, runner: Runner = run): Promise<boolean> {
  return (await authState(host, hostname, runner)) === "signed-in"
}
