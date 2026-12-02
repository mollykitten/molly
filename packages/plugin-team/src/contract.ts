export * as ReportContract from "./contract.js"

/** How a role finished: all of it, part of it, or not at all because it needs an answer. */
export type Verdict = "done" | "partial" | "stop"

export const verdicts: readonly Verdict[] = ["done", "partial", "stop"]

/** A role's report split at its contract: the verdict on the first line, the rest as detail. */
export interface Report {
  readonly verdict: Verdict
  /** What follows the verdict on the first line: what is missing for `partial`, the question for `stop`, a summary for `done`. */
  readonly note: string
  /** Everything after the first line. */
  readonly detail: string
}

/**
 * The contract every role report follows. It is appended to each role's instructions, so the brain can read the
 * outcome from the first line of a `<background-result>` without reading the whole report.
 */
export const instructions = [
  "Report contract (the brain reads only the first line to decide what to do next):",
  "- The FIRST line of your final message is the verdict, in one of three forms:",
  "  `done` or `done: <one-sentence outcome>`,",
  "  `partial: <what is not done>`,",
  "  `stop: <the one question you need answered>`.",
  "- Put nothing before that line: no greeting, no heading, no markdown emphasis.",
  "- After it, give the evidence the task asked for (facts with `path:line`, changed files, command results), then what is left or uncertain.",
  "- If a long report does not fit, keep the verdict line and the key points in the message and say where the rest is.",
].join("\n")

const first = /^[\s>*_`#-]*(done|partial|stop)\b[\s*_`]*(?:[:—–-]\s*([^\n]*)|(?=\n|$))/i

/** Splits a role's final message into verdict, note and detail. Returns undefined when the first line breaks the contract. */
export function parse(text: string): Report | undefined {
  const body = text.replace(/^\s*\n/, "")
  const newline = body.indexOf("\n")
  const line = newline === -1 ? body : body.slice(0, newline)
  const match = first.exec(line)
  if (!match) return undefined
  const verdict = match[1]!.toLowerCase() as Verdict
  const note = (match[2] ?? "").replace(/[*_`\s]+$/, "").trim()
  // `partial` and `stop` are only useful with their reason: `partial` without what is missing is still honored,
  // but the note stays empty so the caller can see the report was thin.
  return { verdict, note, detail: newline === -1 ? "" : body.slice(newline + 1).trim() }
}

/** A `<background-result>` message the brain receives when a subagent goes idle. */
export interface BackgroundResult {
  readonly kind: string
  readonly sessionID: string
  readonly state: string
  readonly description: string
  readonly body: string
}

const tag = /<background-result\b([^>]*)>([\s\S]*?)<\/background-result>/
const attribute = (attributes: string, name: string) =>
  new RegExp(`\\b${name}=(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`).exec(attributes)?.slice(1).find((value) => value !== undefined) ?? ""

/** Reads the attributes and the body of a `<background-result>` block; undefined when the text holds none. */
export function parseBackgroundResult(text: string): BackgroundResult | undefined {
  const match = tag.exec(text)
  if (!match) return undefined
  const attributes = match[1] ?? ""
  return {
    kind: attribute(attributes, "kind"),
    sessionID: attribute(attributes, "sessionID"),
    state: attribute(attributes, "state"),
    description: attribute(attributes, "description"),
    body: (match[2] ?? "").trim(),
  }
}

/** The report inside a `<background-result>`, when its body follows the contract. */
export function reportOf(text: string): Report | undefined {
  const result = parseBackgroundResult(text)
  return parse(result ? result.body : text)
}
