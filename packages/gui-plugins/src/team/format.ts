/** A cost in US dollars: a run under a cent reads `<$0.01` rather than `$0.00`, so it never looks free. */
export function formatCost(value: number): string {
  if (value <= 0) return "$0.00"

  if (value < 0.01) return "<$0.01"

  if (value < 100) return `$${value.toFixed(2)}`

  return `$${value.toFixed(0)}`
}

/**
 * What a spend on a plan with no per-token price reads: its tokens and the plan's label, `1.2M tokens · subscription`,
 * or the label alone before anything was spent.
 * When part of it was paid elsewhere, the money leads: `$0.42 · subscription · 1.9M tokens`.
 */
export function planSpend(cost: number, tokens: number, label: { plan: string; tokens: (count: string) => string }): string {
  const used = label.tokens(formatTokens(tokens))

  // A role on the plan that was never called has spent nothing: the label alone says how it would pay.
  if (cost <= 0 && tokens <= 0) return label.plan

  if (cost <= 0) return `${used} · ${label.plan}`

  return `${formatCost(cost)} · ${label.plan} · ${used}`
}

/** A token count as `842`, `12.4k` or `1.3M`. */
export function formatTokens(value: number): string {
  if (value < 1000) return String(Math.round(value))

  if (value < 1_000_000) return `${trim(value / 1000)}k`

  return `${trim(value / 1_000_000)}M`
}

function trim(value: number) {
  return (value >= 100 ? value.toFixed(0) : value.toFixed(1)).replace(/\.0$/, "")
}

/** "$0.41 of $2": what a cap line reads. With `spentOnly`, just the amount. */
export function capLine(cap: { readonly spent: number; readonly limit: number }, spentOnly = false): string {
  if (spentOnly) return formatCost(cap.spent)

  const amount = (value: number) => (value >= 10 ? "$" + value.toFixed(value >= 100 ? 0 : 1).replace(/[.]0$/, "") : "$" + value.toFixed(2))

  return amount(cap.spent) + " of " + amount(cap.limit).replace(/[.]00$/, "")
}

/** One decision as a line of the Routing section: the row the transcript shows. */
export function decisionLine(decision: { readonly text: string }): string {
  return decision.text
}
