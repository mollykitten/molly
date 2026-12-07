export * as ForgeProvider from "./provider.js"

import type { MollyGit } from "@opencode/schema/molly-git"
import type { ForgeRunner } from "./runner.js"

/**
 * One forge's side of a session's pull request: how to look at it, find it from a branch, merge it, and
 * tell whether the person is signed in. The pure half of a forge (words, link shapes, parsers, prompts) is in `@opencode/schema`
 * (`MollyGit.TERMS`, `MollyGitlab`); this is the half that runs a tool. A new forge is one file here, its parsers and terms in
 * the schema, and a line in `registry.ts`.
 *
 * Every method takes a `Ref` that passed `MollyGit.validRepo`, `validHostname` and `validNumber`; none runs a shell.
 */

export type Fetched = { readonly ok: true; readonly snapshot: MollyGit.Snapshot } | { readonly ok: false; readonly failure: ForgeRunner.Failure }

export type AuthState = "signed-in" | "signed-out" | "missing"

export interface Provider {
  readonly id: MollyGit.Host
  /** One look: the change, its pipeline with jobs (or checks), discussions, approvals, mergeability. */
  fetch(ref: MollyGit.Ref, now: number, run: ForgeRunner.Runner, cwd?: string): Promise<Fetched>
  /** The open change that comes from `branch` in `remote`'s repository, or nothing. A read, never a write. */
  forBranch(remote: MollyGit.Remote, branch: string, run: ForgeRunner.Runner, cwd?: string): Promise<MollyGit.Ref | ForgeRunner.Failure | undefined>
  /** Merges with one strategy, pinned to `sha`; never auto-merge, never as an administrator, the branch left alone. */
  merge(ref: MollyGit.Ref, method: MollyGit.MergeMethod, sha: string, run: ForgeRunner.Runner, cwd?: string): Promise<ForgeRunner.Result | ForgeRunner.Failure>
  /** The change's diff as one unified diff text, read and never written; what the review reads. */
  diff(ref: MollyGit.Ref, run: ForgeRunner.Runner, cwd?: string): Promise<{ readonly text: string; readonly partial?: true } | ForgeRunner.Failure>
  /** One comment on the change, written by the person's own click (never by the window on its own). */
  comment(ref: MollyGit.Ref, body: string, run: ForgeRunner.Runner, cwd?: string): Promise<ForgeRunner.Result | ForgeRunner.Failure>
  /** Whether the tool is signed in on `hostname`. */
  auth(hostname: string, run: ForgeRunner.Runner): Promise<AuthState>
}
