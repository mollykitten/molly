import { createHash } from "node:crypto"
import { chmodSync, existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs"
import path from "node:path"
import { wrapperBin } from "./paths.js"

export const SANDBOX_EXEC = "/usr/bin/sandbox-exec"

/** Single-quotes a string for a POSIX shell. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`
}

export interface Wrapper {
  /** Path to hand to the shell tool as `invocation.shell`. Its basename equals the real shell's. */
  readonly shell: string
  readonly profile: string
}

/**
 * Writes the profile and an executable wrapper under `<home>/sandbox/`, named by content hash, and returns the wrapper.
 *
 * The wrapper is a shell *replacement*: the core keeps building `<shell> -c <command>` itself, so permission scanning,
 * the transcript and arguments such as zsh's `+o nomatch` all stay as upstream wrote them. The wrapper only
 * re-executes the real shell under `sandbox-exec`. Its basename equals the real shell's because the core picks the
 * scanner dialect and argument list from that name. Content-addressed files can't race between concurrent commands,
 * and nothing about the sandbox travels in the environment.
 */
export function install(home: string, profileText: string, realShell: string): Wrapper {
  const base = path.join(home, "sandbox")
  const hash = createHash("sha256").update(profileText).update("\0").update(realShell).digest("hex").slice(0, 24)
  const profile = path.join(base, "profiles", `${hash}.sb`)
  const dir = path.join(wrapperBin(home), hash)
  const shell = path.join(dir, path.basename(realShell))
  if (!existsSync(profile)) atomicWrite(profile, profileText, 0o444)
  if (!existsSync(shell)) {
    const script = `#!/bin/sh\nexec ${SANDBOX_EXEC} -f ${shellQuote(profile)} ${shellQuote(realShell)} "$@"\n`
    atomicWrite(shell, script, 0o555)
  }
  return { shell, profile }
}

/**
 * Writes `profileText` under `<home>/sandbox/profiles/`, named by content hash, and returns its path, for a program the server runs
 * itself as `sandbox-exec -f <path> <program> ...` (no shell in between). The file is read-only and sits in the folder the profile
 * keeps every command out of, so what runs under it cannot swap it.
 */
export function installProfile(home: string, profileText: string): string {
  const hash = createHash("sha256").update(profileText).digest("hex").slice(0, 24)
  const profile = path.join(home, "sandbox", "profiles", `process-${hash}.sb`)
  if (!existsSync(profile)) atomicWrite(profile, profileText, 0o444)
  return profile
}

function atomicWrite(file: string, content: string, mode: number) {
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 })
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  writeFileSync(temp, content, { mode: 0o600 })
  chmodSync(temp, mode)
  renameSync(temp, file)
}
