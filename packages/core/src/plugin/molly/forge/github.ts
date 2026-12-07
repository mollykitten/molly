export * as GithubForge from "./github.js"

import { MollyGit } from "@opencode/schema/molly-git"
import type { ForgeProvider } from "./provider.js"
import { ForgeRunner } from "./runner.js"

/**
 * GitHub through `gh`, as it has always been read: `gh pr view --json` and `gh pr checks --json` for a look, `gh pr merge
 * --match-head-commit` for a merge. Nothing here is new behaviour except `forBranch` (`gh pr list --head`, a read).
 */

const fetch: ForgeProvider.Provider["fetch"] = async (ref, now, run, cwd) => {
  const repo = MollyGit.repoArg(ref)
  const number = String(ref.number)
  const viewing = run({ bin: "gh", args: ["pr", "view", number, "--repo", repo, "--json", MollyGit.GH_VIEW_FIELDS.join(",")], cwd })
  // `gh pr checks` exits non-zero while checks fail (1) or run (8) and still prints the list; "no checks" prints nothing.
  const checking = run({ bin: "gh", args: ["pr", "checks", number, "--repo", repo, "--json", MollyGit.GH_CHECK_FIELDS.join(",")], cwd })
  const [view, checks] = await Promise.all([viewing, checking])
  if (view.code !== 0) return { ok: false, failure: ForgeRunner.failure("github", view) }
  const parsed = ForgeRunner.json(checks.stdout)
  const snapshot = MollyGit.parseGhView(ForgeRunner.json(view.stdout), ref, now, Array.isArray(parsed) ? MollyGit.parseGhChecks(parsed) : undefined)
  return snapshot ? { ok: true, snapshot } : { ok: false, failure: ForgeRunner.failure("github", { ...view, code: 1 }) }
}

const forBranch: ForgeProvider.Provider["forBranch"] = async (remote, branch, run, cwd) => {
  if (!MollyGit.validRepo(remote.repo) || !MollyGit.validHostname(remote.hostname) || !validBranch(branch)) return undefined
  const result = await run({
    bin: "gh",
    args: ["pr", "list", "--repo", MollyGit.repoArg(remote), "--head", branch, "--state", "open", "--json", "number,url", "--limit", "5"],
    cwd,
  })
  if (result.code !== 0) return ForgeRunner.failure("github", result)
  const first = MollyGit.read.list(ForgeRunner.json(result.stdout)).flatMap((item) => {
    const row = MollyGit.read.record(item)
    const ref = row ? MollyGit.parseRef(MollyGit.read.text(row.url, 500)) : undefined
    return ref && ref.hostname === remote.hostname && ref.repo.toLowerCase() === remote.repo.toLowerCase() ? [ref] : []
  })[0]
  return first
}

/** A branch name is passed after `--head` as one argument, so only a value that cannot pass for a flag is asked about. */
export const validBranch = (branch: string): boolean => branch.length > 0 && branch.length <= 200 && !branch.startsWith("-") && !/[\u0000-\u001f\u007f\s]/.test(branch)

const merge: ForgeProvider.Provider["merge"] = async (ref, method, sha, run, cwd) => {
  const result = await run({ bin: "gh", args: ["pr", "merge", String(ref.number), "--repo", MollyGit.repoArg(ref), `--${method}`, "--match-head-commit", sha], cwd })
  return result.code === 0 ? result : ForgeRunner.failure("github", result, "merge")
}

const diff: ForgeProvider.Provider["diff"] = async (ref, run, cwd) => {
  const result = await run({ bin: "gh", args: ["pr", "diff", String(ref.number), "--repo", MollyGit.repoArg(ref), "--color", "never"], cwd })
  return result.code === 0 ? { text: result.stdout } : ForgeRunner.diffFailure("github", result)
}

// The body goes in through standard input (`--body-file -`), so no length or character of it can pass for a flag.
const comment: ForgeProvider.Provider["comment"] = async (ref, body, run, cwd) => {
  const result = await run({ bin: "gh", args: ["pr", "comment", String(ref.number), "--repo", MollyGit.repoArg(ref), "--body-file", "-"], cwd, stdin: body })
  return result.code === 0 ? result : ForgeRunner.failure("github", result, "comment")
}

const auth: ForgeProvider.Provider["auth"] = async (hostname, run) => {
  const result = await run({ bin: "gh", args: ["auth", "status", "--hostname", hostname] })
  return result.code === "missing" ? "missing" : result.code === 0 ? "signed-in" : "signed-out"
}

export const provider: ForgeProvider.Provider = { id: "github", fetch, forBranch, merge, diff, comment, auth }
