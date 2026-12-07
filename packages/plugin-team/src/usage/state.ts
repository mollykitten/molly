export * as UsageState from "./state.js"

import type { MollyUsage } from "@opencode/schema/molly-usage"
import { RoutingSpend } from "../routing/spend.js"
import { UsageClaude } from "./claude.js"
import { UsageSpend } from "./spend.js"

/** What the server has at this moment. Each source is optional: a provider with nothing to say has no row. */
export interface Inputs {
  readonly now: number
  /** Claude's limits, kept from the SDK's events; its row is always there while Claude Agent is connected. */
  readonly claude?: UsageClaude.Limits
  /** The last answer about an OpenRouter key, or undefined when no key is connected. */
  readonly openrouter?: MollyUsage.Row
  readonly totals: RoutingSpend.Totals
  readonly title: (sessionID: string) => string | undefined
}

export function build(input: Inputs): MollyUsage.State {
  const rows: MollyUsage.Row[] = []
  if (input.claude) rows.push(input.claude.row(input.now))
  if (input.openrouter) rows.push(input.openrouter)
  // What Molly counted itself, for every provider that has no endpoint to ask (API keys of the others).
  rows.push({ provider: "molly", state: "ready", windows: UsageSpend.windowsFromTotals(input.totals, input.now) })
  return {
    rows,
    days: UsageSpend.days(input.totals),
    sessions: UsageSpend.sessions(input.totals, input.title),
    today: input.totals.day(input.now),
    month: input.totals.month(input.now),
    now: input.now,
  }
}
