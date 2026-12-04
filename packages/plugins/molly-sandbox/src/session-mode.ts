import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { isPermissionMode, PERMISSION_MODES, type PermissionMode } from "./config.js"
import { mollyHome } from "./paths.js"

// The permission mode of a session (manual, accept edits, auto, bypass). It lives in
// `$MOLLY_HOME/sandbox/modes/<sessionID>.json`, inside the directory the sandbox write-protects from inside and the file
// tools refuse (all of `$MOLLY_HOME` is the harness's own). It is never read from session metadata, which the session API
// can change: a session must not be able to loosen its own permissions. The only writer is `molly.sandbox`'s
// `setPermissionMode` RPC, which the window calls and Code Mode and agent shells cannot reach (docs/molly/sandbox.md).

const MAX_BYTES = 4 * 1024
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/

export const sessionModeFile = (data: string, sessionID: string): string | undefined =>
  SESSION_ID.test(sessionID) ? path.join(data, "sandbox", "modes", `${sessionID}.json`) : undefined

/**
 * The next mode in the cycle Shift+Tab walks: manual, accept edits, auto, (bypass,) and round to manual. Bypass is in the
 * cycle only when the person has chosen it from the menu in this window (`bypass: true`), as in Claude Code; from the menu
 * it is always one click.
 */
export function nextMode(mode: PermissionMode, options: { bypass?: boolean } = {}): PermissionMode {
  const cycle = PERMISSION_MODES.filter((item) => item !== "bypass" || options.bypass === true || mode === "bypass")
  return cycle[(cycle.indexOf(mode) + 1) % cycle.length]
}

/** The mode written for a session, or `undefined` when nothing valid is there (the caller then follows the parent or the default). */
export function readSessionMode(input: { sessionID: string; env?: Record<string, string | undefined>; home?: string }): PermissionMode | undefined {
  const file = sessionModeFile(mollyHome(input.env ?? process.env, input.home ?? os.homedir()), input.sessionID)
  if (!file) return undefined
  try {
    if (statSync(file).size > MAX_BYTES) return undefined
    const value: unknown = JSON.parse(readFileSync(file, "utf8"))
    const mode = typeof value === "object" && value !== null ? (value as { mode?: unknown }).mode : undefined
    return isPermissionMode(mode) ? mode : undefined
  } catch {
    return undefined
  }
}

/** Records the mode of a session, atomically and privately. Throws for a name that is not a session id or a mode that is not one. */
export function writeSessionMode(input: { sessionID: string; mode: PermissionMode; env?: Record<string, string | undefined>; home?: string }): void {
  const file = sessionModeFile(mollyHome(input.env ?? process.env, input.home ?? os.homedir()), input.sessionID)
  if (!file) throw new Error(`"${input.sessionID}" is not a session id`)
  if (!isPermissionMode(input.mode)) throw new Error(`"${String(input.mode)}" is not a permission mode`)
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  writeFileSync(temp, `${JSON.stringify({ version: 1, mode: input.mode })}\n`, { mode: 0o600 })
  renameSync(temp, file)
}

export function removeSessionMode(input: { sessionID: string; env?: Record<string, string | undefined>; home?: string }): void {
  const file = sessionModeFile(mollyHome(input.env ?? process.env, input.home ?? os.homedir()), input.sessionID)
  if (file) rmSync(file, { force: true })
}
