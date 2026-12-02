import { execFileSync } from "node:child_process"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import type { LoadedTask } from "../src/types"

const dirs: string[] = []

export function tmp(prefix = "bench-test-"): string {
  const d = mkdtempSync(join(tmpdir(), prefix))
  dirs.push(d)
  return d
}

export function cleanup() {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true })
}

export function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "t",
      GIT_AUTHOR_EMAIL: "t@t",
      GIT_COMMITTER_NAME: "t",
      GIT_COMMITTER_EMAIL: "t@t",
    },
  }).trim()
}

export function write(root: string, rel: string, content: string) {
  const file = join(root, rel)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, content)
}

/** A repository with a buggy `calc.sh` (base) and the fixed version plus a test script (fix). */
export function makeRepo(): { repo: string; base: string; fix: string } {
  const repo = tmp("bench-repo-")
  git(repo, "init", "-q")
  write(repo, "calc.sh", "echo 1\n")
  write(repo, "README.md", "hello\n")
  git(repo, "add", "-A")
  git(repo, "commit", "-q", "-m", "base")
  const base = git(repo, "rev-parse", "HEAD")
  write(repo, "calc.sh", "echo 2\n")
  write(repo, "check.sh", '[ "$(sh calc.sh)" = "2" ]\n')
  git(repo, "add", "-A")
  git(repo, "commit", "-q", "-m", "fix")
  const fix = git(repo, "rev-parse", "HEAD")
  return { repo, base, fix }
}

export function makeTask(over: Partial<LoadedTask> = {}): LoadedTask {
  return {
    id: "demo",
    title: "Demo",
    category: "bugfix",
    lang: "go",
    repo: "/nonexistent",
    base: "abcdef1",
    check: { type: "command", run: "true" },
    prompt: "do it",
    dir: "/nonexistent/demo",
    ...over,
  }
}

/** A stand-in for the opencode binary: prints a fixed event stream after running `body` in the work dir. */
export function fakeBin(body: string, events: string[] = []): string {
  const dir = tmp("bench-bin-")
  const file = join(dir, "opencode")
  const out = events.map((e) => `printf '%s\\n' '${e.replaceAll("'", "'\\''")}'`).join("\n")
  writeFileSync(file, `#!/bin/sh\n${body}\n${out}\n`)
  chmodSync(file, 0o755)
  return file
}
