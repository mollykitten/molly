export * as MollyHome from "./home.js"

import os from "node:os"
import path from "node:path"

/**
 * Where molly keeps its own data. `MOLLY_HOME`, or `~/.molly`. It is never OpenCode's config directory, so a molly
 * run does not read or write what an installed OpenCode keeps.
 */
export function dir(env: Record<string, string | undefined> = process.env): string {
  const set = env.MOLLY_HOME?.trim()
  return set ? path.resolve(set) : path.join(os.homedir(), ".molly")
}

/** Linked repos: the user's groups and the approvals of project link files live here. */
export function links(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "links")
}

/** The judge's settings and the profiles the user has approved live here. */
export function judge(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "judge")
}

/** The board's ideas and inbox live here, in one file. */
export function board(env: Record<string, string | undefined> = process.env): string {
  return path.join(dir(env), "board")
}
