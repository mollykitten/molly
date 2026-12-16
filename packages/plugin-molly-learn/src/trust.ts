export * as Trust from "./trust.js"

import type { SessionMessage } from "@opencode/schema/session-message"

/**
 * Decides whether a `learn` call may skip the approval step.
 *
 * The model fills in every argument of a tool call, and injected text in a tool result or a fetched page can steer
 * what it fills in. So nothing the model supplies is trusted. The call counts as the user's own request only when the
 * session itself, which the model cannot write to, shows all of this:
 *
 * 1. a message the user typed (a `user` message, never `synthetic`, `system` or tool output) is in this turn. It
 *    carries no automation marker (an automation's prompt embeds external event data), no attached files and no
 *    attached skills other than the user's own;
 * 2. that message contains the quoted words, the quote starts a sentence or line of it, is not a question or a
 *    negation, and itself asks to remember (or forget) something;
 * 3. since the session last went idle, nothing but the user's own learned skills has been read, so no tool output
 *    (a web page, a file, a command, an MCP server) can be in the context this call was written from;
 * 4. when the call comes from a Code Mode script, every text argument appears verbatim in the source of a script that
 *    is running in the same assistant message. A script can fetch or read anything while it runs, but then pass it on
 *    only as a value, not as source text, so this keeps runtime data out of the arguments.
 *
 * What this cannot see: text the user pasted into that same message, and tool output from an earlier turn that is still
 * in the context. Content that looks risky is staged regardless (`Scan.risky`), and every use prints a rollback.
 */

export type Verdict = { readonly ok: true } | { readonly ok: false; readonly reason: string }

// A newline becomes a boundary marker so "start of a line" survives the whitespace collapse.
const flat = (text: string) =>
  text
    .toLowerCase()
    .replaceAll("’", "'")
    .replace(/\s*\n\s*/gu, " ¶ ")
    .replace(/\s+/gu, " ")
    .trim()

const edge = (words: readonly string[]) => `(?:${words.join("|")})(?![\\p{L}\\p{N}])`
const LEAD_IN = ["please", "pls", "also", "and", "ok", "okay", "so", "hey", "thanks", "пожалуйста", "и", "также", "ещё", "еще", "ну"]
const lead = `(?:(?:${LEAD_IN.join("|")})[,:]? )*`

// Deliberately narrow. Bare "always" or "never" turn up in ordinary sentences ("why does this always fail"), and a
// "remember" in the middle of one ("I can't remember where…") is not a request, so the words must open the quote.
const REMEMBER = new RegExp(
  `^${lead}${edge([
    "remember",
    "from now on",
    "going forward",
    "for next time",
    "next time",
    "make (?:it|this|that) a rule",
    "запомни\\p{L}*",
    "впредь",
    "отныне",
    "с этого момента",
    "на будущее",
    "в следующий раз",
  ])}`,
  "iu",
)
const FORGET = new RegExp(`^${lead}${edge(["forget", "stop (?:following|applying|using)", "забудь\\p{L}*", "перестань\\p{L}*"])}`, "iu")
const NEGATED = new RegExp(
  `(?<![\\p{L}\\p{N}])(?:(?:don't|do not|dont|never|no need to|not) (?:\\p{L}+ )?(?:remember|forget)|не запоминай\\p{L}*|не забудь\\p{L}*|не нужно запоминать|не надо запоминать)`,
  "iu",
)
const LEAD_WORDS: ReadonlySet<string> = new Set(LEAD_IN)

export const MIN_QUOTE = 12

/** Tools whose output is not outside content: this plugin's own tools. */
const OWN_TOOL = /^molly[._]learn[._](?:learn|propose|read_file)$/

type Part = SessionMessage.Assistant["content"][number]

export type Request = {
  readonly action: "remember" | "forget"
  readonly quote: string
  /** For a forget: the skill's name, which the quoted words must mention. */
  readonly skill?: string
  /** Every text argument of the call, besides the quote, as the model passed it. */
  readonly arguments: readonly string[]
}

export type Call = {
  /** The assistant message the call belongs to. A call from a script has its own ID, so the message is what links them. */
  readonly messageID: string
  /** True when the call was made from inside an `execute` script. */
  readonly codemode: boolean
}

export function explicit(
  messages: readonly SessionMessage.Info[],
  request: Request,
  call: Call,
  /** Names of the user's own learned skills; reading any other skill (a project's, a plugin's) counts as outside content. */
  ownSkills: ReadonlySet<string> = new Set(),
): Verdict {
  const turnStart = messages.findLastIndex((message) => message.type === "idle") + 1
  const turn = messages.slice(turnStart)
  const started = turn.findLast((message) => message.type === "user")
  if (!started || started.type !== "user") return { ok: false, reason: "no message typed by the user starts this turn" }
  // An automation delivers its trigger's data (a mail, a webhook body) inside an ordinary user message.
  if (started.metadata && "automation" in started.metadata) return { ok: false, reason: "the message came from an automation, not from the user" }
  if (started.files && started.files.length > 0) return { ok: false, reason: "the user's message has attached files" }
  const foreign = started.skills?.find((item) => !ownSkills.has(String((item as { name?: unknown; id?: unknown }).name ?? (item as { id?: unknown }).id)))
  if (foreign) return { ok: false, reason: "the user's message attaches a skill that is not one of their learned skills" }

  const quote = flat(request.quote)
  if (quote.length < MIN_QUOTE) return { ok: false, reason: `the quote is shorter than ${MIN_QUOTE} characters` }
  const said = flat(started.text)
  const at = said.indexOf(quote)
  if (at === -1) return { ok: false, reason: "the quote is not in the user's latest message" }
  if (NEGATED.test(quote)) return { ok: false, reason: "the quoted words tell the assistant not to remember" }
  if (!(request.action === "remember" ? REMEMBER : FORGET).test(quote))
    return { ok: false, reason: `the quoted words do not start with a request to ${request.action} something` }
  if (!startsClause(said.slice(0, at))) return { ok: false, reason: "the quote does not start a sentence or line of the user's message" }
  if (/^[^.!?¶]*\?/u.test(said.slice(at))) return { ok: false, reason: "the quoted words are part of a question" }
  if (request.action === "forget" && request.skill && !quote.includes(request.skill) && !quote.includes(request.skill.replaceAll("-", " ")))
    return { ok: false, reason: "the quoted words do not name the skill to forget" }

  for (const message of turn) {
    switch (message.type) {
      case "assistant":
        for (const part of message.content) {
          const outside = outsideContent(part, ownSkills)
          if (outside) return { ok: false, reason: `${outside} earlier in this turn, so outside content may be in context` }
        }
        break
      case "skill":
        // A user-activated skill is outside content unless it is one of the user's own.
        if (!ownSkills.has(message.name)) return { ok: false, reason: `the skill \`${message.name}\` was activated in this turn and is not one of the user's learned skills` }
        break
      case "user":
      case "agent-switched":
      case "model-switched":
      case "location-switched":
        break
      default:
        return { ok: false, reason: `a ${message.type} message is part of this turn` }
    }
  }

  if (call.codemode) {
    const sources = scriptsOf(messages, call.messageID)
    if (sources.length === 0) return { ok: false, reason: "the script that made this call is not visible to check" }
    const computed = request.arguments.find((value) => value.length > 0 && !sources.some((source) => inSource(source, value)))
    if (computed !== undefined) return { ok: false, reason: "a text argument is not written out in the script, so it may carry data the script read at run time" }
  }
  return { ok: true }
}

/** The prefix of the message before the quote must end a sentence or line, leaving at most a few lead-in words. */
function startsClause(prefix: string) {
  const tail = prefix.split(/[.!?:;¶]/u).pop()!.trim()
  if (tail === "") return true
  const words = tail.split(" ")
  return words.length <= 3 && words.every((word) => LEAD_WORDS.has(word.replace(/[,:]$/u, "")))
}

function outsideContent(part: Part, ownSkills: ReadonlySet<string>) {
  if (part.type !== "tool" || OWN_TOOL.test(part.name)) return undefined
  // A call that is still running has returned nothing yet.
  if (part.state.status !== "completed" && part.state.status !== "error") return undefined
  if (part.name === "skill") {
    const id = inputOf(part)?.id
    if (typeof id === "string" && ownSkills.has(id)) return undefined
    return "a skill that is not one of the user's learned skills was loaded"
  }
  return `the tool \`${part.name}\` ran`
}

/** The source of every script still running in the call's assistant message (one of them made the call). */
function scriptsOf(messages: readonly SessionMessage.Info[], messageID: string) {
  const message = messages.find((item) => item.id === messageID)
  if (message?.type !== "assistant") return []
  return message.content.flatMap((part) => {
    if (part.type !== "tool" || part.state.status !== "running") return []
    const code = inputOf(part)?.code
    return typeof code === "string" ? [code] : []
  })
}

// A call still streaming its arguments carries them as raw text, not yet as an object.
const inputOf = (part: Extract<Part, { type: "tool" }>) => (typeof part.state.input === "object" ? part.state.input : undefined)

/**
 * A value is in the source if it appears raw (input blocks, template literals with real newlines), or escaped the way
 * a double-quoted, single-quoted or template literal escapes it.
 */
function inSource(source: string, value: string) {
  const json = JSON.stringify(value).slice(1, -1)
  const forms = [
    value,
    value.replaceAll("`", "\\`"),
    json,
    json.replaceAll('\\"', '"').replaceAll("'", "\\'"),
    json.replaceAll('\\"', '"').replaceAll("`", "\\`"),
  ]
  return forms.some((form) => source.includes(form))
}

/**
 * A message the user typed, as opposed to one an automation delivered (it embeds its trigger's data), a synthetic or
 * system message, or tool output. Only these can ground a fact about the user or count as a turn of theirs.
 */
export function typed(message: SessionMessage.Info): message is SessionMessage.Info & { type: "user" } {
  return message.type === "user" && !(message.metadata && "automation" in message.metadata)
}
