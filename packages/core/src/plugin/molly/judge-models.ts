export * as JudgeModels from "./judge-models.js"

/** A model as the judge sees it: plain strings, so this stays testable without a provider. */
export interface Candidate {
  readonly providerID: string
  readonly id: string
  /** Model metadata's family, when the provider reports one. */
  readonly family?: string
}

export interface Choice extends Candidate {
  /** False when the model shares the worker's family, so the review is less independent. */
  readonly independent: boolean
}

// The first match wins, so more specific patterns go first.
const FAMILIES: ReadonlyArray<readonly [string, RegExp]> = [
  ["kimi", /kimi|moonshot/],
  ["glm", /glm|zhipu|chatglm/],
  ["deepseek", /deepseek/],
  ["anthropic", /claude|opus|sonnet|haiku|fable/],
  ["google", /gemini|gemma/],
  ["qwen", /qwen|qwq/],
  ["mistral", /mistral|codestral|devstral|magistral/],
  ["xai", /grok/],
  ["meta", /llama/],
  ["openai", /gpt|codex|\bo[134]\b|chatgpt/],
]

/**
 * Which model line a model belongs to. Custom providers such as a gateway rarely report `family`, so the model's own
 * name decides first, then the reported family, then the provider.
 */
export function familyOf(model: Candidate): string {
  const id = model.id.toLowerCase()
  for (const [family, pattern] of FAMILIES) if (pattern.test(id)) return family
  const reported = model.family?.trim().toLowerCase()
  if (reported) return FAMILIES.find(([, pattern]) => pattern.test(reported))?.[0] ?? reported
  return model.providerID.toLowerCase()
}

/** `provider/model`, split at the first slash, since model IDs may contain more. */
export function parseRef(text: string): { providerID: string; id: string } | undefined {
  const slash = text.indexOf("/")
  if (slash <= 0 || slash === text.length - 1) return undefined
  return { providerID: text.slice(0, slash).trim(), id: text.slice(slash + 1).trim() }
}

// Auto-picked judges prefer cheap, capable families first. The advisor model is last because it is the expensive one.
const PREFERENCE = ["glm", "deepseek", "qwen", "google", "openai", "anthropic", "mistral", "xai", "meta", "kimi"]
const CHEAP = /flash|mini|haiku|lite|nano|air/

const rank = (model: Candidate) => {
  const family = PREFERENCE.indexOf(familyOf(model))
  return [family === -1 ? PREFERENCE.length : family, CHEAP.test(model.id.toLowerCase()) ? 0 : 1] as const
}

const key = (model: { providerID: string; id: string }) => `${model.providerID}/${model.id}`

/**
 * The models to try as judge, best first. Order of preference:
 * 1. the configured list, in order, from a different family than the worker's;
 * 2. any other available model from a different family, cheap and capable lines first;
 * 3. the configured list, then the others, from the worker's own family but not the worker's own model;
 * 4. the worker's own model, as a last resort, so a review still happens.
 * Only the first two tiers are independent. Models that are not available are never returned.
 */
export function choose(input: {
  readonly worker?: { readonly providerID: string; readonly id: string }
  readonly available: ReadonlyArray<Candidate>
  readonly configured: ReadonlyArray<string>
  /** Only models of the worker's provider are picked automatically. Configured models are not limited. */
  readonly sameProviderOnly?: boolean
  readonly limit?: number
}): ReadonlyArray<Choice> {
  const workerModel = input.worker && input.available.find((item) => key(item) === key(input.worker!))
  const workerFamily = input.worker ? familyOf(workerModel ?? { ...input.worker }) : undefined
  const byKey = new Map(input.available.map((item) => [key(item), item]))
  const configured = input.configured.flatMap((text) => {
    const ref = parseRef(text)
    const found = ref && byKey.get(key(ref))
    return found ? [found] : []
  })
  const others = [...input.available]
    .filter((item) => !configured.includes(item))
    .filter((item) => !input.sameProviderOnly || input.worker === undefined || item.providerID === input.worker.providerID)
    .sort((a, b) => {
      const [fa, ca] = rank(a)
      const [fb, cb] = rank(b)
      return fa - fb || ca - cb || key(a).localeCompare(key(b))
    })

  const isWorker = (item: Candidate) => input.worker !== undefined && key(item) === key(input.worker)
  const different = (item: Candidate) => workerFamily === undefined || familyOf(item) !== workerFamily
  const result: Choice[] = []
  const add = (items: ReadonlyArray<Candidate>, independent: boolean) => {
    for (const item of items) if (!result.some((seen) => key(seen) === key(item))) result.push({ ...item, independent })
  }
  add(configured.filter(different), true)
  add(others.filter(different), true)
  add([...configured, ...others].filter((item) => !different(item) && !isWorker(item)), false)
  if (input.worker && result.length === 0) add([workerModel ?? input.worker], false)
  return result.slice(0, input.limit ?? 4)
}
