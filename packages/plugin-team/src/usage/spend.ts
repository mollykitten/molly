export * as UsageSpend from "./spend.js"

import type { MollyUsage } from "@opencode/schema/molly-usage"
import { RoutingSpend } from "../routing/spend.js"

/** How many days and sessions the usage page lists. */
export const DAYS = 14
export const SESSIONS = 10

/** The row of what Molly counted itself, for a key that has no endpoint of its own: spend of the day and of the month. */
export function windowsFromTotals(totals: RoutingSpend.Totals, now: number): MollyUsage.Window[] {
  return [
    { provider: "molly", window: "day", unit: "usd", used: totals.day(now), source: "spend-ledger", updatedAt: now },
    { provider: "molly", window: "month", unit: "usd", used: totals.month(now), source: "spend-ledger", updatedAt: now },
  ]
}

/** The last `DAYS` days with spend, newest first. A day with no spend is not listed. */
export function days(totals: RoutingSpend.Totals): MollyUsage.Day[] {
  return totals
    .dayList()
    .slice(0, DAYS)
    .map(([day, cost]) => ({ day, cost }))
}

/** The `SESSIONS` root sessions that spent most recently, with titles where `title` knows them. */
export function sessions(totals: RoutingSpend.Totals, title: (id: string) => string | undefined): MollyUsage.SessionCost[] {
  return totals
    .rootList()
    .filter((root) => root.cost > 0)
    .slice(0, SESSIONS)
    .map((root) => {
      const name = title(root.id)
      return { sessionID: root.id, ...(name ? { title: name } : {}), cost: root.cost, at: root.at }
    })
}
