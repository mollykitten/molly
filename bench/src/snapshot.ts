import { mkdirSync, readdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { LoadedTask, OverlayFile } from "./types"
import { cleanEnv, expandHome, runCmd, sha256 } from "./util"

const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "molly-bench",
  GIT_AUTHOR_EMAIL: "bench@molly.invalid",
  GIT_COMMITTER_NAME: "molly-bench",
  GIT_COMMITTER_EMAIL: "bench@molly.invalid",
}

async function sh(command: string, cwd: string, timeoutMs = 600_000) {
  const r = await runCmd(command, { cwd, timeoutMs, env: { ...cleanEnv(), ...GIT_IDENTITY } })
  if (r.code !== 0) throw new Error(`command failed (${r.code}): ${command}\n${(r.stderr || r.stdout).slice(-2000)}`)
  return r.stdout
}

export const q = (s: string) => `'${s.replaceAll("'", "'\\''")}'`

/**
 * Exports `rev` of the task repository into `dest` with `git archive`. The original repository is only read:
 * no worktree is registered in it, no ref or config changes, and the agent gets no history, so it cannot
 * look up the real fix. A fresh one-commit git repository is created so `git diff` and `git status` work.
 */
export async function createSnapshot(task: LoadedTask, dest: string, rev: string = task.base): Promise<string> {
  const repo = expandHome(task.repo)
  mkdirSync(dest, { recursive: true })
  await sh(`git -C ${q(repo)} archive ${q(rev)} | tar -x -C ${q(dest)}`, dest)
  for (const [path, sub] of Object.entries(task.submodules ?? {})) {
    const entry = (await sh(`git -C ${q(repo)} ls-tree ${q(rev)} ${q(path)}`, dest)).trim()
    const sha = entry.split(/\s+/)[2]
    if (!sha) throw new Error(`submodule ${path} is not pinned in ${rev}`)
    const target = join(dest, path)
    mkdirSync(target, { recursive: true })
    await sh(`git -C ${q(expandHome(sub.repo))} archive ${q(sha)} | tar -x -C ${q(target)}`, dest)
    // A pipe reports tar's status, not git's: a pinned commit missing from the local repository would leave an empty directory.
    if (readdirSync(target).length === 0) throw new Error(`submodule ${path}: commit ${sha} is not available in ${sub.repo}`)
  }
  await sh(`git init -q && git add -A && git commit -q --no-gpg-sign -m "bench snapshot of ${rev.slice(0, 10)}"`, dest)
  for (const command of task.setup ?? []) await sh(command, dest)
  // What setup wrote (lock files, generated code) belongs to the starting state, not to the agent's changes.
  if (task.setup?.length) await sh("git add -A && git commit -q --amend --no-edit --no-gpg-sign", dest)
  return (await sh("git rev-parse HEAD", dest)).trim()
}

/** Writes the hidden check files from the fix commit, refusing files whose content no longer matches the recorded hash. */
export async function applyOverlay(task: LoadedTask, dest: string, files: OverlayFile[]): Promise<void> {
  if (!task.fix) throw new Error("overlay needs task.fix")
  const repo = expandHome(task.repo)
  for (const f of files) {
    const r = await runCmd(`git -C ${q(repo)} show ${q(`${task.fix}:${f.path}`)}`, { cwd: dest, binary: true })
    if (r.code !== 0 || !r.stdoutBytes) throw new Error(`overlay ${f.path}: not found in ${task.fix}`)
    if (sha256(r.stdoutBytes) !== f.sha256) throw new Error(`overlay ${f.path}: content hash differs from the task definition`)
    const out = join(dest, f.path)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, r.stdoutBytes)
  }
}

/** Hash of a file as stored in `rev`, used when writing a new task definition. */
export async function blobHash(repo: string, rev: string, path: string): Promise<string> {
  const r = await runCmd(`git -C ${q(expandHome(repo))} show ${q(`${rev}:${path}`)}`, { cwd: process.cwd(), binary: true })
  if (r.code !== 0 || !r.stdoutBytes) throw new Error(`${rev}:${path} not found`)
  return sha256(r.stdoutBytes)
}

/** What the agent changed relative to the snapshot: uncommitted paths, plus a note if it moved HEAD by committing. */
export async function changedPaths(dest: string, head?: string): Promise<string[]> {
  const out = (await sh("git status --porcelain", dest)).split("\n").filter(Boolean)
  if (head) {
    const now = (await sh("git rev-parse HEAD", dest)).trim()
    if (now !== head) out.unshift(`HEAD moved from ${head.slice(0, 10)} to ${now.slice(0, 10)}: the agent committed`)
  }
  return out
}
