export * as Diff from "./diff.js"

/** A unified diff of two texts, line by line. Small inputs only: it builds the full LCS table. */
export function unified(before: string | null, after: string | null, label: string): string {
  const a = before === null ? [] : before.split("\n")
  const b = after === null ? [] : after.split("\n")
  if (a.at(-1) === "") a.pop()
  if (b.at(-1) === "") b.pop()

  const table = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i]![j] = a[i] === b[j] ? table[i + 1]![j + 1]! + 1 : Math.max(table[i + 1]![j]!, table[i]![j + 1]!)

  const lines: string[] = []
  let i = 0
  let j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push(` ${a[i]}`)
      i++
      j++
    } else if (j < b.length && (i === a.length || table[i]![j + 1]! >= table[i + 1]![j]!)) lines.push(`+${b[j++]}`)
    else lines.push(`-${a[i++]}`)
  }
  return [`--- ${before === null ? "/dev/null" : `a/${label}`}`, `+++ ${after === null ? "/dev/null" : `b/${label}`}`, ...lines].join("\n")
}
