export * as SubsessionSettings from "./settings.js"

import { readFileSync, statSync } from "node:fs"
import path from "node:path"
import { TeamSlots } from "../slots.js"

/**
 * The user's settings for sub-sessions, in `$MOLLY_HOME/team/subsessions.json`:
 *
 * ```json
 * { "maxRunning": 8, "maxWakes": 20 }
 * ```
 *
 * It is the user's file only: a project cannot raise how many sessions run at once.
 */

export const FILE = "subsessions.json"
export const DEFAULT_MAX = 8
/** A ceiling on the setting itself, so a typo cannot start a hundred sessions. */
export const HARD_MAX = 32
export const DEFAULT_WAKES = 20
/** A ceiling on how many times the reports of sub-sessions may start the parent unattended. */
export const HARD_WAKES = 200
const MAX_FILE = 16 * 1024

export interface Settings {
  /** How many sub-sessions of one parent may run (or wait on an answer) at once. */
  readonly maxRunning: number
  /**
   * How many times reports may start the parent again without a message from the user in between. Past it the parent
   * waits for the user, so two sessions cannot keep each other going unattended.
   */
  readonly maxWakes: number
}

const defaults: Settings = { maxRunning: DEFAULT_MAX, maxWakes: DEFAULT_WAKES }

const whole = (value: unknown, ceiling: number, fallback: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= 1 ? Math.min(value, ceiling) : fallback

export const file = (env: Record<string, string | undefined> = process.env) =>
  path.join(TeamSlots.home(env), "team", FILE)

/** One file's text. Anything that is not a whole number from 1 to its ceiling keeps the default. */
export function parse(text: string): Settings {
  try {
    const raw: unknown = JSON.parse(text)
    const object = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {}
    return {
      maxRunning: whole(object.maxRunning, HARD_MAX, DEFAULT_MAX),
      maxWakes: whole(object.maxWakes, HARD_WAKES, DEFAULT_WAKES),
    }
  } catch {
    return defaults
  }
}

/** The settings as they are now, read again on every call. A missing or oversized file is the default. */
export function load(env: Record<string, string | undefined> = process.env): Settings {
  try {
    const target = file(env)
    const info = statSync(target)
    if (!info.isFile() || info.size > MAX_FILE) return defaults
    return parse(readFileSync(target, "utf8"))
  } catch {
    return defaults
  }
}
