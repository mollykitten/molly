/** A cost in US dollars: a run under a cent reads `<$0.01` rather than `$0.00`, so it never looks free. */
export function formatCost(value: number): string {
  if (value <= 0) return "$0.00"

  if (value < 0.01) return "<$0.01"

  if (value < 100) return `$${value.toFixed(2)}`

  return `$${value.toFixed(0)}`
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
