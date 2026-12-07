// The logic of the live turn's pieces, apart from the DOM so it can be tested on its own (`live-logic.test.ts`).

/** Whole seconds from `from` to `to` (epoch milliseconds), never below zero: a clock that runs a little behind reads 0. */
export function elapsedSeconds(from: number, to: number) {
  return Math.max(0, Math.floor((to - from) / 1000))
}

/**
 * Tokens in thousands, as the status line shows them before its "k": "0.3", "18.4", "245". One decimal while that stays
 * under a hundred, whole thousands above; none at all reads "0", a few read "0.1". `locale` picks the decimal mark ("0,3" in Russian).
 */
export function thousands(tokens: number, locale?: string) {
  if (!(tokens > 0)) return new Intl.NumberFormat(locale).format(0)
  // A few tokens read as the least the line can show, never "0.0" after "0".
  const value = Math.max(tokens / 1000, 0.1)
  const digits = Math.round(value * 10) / 10 < 100 ? 1 : 0

  return new Intl.NumberFormat(locale, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
}

/**
 * Whether a button that changes its job (Send turning into Stop) should play its swap. The first label seen is where it
 * starts, not a change; after that every new label is one. `seen` takes the label now on screen (`null`: the button has none
 * or is gone) and says whether it changed.
 */
export function createSwapTracker() {
  let last: string | null | undefined

  return {
    seen(label: string | null) {
      const changed = last !== undefined && label !== null && label !== last

      if (label !== null) last = label

      return changed
    },
  }
}
