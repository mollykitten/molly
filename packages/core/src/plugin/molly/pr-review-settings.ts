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

/**
 * The person's own values. The switch is on only with a model they picked: a file that says `enabled` without a model (an
 * older Molly, a hand edit) reads as off, so nothing ever chooses a model to send a private diff to.
 */
const own = (user: Partial<MollyReview.Settings>): MollyReview.Settings => ({
  enabled: MollyReview.isOn({ enabled: user.enabled ?? MollyReview.DEFAULTS.enabled, ...(user.model ? { model: user.model } : {}) }),
  ...(user.model ? { model: user.model } : {}),
  maxCost: user.maxCost ?? MollyReview.DEFAULTS.maxCost,
})

/** The settings in force for a session in `directory`, and what turns the review off above the person's own switch. */
export async function effective(directory: string | undefined, env: Env = process.env): Promise<Effective> {
  const user = own(await read(file(env)))
  const project = directory ? await readProject(directory) : {}
  const settings: MollyReview.Settings = { ...user, maxCost: Math.min(user.maxCost, project.maxCost ?? Number.POSITIVE_INFINITY) }
  const off = environmentOff(env) ? ("environment" as const) : project.enabled === false ? ("project" as const) : undefined
  return { settings, ...(off ? { off } : {}) }
}

/** The settings page's view: the person's own values, and what turns the review off whatever they are. */
export async function view(directory: string | undefined, env: Env = process.env): Promise<MollyReview.SettingsView> {
  const user = own(await read(file(env)))
  const { off } = await effective(directory, env)
  return { settings: user, ...(off ? { off } : {}) }
}

/** Why the review cannot use this model, as the person reads it; undefined when it can. */
export function refusal(model: string): string | undefined {
  const split = MollyReview.readSettings({ model }).model ? MollyReview.splitModel(model.trim()) : undefined
  if (!split) return "The model must be written as provider/model."
  const why = MollyReview.unusable(split.providerID, split.id)
  if (why === "subscription") return "The review does not use a subscription model, it has no price to hold the limit against. Pick a model you pay for by the token."
  if (why === "reasoning") return "The review does not use a model that thinks before it answers, its reply cannot be held to the limit. Pick another model."
  return undefined
}

/**
 * Sets the fields given in the person's file and keeps every other one. A damaged file is refused, not replaced. The review
 * is turned on only with a model the person picked, and taking the model away turns it off.
 */
export function update(input: { readonly enabled?: boolean; readonly model?: string | null; readonly maxCost?: number }, env: Env = process.env): void {
  if (input.maxCost !== undefined && !(Number.isFinite(input.maxCost) && input.maxCost > 0 && input.maxCost <= MollyReview.MAX_COST_LIMIT))
    throw new InvalidPatch(`The limit must be more than 0 and at most $${MollyReview.MAX_COST_LIMIT}.`)
  if (typeof input.model === "string") {
    const why = refusal(input.model)
    if (why) throw new InvalidPatch(why)
  }
  const target = file(env)
  const raw = readRaw(target)
  if (!raw.ok) throw new InvalidPatch(raw.reason)
  const doc = { ...raw.doc }
  if (input.maxCost !== undefined) doc.maxCost = input.maxCost
  if (input.model === null) delete doc.model
  else if (input.model !== undefined) doc.model = input.model.trim()
  const model = typeof doc.model === "string" ? doc.model : undefined
  if (input.enabled === true && (!model || refusal(model))) throw new InvalidPatch("Pick a model for the review first.")
  if (input.enabled !== undefined) doc.enabled = input.enabled
  if (!model) doc.enabled = false
  writeFileAtomic(target, render(doc))
}
