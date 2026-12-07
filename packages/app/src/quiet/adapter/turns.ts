// Pure mapper from upstream session messages to the Quiet conversation view models (screens 06 and 07).
// No Solid, no i18n runtime: the caller passes `t` and the expanded/toggle state.
import { Option, Schema } from "effect"
import type { SessionMessageAssistantTool, SessionMessageInfo, SessionMessageShell } from "@opencode/client/promise"
import { readPromptPresentation } from "@/composer/comment-note"
import type { QuietActionRow, QuietBlock, QuietDiffLine, QuietTurn, Segment } from "../session/model"
import { HIDDEN_TOOLS } from "../git/view"

export type QuietTurnKey =
  | "quiet.actions.count"
  | "quiet.actions.countTime"
  | "quiet.actions.summary"
  | "quiet.reply.waiting"

export type QuietTurnsInput = {
  messages: readonly SessionMessageInfo[]
  /** Which "actions" groups are expanded, by the id of the first tool part in the group. Default collapsed. */
  expanded: ReadonlySet<string>
  onToggle: (groupID: string) => void
  /** Blocks appended to the LAST assistant turn (e.g. the live approval card) or a new turn if none. */
  tail?: readonly QuietBlock[]
  /** Whether the session is running now. The "waiting for reply" block is the caller's job, so this adds nothing here. */
  working: boolean
  /**
   * The notes other sessions leave here: what their line says (`label`), the Open button (`openLabel`), and how to open a
   * session they name (`open`: nothing for one this window cannot open, so its note has no button). Without it the notes
   * are not part of the conversation.
   */
  sessions?: { label: string; openLabel: string; open: (sessionID: string) => (() => void) | undefined }
  /** What a message that was a reply button of the next-step box says under its text. Without it such a message is plain. */
  buttonMark?: string
  /**
   * The action on the person's own messages that rewinds the conversation to one (`label` is its name). `of` answers for a
   * message: nothing for one that cannot be rewound to (not yet delivered, or in a session that is another's child).
   */
  rewind?: { label: string; of: (messageID: string) => (() => void) | undefined }
  t: (key: QuietTurnKey, params?: Record<string, string | number>) => string
}

const MAX_DIFF_LINES = 40

const MAX_OUTPUT_LINES = 40

const MAX_COMMAND = 80

const MAX_SUMMARY = 80

// Tool input and metadata arrive as open JSON: a field of the wrong type reads as absent.
type Open = Schema.Json | undefined

type Rec = { readonly [key: string]: Schema.Json }

type Tool = SessionMessageAssistantTool

const decodeRec = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json))

const decodeList = Schema.decodeUnknownOption(Schema.Array(Schema.Json))

const decodeText = Schema.decodeUnknownOption(Schema.NonEmptyString)

const decodeNumber = Schema.decodeUnknownOption(Schema.Finite)

const isString = Schema.is(Schema.String)

const isNumber = Schema.is(Schema.Number)

const str = (value: Open) => Option.getOrUndefined(decodeText(value))

const num = (value: Open) => Option.getOrUndefined(decodeNumber(value))

const rec = (value: Open) => Option.getOrUndefined(decodeRec(value))

function clip(text: string, max: number) {
  return text.length > max ? text.slice(0, max - 1).trimEnd() + "…" : text
}

function basename(path: string) {
  return path.split(/[\\/]/).filter(Boolean).at(-1) ?? path
}

// --- tool state -----------------------------------------------------------------------------------------------------

/** The agent's plan tool: the plan block draws it, the transcript does not. */
export const PLAN_TOOL = "update_plan"

function toolInput(tool: Tool): Rec {
  const state = tool.state

  if (state.status !== "streaming") return state.input

  try {
    return rec(JSON.parse(state.input)) ?? {}
  } catch {
    return {}
  }
}

function toolMetadata(tool: Tool): Rec {
  return "metadata" in tool.state ? (tool.state.metadata ?? {}) : {}
}

function toolOutput(tool: Tool) {
  const state = tool.state

  if (state.status === "running") return str(state.metadata.output)

  if (state.status !== "completed") return undefined
  const text = state.content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n")

  return text || undefined
}

const inputPath = (input: Rec) => str(input.path) ?? str(input.filePath)

// --- text -----------------------------------------------------------------------------------------------------------

/** The first sentence of a text part, without markup, the trailing period or colon, at most 80 characters. */
function firstSentence(text: string) {
  const line = text
    .trim()
    .split("\n")[0]
    .replace(/^\s*(#{1,6}|>|[-*]|\d+\.)\s+/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*~]+/g, "")
    .trim()

  const sentence = (/^(.+?[.!?])(?=\s|$)/.exec(line)?.[1] ?? line).replace(/[.:]+$/, "").trim()

  return sentence ? clip(sentence, MAX_SUMMARY) : undefined
}

// --- diffs ----------------------------------------------------------------------------------------------------------

type FileChange = { file: string; additions: number; deletions: number; lines: QuietDiffLine[] }

const lineCount = (lines: readonly QuietDiffLine[], kind: QuietDiffLine["kind"]) =>
  lines.filter((line) => line.kind === kind).length

/** The hunks of a unified diff as ctx/add/del lines; headers and "\ No newline" markers are dropped. */
function parsePatch(patch: string): QuietDiffLine[] {
  const source = patch.split("\n")
  const lines: QuietDiffLine[] = []
  let index = 0

  while (index < source.length) {
    const header = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(source[index])
    index++

    if (!header) continue
    let oldLeft = header[1] === undefined ? 1 : Number(header[1])
    let newLeft = header[2] === undefined ? 1 : Number(header[2])

    while (index < source.length && (oldLeft > 0 || newLeft > 0 || source[index].startsWith("\\"))) {
      const line = source[index++]
      const mark = line[0]

      if (mark === "\\") continue

      if (mark === "+") {
        lines.push({ kind: "add", text: line.slice(1) })
        newLeft--
      } else if (mark === "-") {
        lines.push({ kind: "del", text: line.slice(1) })
        oldLeft--
      } else {
        lines.push({ kind: "ctx", text: line.slice(1) })
        oldLeft--
        newLeft--
      }
    }
  }

  return lines
}

function splitLines(text: string) {
  if (!text) return []

  return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n")
}

/** Old to new content: the common leading and trailing lines are context, the middle is deleted then added. */
function diffContent(before: string, after: string): QuietDiffLine[] {
  const a = splitLines(before)
  const b = splitLines(after)
  let start = 0

  while (start < a.length && start < b.length && a[start] === b[start]) start++
  let end = 0

  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++

  return [
    ...a.slice(0, start).map((text): QuietDiffLine => ({ kind: "ctx", text })),
    ...a.slice(start, a.length - end).map((text): QuietDiffLine => ({ kind: "del", text })),
    ...b.slice(start, b.length - end).map((text): QuietDiffLine => ({ kind: "add", text })),
    ...a.slice(a.length - end).map((text): QuietDiffLine => ({ kind: "ctx", text })),
  ]
}

/** What a file-changing tool did, from its metadata files, else from its input. */
function fileChanges(tool: Tool): FileChange[] {
  const input = toolInput(tool)
  const files = Option.getOrElse(decodeList(toolMetadata(tool).files), () => [])

  if (files.length > 0) {
    return files.flatMap((value): FileChange[] => {
      const item = rec(value)
      const file = item && str(item.file)

      if (!item || !file) return []
      const lines = parsePatch(str(item.patch) ?? "")

      return [
        {
          file,
          additions: num(item.additions) ?? lineCount(lines, "add"),
          deletions: num(item.deletions) ?? lineCount(lines, "del"),
          lines,
        },
      ]
    })
  }

  const file = inputPath(input)

  if (!file) return []

  const oldString = input.oldString
  const newString = input.newString
  const content = input.content

  if (tool.name === "edit" && isString(oldString) && isString(newString)) {
    const lines = diffContent(oldString, newString)

    return [{ file, additions: lineCount(lines, "add"), deletions: lineCount(lines, "del"), lines }]
  }

  if (tool.name === "write" && isString(content)) {
    const lines = diffContent("", content)

    return [{ file, additions: lines.length, deletions: 0, lines }]
  }

  return []
}

/** Lines shown on the card: context kept only one line around changes, at most 40 lines. */
function visibleLines(lines: readonly QuietDiffLine[]) {
  const isChange = (i: number) => lines[i] !== undefined && lines[i].kind !== "ctx"
  const kept = lines.filter((line, i) => line.kind !== "ctx" || isChange(i - 1) || isChange(i + 1))

  return kept.slice(0, MAX_DIFF_LINES)
}

// --- rows -----------------------------------------------------------------------------------------------------------

const EDIT_TOOLS = new Set(["edit", "write", "apply_patch", "patch"])

const FIND_TOOLS = new Set(["glob", "grep", "list"])

const RUN_TOOLS = new Set(["bash", "shell"])

const WEB_TOOLS = new Set(["webfetch", "websearch"])

const AGENT_TOOLS = new Set(["task", "subagent"])

function editDetail(tool: Tool): readonly Segment[] {
  const changes = fileChanges(tool)
  const input = toolInput(tool)
  const additions = changes.reduce((sum, change) => sum + change.additions, 0)
  const deletions = changes.reduce((sum, change) => sum + change.deletions, 0)

  const name =
    changes.length > 1
      ? `${changes.length} files`
      : basename(changes[0]?.file ?? inputPath(input) ?? tool.name)

  const detail: Segment[] = [additions || deletions ? `${name} ` : name]

  if (additions) detail.push({ text: `+${additions}`, tone: "accent" })

  if (additions && deletions) detail.push(" ")

  if (deletions) detail.push({ text: `−${deletions}`, tone: "del" })

  return detail
}

function placeCount(name: string, metadata: Rec) {
  if (name === "grep") return num(metadata.matches)

  if (name === "glob") return num(metadata.count)

  return undefined
}

function findDetail(tool: Tool): readonly Segment[] {
  const input = toolInput(tool)
  const metadata = toolMetadata(tool)
  const target = str(input.pattern) ?? str(input.path) ?? "/"
  const places = placeCount(tool.name, metadata)

  if (places === undefined) return [target]

  // The unit words are not i18n keys yet; the adapter only has the four turn keys.
  return [`${target} `, { text: `· ${places} ${tool.name === "grep" ? "matches" : "places"}`, tone: "muted" }]
}

function summarizeInput(input: Rec) {
  for (const key of ["path", "filePath", "pattern", "command", "query", "url", "description", "name", "id", "code"]) {
    const value = str(input[key])

    if (value) return clip(value.trim().split("\n")[0], 60)
  }

  const first = Object.values(input)
    .map(str)
    .find((value) => value !== undefined)

  return first === undefined ? undefined : clip(first.trim().split("\n")[0], 60)
}

function commandOf(tool: Tool) {
  return str(toolInput(tool).command) ?? str(toolMetadata(tool).command)
}

function toolRow(tool: Tool): QuietActionRow {
  const name = tool.name
  const input = toolInput(tool)

  if (name === "read") return { label: "read", detail: [inputPath(input) ?? ""] }

  if (FIND_TOOLS.has(name)) return { label: "find", detail: findDetail(tool) }

  if (EDIT_TOOLS.has(name)) return { label: "edit", detail: editDetail(tool) }

  if (RUN_TOOLS.has(name)) {
    const command = commandOf(tool)?.trim().split("\n")[0] ?? ""

    return { label: "run", detail: [clip(command, MAX_COMMAND)] }
  }

  if (WEB_TOOLS.has(name)) return { label: "web", detail: [str(input.url) ?? str(input.query) ?? ""] }

  if (AGENT_TOOLS.has(name)) return { label: "agent", detail: [str(input.description) ?? str(input.agent) ?? ""] }
  const summary = summarizeInput(input)

  return { label: name, detail: summary ? [summary] : [] }
}

// --- result blocks --------------------------------------------------------------------------------------------------

const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g

function tailLines(output: string) {
  const lines = output.replace(ANSI, "").trimEnd().split("\n")

  return lines.slice(-MAX_OUTPUT_LINES).join("\n")
}

function exitStatus(exit: Open, timeout?: boolean) {
  if (timeout === true) return "timeout"

  if (isNumber(exit) || isString(exit)) return `exit ${exit}`

  return undefined
}

/** The result blocks a completed tool adds after its group: the diff card of an edit, the output of a command. */
function resultBlocks(tool: Tool): QuietBlock[] {
  if (tool.state.status !== "completed") return []

  if (EDIT_TOOLS.has(tool.name)) {
    return fileChanges(tool).flatMap((change): QuietBlock[] => {
      const lines = visibleLines(change.lines)

      return lines.some((line) => line.kind !== "ctx") ? [{ type: "diff", file: change.file, lines }] : []
    })
  }

  if (RUN_TOOLS.has(tool.name)) {
    const output = toolOutput(tool)?.replace(ANSI, "").trim()
    const command = commandOf(tool)

    if (!output || !command) return []
    const metadata = toolMetadata(tool)

    return [
      {
        type: "shell",
        command,
        status: exitStatus(metadata.exit, metadata.timeout === true),
        output: tailLines(output),
      },
    ]
  }

  return []
}

// --- turns ----------------------------------------------------------------------------------------------------------

function actionsBlock(tools: readonly Tool[], preceding: string | undefined, input: QuietTurnsInput): QuietBlock {
  const groupID = tools[0].id
  const open = input.expanded.has(groupID)
  const count = tools.length

  const durations = tools.flatMap((tool) =>
    tool.time.completed === undefined ? [] : [Math.max(0, tool.time.completed - tool.time.created)],
  )

  let label: string

  if (open) {
    label = durations.length
      ? input.t("quiet.actions.countTime", {
          count,
          seconds: Math.round(durations.reduce((sum, ms) => sum + ms, 0) / 1000),
        })
      : input.t("quiet.actions.count", { count })
  } else {
    const summary = preceding === undefined ? undefined : firstSentence(preceding)
    label = summary
      ? input.t("quiet.actions.summary", { summary, count })
      : input.t("quiet.actions.count", { count })
  }

  return { type: "actions", label, open, rows: tools.map(toolRow), onToggle: () => input.onToggle(groupID) }
}

function assistantBlocks(
  message: Extract<SessionMessageInfo, { type: "assistant" }>,
  input: QuietTurnsInput,
  /** Whether this is the message the session is writing now, so its last text part may still grow. */
  live: boolean,
) {
  const content = message.content
  const blocks: QuietBlock[] = []
  let index = 0

  while (index < content.length) {
    const part = content[index]

    if (part.type === "reasoning") {
      index++
    } else if (part.type === "text") {
      const id = `${message.id}:${index}`

      index++

      // Only the last part of the message can still grow: a part that something follows (a reasoning part or a tool call
      // starts after it) is complete, so it is drawn settled and its renderer is not kept live.
      if (part.text.trim()) blocks.push({ type: "markdown", id, text: part.text, streaming: live && index === content.length })
    } else {
      const tools: Tool[] = []

      while (index < content.length) {
        const next = content[index]

        // A tool that is shown some other way is no row of the actions group: the plan has its own place under the last message,
        // and `wrap_up` is the next-step box.
        if (next.type === "tool") {
          if (next.name !== PLAN_TOOL && !HIDDEN_TOOLS.has(next.name)) tools.push(next)
        } else if (next.type !== "reasoning") break
        index++
      }

      if (tools.length === 0) continue

      // The text right before the run, skipping reasoning, names what the actions were for.
      const before = content.slice(0, content.indexOf(tools[0])).findLast((item) => item.type !== "reasoning")
      blocks.push(actionsBlock(tools, before?.type === "text" ? before.text : undefined, input))

      for (const tool of tools) blocks.push(...resultBlocks(tool))
    }
  }

  return blocks
}

function shellStatus(message: SessionMessageShell) {
  if (message.status === "running") return "running"

  if (message.status === "exited") return exitStatus(message.exit) ?? "exited"

  return message.status
}

/**
 * What the user bubble shows. A message that carried comment notes (a Design comment, a browser element) holds, for the
 * model, a long sentence around the note's data; the bubble shows what the user saw in the composer: their own text, then
 * each note as its chip label and comment.
 */
export function userText(message: { readonly text: string; readonly metadata?: unknown }): string {
  // SAFETY: the reader decodes the metadata (a record the host stored with the prompt) and returns nothing for any other shape.
  const presentation = readPromptPresentation(message.metadata as Parameters<typeof readPromptPresentation>[0])
  const notes = presentation?.comments.flatMap((comment) => (comment.type === "note" ? [comment] : [])) ?? []

  if (!presentation || notes.length === 0) return message.text

  const lines = notes.map((note) => (note.comment.trim() ? `${note.label}: ${note.comment}` : note.label))

  return [presentation.displayText.trim(), ...lines].filter(Boolean).join("\n")
}

/** What a reply button of the next-step box stamps on the message it sends (`quiet/git/state.ts`). */
export const REPLY_SOURCE = "molly.git.reply"

export function isButtonReply(metadata: Open): boolean {
  return rec(metadata)?.source === REPLY_SOURCE
}

/** What the sub-sessions plugin stamps on the notes it writes into a session (`SOURCE` in plugin-team/src/sessions/safety.ts). */
const SESSION_NOTE_SOURCE = "molly.session"

const NOTE_SESSION = /\bsessionID="(ses_[A-Za-z0-9]{26})"/

/**
 * The note another session left here (a sub-session finished a turn, a parent wrote to it), as a line for the
 * conversation: the short description the plugin writes and the session it names. Any other synthetic message, and a note
 * with no description, is not part of the conversation.
 */
export function sessionNote(message: { readonly text: string; readonly description?: string; readonly metadata?: unknown }) {
  // SAFETY: a record the plugin stored with the message; any other shape reads as having no source.
  const source = rec(message.metadata as Open)?.source

  const text = message.description?.trim()

  if (source !== SESSION_NOTE_SOURCE || !text) return undefined

  return { text: clip(text.split("\n")[0], 160), sessionID: NOTE_SESSION.exec(message.text)?.[1] }
}

/** What the sandbox plugin stamps on the line it writes when a model, not a person, answered a permission question (`molly.permission`). */
const PERMISSION_NOTE_SOURCE = "molly.permission"

/**
 * The quiet line of a permission answer given in Auto mode ("Auto allowed `git status`", "Auto declined: writes outside the
 * folder"): the text the plugin wrote and whether it allowed or declined. Anything else, or a line with no description, is
 * not part of the conversation.
 */
export function permissionNote(message: { readonly description?: string; readonly metadata?: unknown }) {
  // SAFETY: a record the plugin stored with the message; any other shape reads as having no source.
  const metadata = rec(message.metadata as Open)
  const text = message.description?.trim()

  if (metadata?.source !== PERMISSION_NOTE_SOURCE || !text) return undefined

  return { text: clip(text.split("\n")[0], 240), tone: metadata.decision === "deny" ? ("deny" as const) : ("allow" as const) }
}

export function buildQuietTurns(input: QuietTurnsInput): QuietTurn[] {
  const turns: QuietTurn[] = []

  // The message being written is the last one. A user or shell message after an assistant message means that one is done.
  const writing = input.working ? input.messages.at(-1) : undefined

  for (const message of input.messages) {
    if (message.type === "user") {
      if (message.text.trim()) {
        const turn: Extract<QuietTurn, { type: "user" }> = { type: "user", id: message.id, text: userText(message) }

        // A reply button of the next-step box is sent as the person's message; the bubble says it was a button.
        if (input.buttonMark && isButtonReply(message.metadata)) turn.via = input.buttonMark

        const rewind = input.rewind?.of(message.id)

        if (input.rewind && rewind) turn.rewind = { label: input.rewind.label, onSelect: rewind }
        turns.push(turn)
      }
    } else if (message.type === "assistant") {
      const blocks = assistantBlocks(message, input, message === writing)

      if (blocks.length) turns.push({ type: "assistant", id: message.id, blocks })
    } else if (message.type === "synthetic") {
      const answer = permissionNote(message)

      if (answer) {
        turns.push({
          type: "assistant",
          id: message.id,
          blocks: [{ type: "decision", id: message.id, text: answer.text, tone: answer.tone }],
        })

        continue
      }

      const note = input.sessions ? sessionNote(message) : undefined

      if (note && input.sessions) {
        const open = note.sessionID ? input.sessions.open(note.sessionID) : undefined

        turns.push({
          type: "assistant",
          id: message.id,
          blocks: [
            {
              type: "note",
              id: message.id,
              label: input.sessions.label,
              text: note.text,
              open: open ? { label: input.sessions.openLabel, onSelect: open } : undefined,
            },
          ],
        })
      }
    } else if (message.type === "shell") {
      const output = message.output?.output.replace(ANSI, "").trim()

      const block: Extract<QuietBlock, { type: "shell" }> = {
        type: "shell",
        command: message.command,
        status: shellStatus(message),
      }

      if (output) block.output = tailLines(output)
      turns.push({ type: "assistant", id: message.id, blocks: [block] })
    }
  }

  if (input.tail?.length) {
    const last = turns.at(-1)

    if (last?.type === "assistant") turns[turns.length - 1] = { ...last, blocks: [...last.blocks, ...input.tail] }
    else turns.push({ type: "assistant", id: "tail", blocks: input.tail })
  }

  return turns
}
