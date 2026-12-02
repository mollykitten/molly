import { mkdirSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import type { LoadedTask, OverlayFile } from "./types"
import { expandHome, runCmd, sha256 } from "./util"

const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: "molly-bench",
  GIT_AUTHOR_EMAIL: "bench@molly.invalid",
  GIT_COMMITTER_NAME: "molly-bench",
  GIT_COMMITTER_EMAIL: "bench@molly.invalid",
}

async function sh(command: string, cwd: string, timeoutMs = 600_000) {
  const r = await runCmd(command, { cwd, timeoutMs, env: { ...process.env, ...GIT_IDENTITY } })
  if (r.code !== 0) throw new Error(`command failed (${r.code}): ${command}\n${(r.stderr || r.stdout).slice(-2000)}`)
  return r.stdout
}

const q = (s: string) => `'${s.replaceAll("'", "'\\''")}'`

/**
 * Exports `rev` of the task repository into `dest` with `git archive`. The original repository is only read:
 * no worktree is registered in it, no ref or config changes, and the agent gets no history, so it cannot
 * look up the real fix. A fresh one-commit git repository is created so `git diff` and `git status` work.
 */
export async function createSnapshot(task: LoadedTask, dest: string, rev: string = task.base): Promise<void> {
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
  }
  await sh(`git init -q && git add -A && git commit -q --no-gpg-sign -m "bench snapshot of ${rev.slice(0, 10)}"`, dest)
  for (const command of task.setup ?? []) await sh(command, dest)
}

/** Writes the hidden check files from the fix commit, refusing files whose content no longer matches the recorded hash. */
export async function applyOverlay(task: LoadedTask, dest: string, files: OverlayFile[]): Promise<void> {
  if (!task.fix) throw new Error("overlay needs task.fix")
  const repo = expandHome(task.repo)
  for (const f of files) {
    const r = await runCmd(`git -C ${q(repo)} show ${q(`${task.fix}:${f.path}`)}`, { cwd: dest, maxBuffer: 50_000_000 })
    if (r.code !== 0) throw new Error(`overlay ${f.path}: not found in ${task.fix}`)
    if (sha256(r.stdout) !== f.sha256) throw new Error(`overlay ${f.path}: content hash differs from the task definition`)
    const out = join(dest, f.path)
    mkdirSync(dirname(out), { recursive: true })
    writeFileSync(out, r.stdout)
  }
}

/** Hash of a file as stored in `rev`, used when writing a new task definition. */
export async function blobHash(repo: string, rev: string, path: string): Promise<string> {
  const r = await runCmd(`git -C ${q(expandHome(repo))} show ${q(`${rev}:${path}`)}`, {
    cwd: process.cwd(),
    maxBuffer: 50_000_000,
  })
  if (r.code !== 0) throw new Error(`${rev}:${path} not found`)
  return sha256(r.stdout)
}

/** Paths the agent changed, relative to the snapshot commit. */
export async function changedPaths(dest: string): Promise<string[]> {
  const out = await sh("git status --porcelain", dest)
  return out.split("\n").filter(Boolean)
}
