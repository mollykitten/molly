export * as PrReviewSettings from "./pr-review-settings.js"

import { readFile } from "node:fs/promises"
import path from "node:path"
import { MollyReview } from "@opencode/schema/molly-review"
import { InvalidPatch, readRaw, render, writeFileAtomic } from "@molly/plugin-sandbox/user-config"
import { MollyHome } from "./home.js"

/**
 * The review's settings: the person's own file (`$MOLLY_HOME/review/settings.json`), the repository's `.molly/review.json`
 * and an environment switch. The repository can only switch the review off and lower the cost limit, never turn it on or
 * choose a model, because a model chosen by a repository would be a place to send the person's diff. The environment switch
 * (`MOLLY_PR_REVIEW=off`) beats everything; the test script sets it so no test makes a model call by accident.
 */

export type Env = Record<string, string | undefined>

export const FILE = "settings.json"
export const PROJECT_FILE = path.join(".molly", "review.json")

export const file = (env: Env = process.env) => path.join(MollyHome.review(env), FILE)

const OFF = new Set(["off", "0", "false", "no"])

export const environmentOff = (env: Env = process.env): boolean => OFF.has((env.MOLLY_PR_REVIEW ?? "").trim().toLowerCase())

const read = async (target: string): Promise<Partial<MollyReview.Settings>> => {
  try {
    const stats = await readFile(target, "utf8")
    if (stats.length > 64 * 1024) return {}
    return MollyReview.readSettings(JSON.parse(stats))
  } catch {
    return {}
  }
}

/** What the project's file may say: off, or a lower limit. Anything else in it is ignored. */
const readProject = async (directory: string): Promise<{ readonly enabled?: false; readonly maxCost?: number }> => {
  const found = await read(path.join(directory, PROJECT_FILE))
  return { ...(found.enabled === false ? { enabled: false as const } : {}), ...(found.maxCost !== undefined ? { maxCost: found.maxCost } : {}) }
}

export interface Effective {
  readonly settings: MollyReview.Settings
  readonly off?: "environment" | "project"
}

/** The settings in force for a session in `directory`, and what turns the review off above the person's own switch. */
export async function effective(directory: string | undefined, env: Env = process.env): Promise<Effective> {
  const user = await read(file(env))
  const project = directory ? await readProject(directory) : {}
  const settings: MollyReview.Settings = {
    enabled: user.enabled ?? MollyReview.DEFAULTS.enabled,
    ...(user.model ? { model: user.model } : {}),
    maxCost: Math.min(user.maxCost ?? MollyReview.DEFAULTS.maxCost, project.maxCost ?? Number.POSITIVE_INFINITY),
  }
  const off = environmentOff(env) ? ("environment" as const) : project.enabled === false ? ("project" as const) : undefined
  return { settings, ...(off ? { off } : {}) }
}

/** The settings page's view: the person's own values, and what turns the review off whatever they are. */
export async function view(directory: string | undefined, env: Env = process.env): Promise<MollyReview.SettingsView> {
  const user = await read(file(env))
  const { off } = await effective(directory, env)
  return {
    settings: { enabled: user.enabled ?? MollyReview.DEFAULTS.enabled, ...(user.model ? { model: user.model } : {}), maxCost: user.maxCost ?? MollyReview.DEFAULTS.maxCost },
    ...(off ? { off } : {}),
  }
}

/** Sets the fields given in the person's file and keeps every other one. A damaged file is refused, not replaced. */
export function update(input: { readonly enabled?: boolean; readonly model?: string | null; readonly maxCost?: number }, env: Env = process.env): void {
  if (input.maxCost !== undefined && !(Number.isFinite(input.maxCost) && input.maxCost > 0 && input.maxCost <= MollyReview.MAX_COST_LIMIT))
    throw new InvalidPatch(`The limit must be more than 0 and at most $${MollyReview.MAX_COST_LIMIT}.`)
  if (typeof input.model === "string" && !MollyReview.readSettings({ model: input.model }).model) throw new InvalidPatch("The model must be written as provider/model.")
  if (input.model && /^claude-agent\//.test(input.model)) throw new InvalidPatch("The review does not use a Claude subscription. Pick another model.")
  const target = file(env)
  const raw = readRaw(target)
  if (!raw.ok) throw new InvalidPatch(raw.reason)
  const doc = { ...raw.doc }
  if (input.enabled !== undefined) doc.enabled = input.enabled
  if (input.maxCost !== undefined) doc.maxCost = input.maxCost
  if (input.model === null) delete doc.model
  else if (input.model !== undefined) doc.model = input.model.trim()
  writeFileAtomic(target, render(doc))
}
