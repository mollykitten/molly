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

/** The data directory: `MOLLY_HOME`, default `~/.molly`. */
export function mollyHome(env: Record<string, string | undefined> = process.env, home = os.homedir()): string {
  const value = env.MOLLY_HOME
  return path.resolve(value ? expandHome(value, home) : path.join(home, ".molly"))
}

export function isWithin(child: string, parent: string): boolean {
  const relative = path.relative(parent, child)
  return relative === "" || (relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}
