export type CodeSpan = { text: string; code: boolean }

/** A line cut at its backtick pairs: "Auto allowed `git status`" is plain text, then `git status` as code. An unpaired backtick stays text. */
export function codeSpans(text: string): CodeSpan[] {
  const spans: CodeSpan[] = []
  let rest = text

  while (rest.length > 0) {
    const open = rest.indexOf("`")
    const close = open === -1 ? -1 : rest.indexOf("`", open + 1)

    if (open === -1 || close === -1) {
      spans.push({ text: rest, code: false })
      break
    }

    if (open > 0) spans.push({ text: rest.slice(0, open), code: false })

    if (close > open + 1) spans.push({ text: rest.slice(open + 1, close), code: true })
    rest = rest.slice(close + 1)
  }

  return spans
}
