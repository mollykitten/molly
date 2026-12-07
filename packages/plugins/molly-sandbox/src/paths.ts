import { realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"

/** Expands a leading `~` or `$HOME` against `home`. Anything else is returned untouched. */
export function expandHome(input: string, home: string): string {
  if (input === "~" || input === "$HOME" || input === "${HOME}") return home
  if (input.startsWith("~/")) return path.join(home, input.slice(2))
  if (input.startsWith("$HOME/")) return path.join(home, input.slice(6))
  if (input.startsWith("${HOME}/")) return path.join(home, input.slice(8))
  return input
}

/**
 * Resolves symlinks of the longest existing prefix and re-appends the rest. The macOS sandbox matches real paths
 * (`/tmp` is `/private/tmp`, `/var/folders` is `/private/var/folders`), so every profile path goes through here.
 */
export function canonical(input: string): string {
  const absolute = path.resolve(input)
  const rest: string[] = []
  let current = absolute
  for (;;) {
    try {
      return path.join(realpathSync(current), ...rest.reverse())
    } catch {
      const parent = path.dirname(current)
      if (parent === current) return absolute
      rest.push(path.basename(current))
      current = parent
    }
  }
}

/**
 * The data directory: `MOLLY_HOME` (trimmed, a leading `~` expanded), default `~/.molly`. The one rule for the whole
 * of molly: `packages/core` resolves its own files through this function too.
 */
export function mollyHome(env: Record<string, string | undefined> = process.env, home = os.homedir()): string {
  const value = env.MOLLY_HOME?.trim()
  return path.resolve(value ? expandHome(value, home) : path.join(home, ".molly"))
}

/**
 * Where the sandbox's shell wrappers live: `<data>/sandbox/bin`, one folder per content hash. `install` writes there, and
 * the preview plugin recognises the wrapper by this folder, so the two cannot drift apart.
 */
export function wrapperBin(data: string): string {
  return path.join(data, "sandbox", "bin")
}

export function isWithin(child: string, parent: string): boolean {
  const relative = path.relative(parent, child)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

/**
 * The directory name the server uses under the XDG roots: `opencode`, or `OPENCODE_DIR_NAME` when that is a plain name.
 * Same rule as `directoryName()` in `packages/util/src/global.ts`, repeated because this package does not depend on it.
 */
export function directoryName(env: Record<string, string | undefined> = process.env): string {
  const value = env.OPENCODE_DIR_NAME

  return value && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value) ? value : "opencode"
}
