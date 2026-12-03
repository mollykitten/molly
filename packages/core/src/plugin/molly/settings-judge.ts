export * as SettingsJudge from "./settings-judge.js"

import { InvalidPatch, readRaw, render, writeFileAtomic } from "@opencode/plugin-molly-sandbox/user-config"
import { readFileSync } from "node:fs"
import path from "node:path"
import { MollyHome } from "./home.js"
import { JudgeConfig } from "./judge-config.js"

/** The judge as the settings page shows and changes it. Writes only the user's own `judge/settings.json`. */

export type Env = Record<string, string | undefined>

export interface View {
  readonly mode: JudgeConfig.Mode
  readonly userMode: JudgeConfig.Mode
  readonly overriddenByProject: boolean
  readonly models: ReadonlyArray<string>
  readonly maxRounds: number
}

export const userFile = (env: Env = process.env) => path.join(MollyHome.judge(env), JudgeConfig.GLOBAL_FILE)

const layer = (file: string): JudgeConfig.Partial => {
  try {
    return JudgeConfig.parse(readFileSync(file, "utf8")).value
  } catch {
    return {}
  }
}

/**
 * `mode` is what the judge runs with: the project's `.molly/judge.json` beats the user's file, and the environment beats
 * both. `userMode` is the one the page writes. The project file is read, never changed.
 */
export function view(directory: string, env: Env = process.env): View {
  const user = layer(userFile(env))
  const project = layer(path.join(directory, JudgeConfig.PROJECT_FILE))
  const effective = JudgeConfig.merge(user, project, JudgeConfig.fromEnv(env))
  const userMode = user.mode ?? JudgeConfig.DEFAULTS.mode
  return {
    mode: effective.mode,
    userMode,
    overriddenByProject: project.mode !== undefined && project.mode !== userMode,
    models: effective.models,
    maxRounds: effective.maxRounds,
  }
}

export const clampRounds = (rounds: number) => Math.min(JudgeConfig.MAX_ROUNDS_LIMIT, Math.max(1, Math.floor(rounds)))

/** Sets `mode` and/or `maxRounds` in the user's file and keeps every other field of it. A damaged file is refused, not replaced. */
export function update(input: { readonly mode?: JudgeConfig.Mode; readonly maxRounds?: number }, env: Env = process.env): void {
  if (input.maxRounds !== undefined && !Number.isFinite(input.maxRounds)) throw new InvalidPatch("maxRounds must be a number.")
  if (input.mode !== undefined && !["off", "executors", "always"].includes(input.mode))
    throw new InvalidPatch(`"${String(input.mode)}" is not a judge mode.`)
  const file = userFile(env)
  const raw = readRaw(file)
  if (!raw.ok) throw new InvalidPatch(raw.reason)
  const doc = { ...raw.doc }
  if (input.mode !== undefined) doc.mode = input.mode
  if (input.maxRounds !== undefined) doc.maxRounds = clampRounds(input.maxRounds)
  writeFileAtomic(file, render(doc))
}
