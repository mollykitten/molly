import type { Tokens } from "./types"

/**
 * A spend limit for a whole run, fed live from the agents' `step_finish` events. `cost` is what the provider
 * reports (some report 0, hence the token limit); tokens are input + output + reasoning + cache writes, because
 * cache reads are cheap and would hide real spending behind a huge number.
 */
export class Budget {
  cost = 0
  tokens = 0
  exceeded = false
  reason = ""
  readonly controller = new AbortController()

  constructor(
    readonly maxCost?: number,
    readonly maxTokens?: number,
  ) {}

  get enabled() {
    return this.maxCost !== undefined || this.maxTokens !== undefined
  }

  add(cost: number, tokens: Tokens) {
    this.cost += cost
    this.tokens += tokens.input + tokens.output + tokens.reasoning + tokens.cacheWrite
    if (this.exceeded) return
    if (this.maxCost !== undefined && this.cost >= this.maxCost) this.stop(`cost $${this.cost.toFixed(4)} reached the limit of $${this.maxCost}`)
    else if (this.maxTokens !== undefined && this.tokens >= this.maxTokens) this.stop(`${this.tokens} tokens reached the limit of ${this.maxTokens}`)
  }

  private stop(reason: string) {
    this.exceeded = true
    this.reason = reason
    this.controller.abort()
  }
}

/** Feeds the budget from a stream of JSON lines that may arrive split at any byte. */
export function budgetFeed(budget: Budget): (chunk: string) => void {
  let rest = ""
  return (chunk) => {
    rest += chunk
    const lines = rest.split("\n")
    rest = lines.pop() ?? ""
    for (const line of lines) {
      if (!line.includes('"step_finish"')) continue
      try {
        const part = JSON.parse(line).part ?? {}
        const t = part.tokens ?? {}
        budget.add(Number(part.cost) || 0, {
          input: Number(t.input) || 0,
          output: Number(t.output) || 0,
          reasoning: Number(t.reasoning) || 0,
          cacheRead: Number(t.cache?.read) || 0,
          cacheWrite: Number(t.cache?.write) || 0,
        })
      } catch {
        /* a line that is not JSON carries no usage */
      }
    }
  }
}
