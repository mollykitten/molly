import { existsSync, readFileSync } from "node:fs"
import type { RunConfig } from "./types"
import { expandHome } from "./util"

/**
 * A profiles A/B: the same models and tasks, run once with molly's model profiles off and once with them on. The only
 * thing that differs between the two arms of a model is `RunConfig.profiles`.
 */
export type AbConfig = {
  description?: string
  /** Task ids, `prefix*` patterns, or `all`; resolved by the usual task selection. */
  tasks: string[]
  /** `provider/model`, one A/B per model. */
  models: string[]
  arms: Array<{ label: string; profiles: "on" | "off" }>
  /** Keep molly's built-in prompt on in both arms (the profile section rides on it). */
  builtinPrompt: boolean
  /** Spend limit for the whole A/B, in dollars. It is split evenly between the runs, so no run can overspend its share. */
  maxCostTotal?: number
  parallel: number
  timeoutSec: number
  /** Environment variable name to a file holding its value (an API key). Read at run time, never printed or stored. */
  envFromFile: Record<string, string>
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value)

export function parseAbConfig(text: string): AbConfig {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new Error("A/B config is not valid JSON")
  }
  if (!isRecord(json)) throw new Error("A/B config must be an object")
  const strings = (key: string): string[] => {
    const value = json[key]
    if (!Array.isArray(value) || value.length === 0 || !value.every((item) => typeof item === "string" && item !== ""))
      throw new Error(`A/B config: \`${key}\` must be a non-empty list of strings`)
    return value as string[]
  }
  const arms = json.arms
  if (!Array.isArray(arms) || arms.length !== 2) throw new Error("A/B config: `arms` must hold exactly two arms (A then B)")
  const parsedArms = arms.map((arm, index) => {
    if (!isRecord(arm) || typeof arm.label !== "string" || arm.label === "" || (arm.profiles !== "on" && arm.profiles !== "off"))
      throw new Error(`A/B config: arm ${index + 1} needs a \`label\` and \`profiles\` of "on" or "off"`)
    return { label: arm.label, profiles: arm.profiles as "on" | "off" }
  })
  if (parsedArms[0]!.profiles === parsedArms[1]!.profiles) throw new Error("A/B config: the two arms must differ in `profiles`")
  const number = (key: string, fallback?: number) => {
    const value = json[key]
    if (value === undefined && fallback !== undefined) return fallback
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw new Error(`A/B config: \`${key}\` must be a positive number`)
    return value
  }
  const env = json.envFromFile
  if (env !== undefined && (!isRecord(env) || !Object.values(env).every((value) => typeof value === "string")))
    throw new Error("A/B config: `envFromFile` must map variable names to file paths")
  return {
    ...(typeof json.description === "string" ? { description: json.description } : {}),
    tasks: strings("tasks"),
    models: strings("models"),
    arms: parsedArms,
    builtinPrompt: json.builtinPrompt !== false,
    ...(json.maxCostTotal !== undefined ? { maxCostTotal: number("maxCostTotal") } : {}),
    parallel: Math.floor(number("parallel", 2)),
    timeoutSec: number("timeoutSec", 900),
    envFromFile: (env as Record<string, string> | undefined) ?? {},
  }
}

export type AbRun = { model: string; arm: AbConfig["arms"][number]; config: Omit<RunConfig, "bin"> }

const slug = (model: string) => model.replace(/[^A-Za-z0-9.]+/g, "-").replace(/^-|-$/g, "")

/** The runs of an A/B in order: for each model, arm A then arm B, each with its share of the spend limit. */
export function planAb(config: AbConfig, models: string[] = config.models): AbRun[] {
  const runs = models.length * config.arms.length
  const share = config.maxCostTotal === undefined ? undefined : Number((config.maxCostTotal / runs).toFixed(4))
  return models.flatMap((model) =>
    config.arms.map((arm) => ({
      model,
      arm,
      config: {
        label: `${arm.label}-${slug(model)}`,
        model,
        profiles: arm.profiles,
        builtinPrompt: config.builtinPrompt,
        parallel: config.parallel,
        timeoutSec: config.timeoutSec,
        ...(share === undefined ? {} : { maxCost: share }),
      },
    })),
  )
}

/** Reads each file named in `envFromFile`. Values are returned for the agent's environment only; errors name the file, not the value. */
export function readEnvFiles(map: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, file] of Object.entries(map)) {
    const path = expandHome(file)
    if (!existsSync(path)) throw new Error(`${name}: file ${file} not found`)
    const value = readFileSync(path, "utf8").trim()
    if (!value) throw new Error(`${name}: file ${file} is empty`)
    out[name] = value
  }
  return out
}
