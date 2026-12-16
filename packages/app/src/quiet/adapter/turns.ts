// Pure mapper from upstream session messages to the Quiet conversation view models (screens 06 and 07).
// No Solid, no i18n runtime: the caller passes `t` and the expanded/toggle state.
import type { LearnedNotice } from "./learned-map"
import { Option, Schema } from "effect"
import type {
  PromptAttachment,
  SessionMessageAssistantTool,
  SessionMessageInfo,
  SessionMessageShell,
} from "@opencode/client/promise"
import { attached } from "@opencode/session-ui/message-file"
import { readPromptPresentation } from "@/composer/comment-note"
import type {
  QuietBlock,
  QuietDiffLine,
  QuietStep,
  QuietStepKind,
  QuietThinking,
  QuietTurn,
  QuietTurnStats,
} from "../session/model"
import { HIDDEN_TOOLS } from "../git/view"
import { unwrapErrorMessage } from "@opencode/session-ui/timeline/projection"
import { followProgress, markedTail, testFraction, testProgress, type FollowedProgress, type TestProgress } from "./progress"

/** The summary's part for each kind of step: "read 2 files". Its text depends on the count. */
type SummaryKey = `quiet.live.summary.${QuietStepKind}`

export type QuietTurnKey =
  | `quiet.live.verb.${QuietStepKind}`
  | SummaryKey
  | "quiet.live.files"
  | "quiet.live.findIn"
  | "quiet.live.thinking"
  | "quiet.live.done"
  | "quiet.live.stopped"
  | "quiet.live.failed"
  | "quiet.status.working"
  | "quiet.status.writing"
  | "quiet.status.done"
  | "quiet.status.stopped"
  | "quiet.status.failed"
  | "quiet.reply.waiting"
  | ErrorTitleKey

/** What went wrong with a turn, in a few words, by the kind of error the server named. */
type ErrorTitleKey =
  | "quiet.turnError.limit"
  | "quiet.turnError.auth"
  | "quiet.turnError.unreachable"
  | "quiet.turnError.model"
  | "quiet.turnError.spend"
  | "quiet.turnError.provider"
  | "quiet.turnError.turn"

/** The keys whose text depends on `count`: the caller picks the plural form for them. */
export const COUNTED_KEYS: ReadonlySet<QuietTurnKey> = new Set<QuietTurnKey>([
  "quiet.live.summary.read",
  "quiet.live.summary.find",
  "quiet.live.summary.edit",
  "quiet.live.summary.run",
  "quiet.live.summary.web",
  "quiet.live.summary.agent",
  "quiet.live.summary.tool",
  "quiet.live.files",
])

export type QuietTurnsInput = {
  messages: readonly SessionMessageInfo[]
  /** What the learner changed on its own because of this session: a line in the conversation at the time it happened. */
  learned?: readonly LearnedNotice[]
  /**
   * What the reader has opened: a group of steps (by its first tool call's id), a step's result (`step:<id>`), the reasoning
   * under "Thinking" (`think:<first message id of the turn>`). Default closed.
   */
  expanded: ReadonlySet<string>
  onToggle: (key: string) => void
  /** What the running commands have printed so far, by tool call id: the server streams no output, the caller follows it. */
  outputs?: ReadonlyMap<string, string>
  /** The session's folder: a path inside it is shown relative to it. */
  directory?: string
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
  /** Opens a web address from the text of an error the way the app opens pages outside it. */
  openLink?: (href: string) => void
  t: (key: QuietTurnKey, params?: Record<string, string | number>) => string
}

const MAX_DIFF_LINES = 40

const MAX_OUTPUT_LINES = 40

const MAX_COMMAND = 80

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

  if (state.status !== "completed") return undefined
  const text = state.content.flatMap((item) => (item.type === "text" ? [item.text] : [])).join("\n")

  return text || undefined
}

const inputPath = (input: Rec) => str(input.path) ?? str(input.filePath)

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

// --- output --------------------------------------------------------------------------------------------------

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

// --- steps ----------------------------------------------------------------------------------------------------------

const EDIT_TOOLS = new Set(["edit", "write", "apply_patch", "patch"])

const FIND_TOOLS = new Set(["glob", "grep", "list"])

const RUN_TOOLS = new Set(["bash", "shell"])

const WEB_TOOLS = new Set(["webfetch", "websearch"])

const AGENT_TOOLS = new Set(["task", "subagent"])

const KINDS: readonly QuietStepKind[] = ["read", "find", "edit", "run", "web", "agent", "tool"]

function kindOf(name: string): QuietStepKind {
  if (name === "read") return "read"

  if (FIND_TOOLS.has(name)) return "find"

  if (EDIT_TOOLS.has(name)) return "edit"

  if (RUN_TOOLS.has(name)) return "run"

  if (WEB_TOOLS.has(name)) return "web"

  if (AGENT_TOOLS.has(name)) return "agent"

  return "tool"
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

/** A path as the session sees it: inside the session's folder, relative to it. */
function relative(path: string, directory: string | undefined) {
  if (!directory) return path
  const root = directory.replace(/[\\/]+$/, "")

  return path.startsWith(root + "/") || path.startsWith(root + "\\") ? path.slice(root.length + 1) : path
}

function targetOf(tool: Tool, kind: QuietStepKind, input: QuietTurnsInput, changes: readonly FileChange[]) {
  const args = toolInput(tool)
  const path = (value: string | undefined) => (value === undefined ? undefined : relative(value, input.directory))

  if (kind === "read") return path(inputPath(args)) ?? ""

  if (kind === "find") {
    const pattern = str(args.pattern)
    const where = path(str(args.path))

    if (pattern && where && tool.name !== "list") return input.t("quiet.live.findIn", { pattern, path: where })

    return pattern ?? where ?? "/"
  }

  if (kind === "edit") {
    if (changes.length > 1) return input.t("quiet.live.files", { count: changes.length })

    return path(changes[0]?.file ?? inputPath(args)) ?? ""
  }

  if (kind === "run") return clip(commandOf(tool)?.trim().split("\n")[0] ?? "", MAX_COMMAND)

  if (kind === "web") return str(args.url) ?? str(args.query) ?? ""

  if (kind === "agent") return str(args.description) ?? str(args.agent) ?? ""
  const summary = summarizeInput(args)

  return summary ? `${tool.name} ${summary}` : tool.name
}

/** A command that ended with a non-zero exit code failed, even though the tool call itself completed. */
function exitFailed(tool: Tool) {
  const exit = toolMetadata(tool).exit

  return (isNumber(exit) && exit !== 0) || toolMetadata(tool).timeout === true
}

function stepStatus(tool: Tool, kind: QuietStepKind): QuietStep["status"] {
  const status = tool.state.status

  if (status === "streaming" || status === "running") return "running"

  if (status === "error") return "failed"

  return kind === "run" && exitFailed(tool) ? "failed" : "done"
}

/** What a command printed: all of it once it is done, what has come so far while it runs (the caller follows the shell). */
function outputOf(tool: Tool, input: QuietTurnsInput) {
  if (tool.state.status === "running" || tool.state.status === "streaming") return input.outputs?.get(tool.id)

  return toolOutput(tool) ?? (tool.state.status === "error" ? tool.state.error.message : undefined)
}

function progressNote(progress: TestProgress, status: QuietStep["status"]): QuietStep["note"] {
  const count = progress.total === undefined ? `${progress.passed}` : `${progress.passed}/${progress.total}`

  // Only failures so far and no total: a runner that prints only what fails says how many did.
  if (status === "running" && progress.total === undefined && progress.passed === 0) return { text: `${progress.failed} ✗`, tone: "del" }

  if (status === "running") return { text: count }

  // A run that ended without a line the reader knows says nothing rather than "0 ✓".
  if (progress.passed + progress.failed === 0) return undefined

  if (status === "failed" || progress.failed > 0) return { text: `${count} ✗`, tone: "del" }

  return { text: `${count} ✓` }
}

function editNote(changes: readonly FileChange[]): QuietStep["note"] {
  const additions = changes.reduce((sum, change) => sum + change.additions, 0)
  const deletions = changes.reduce((sum, change) => sum + change.deletions, 0)
  const text = [additions ? `+${additions}` : "", deletions ? `−${deletions}` : ""].filter(Boolean).join(" ")

  return text ? { text } : undefined
}

/** What a finished step leaves to look at, under its row: the diff of an edit, the output of a command. */
function resultBlocks(tool: Tool, kind: QuietStepKind, input: QuietTurnsInput, changes: readonly FileChange[]): QuietBlock[] {
  if (tool.state.status === "running" || tool.state.status === "streaming") return []

  if (kind === "edit") {
    return changes.flatMap((change): QuietBlock[] => {
      const lines = visibleLines(change.lines)

      return lines.some((line) => line.kind !== "ctx") ? [{ type: "diff", file: relative(change.file, input.directory), lines }] : []
    })
  }

  if (kind === "run") {
    const output = outputOf(tool, input)?.replace(ANSI, "").trim()
    const command = commandOf(tool)

    if (!output || !command) return []
    const metadata = toolMetadata(tool)

    return [{ type: "shell", command, status: exitStatus(metadata.exit, metadata.timeout === true), output: tailLines(output) }]
  }

  return []
}

/**
 * The progress of the commands that run now, by tool call id, followed across the reads of their output (`followProgress`): a
 * long run's window loses its start, and the counts carry on from what was read before. Read again only when the output
 * changed; a command's entry goes when it ends. `start` is how the run's output began, to know a new run under the same call.
 */
const followed = new Map<string, { output: string | undefined; state: FollowedProgress; start: string }>()

const FOLLOWED_LIMIT = 50

/** A running command's progress so far (`id` is its tool call's), carried across the reads of its output. Exported for tests. */
export function runningProgress(id: string, command: string | undefined, output: string | undefined) {
  const key = `${id}\u0000${command ?? ""}`
  const kept = followed.get(key)

  if (kept && kept.output === output) return kept.state.progress

  // A new run under the same call prints from the start again: its output begins the way the run's first read did, where the
  // last read began elsewhere (the window had slid); or, while the window still holds the run's start, it neither begins like
  // the last read nor holds its end. A window that slid, even when it came back a character shorter (it keeps surrogate pairs
  // whole), holds the end of the last read, and goes on.
  const again =
    kept !== undefined &&
    output !== undefined &&
    !output.startsWith(kept.state.head) &&
    ((kept.start !== "" && output.startsWith(kept.start)) || (!kept.state.cut && !output.includes(kept.state.seam)))

  const previous = again ? undefined : kept?.state

  const state = followProgress(previous, command, output)
  const start = previous === undefined || kept?.start === "" ? state.head : (kept?.start ?? state.head)

  followed.delete(key)
  followed.set(key, { output, state, start })

  // A command left running by a turn that never ended it is not read again; its entry goes with the oldest.
  if (followed.size > FOLLOWED_LIMIT) followed.delete(followed.keys().next().value!)

  return state.progress
}

/** A test run's counts, once there are any: a runner that prints nothing per test (bun test into a pipe) has none until its end. */
function counted(progress: TestProgress | undefined) {
  return progress && (progress.passed + progress.failed > 0 || progress.total !== undefined) ? progress : undefined
}

/** A step as the tool makes it, before the reader's open rows are put on it. */
function stepOf(tool: Tool, input: QuietTurnsInput): QuietStep {
  const kind = kindOf(tool.name)
  const status = stepStatus(tool, kind)
  const changes = kind === "edit" ? fileChanges(tool) : []
  const step: QuietStep = { id: tool.id, kind, verb: input.t(`quiet.live.verb.${kind}`), target: targetOf(tool, kind, input, changes), status }

  if (kind === "edit") step.note = editNote(changes)

  if (kind === "run") {
    const output = outputOf(tool, input)
    const command = commandOf(tool)
    const running = status === "running"
    const progress = counted(running ? runningProgress(tool.id, command, output) : testProgress(command, output))
    const startedAt = tool.time.ran ?? tool.time.created

    if (!running) followed.delete(`${tool.id}\u0000${command ?? ""}`)

    if (progress) step.note = progressNote(progress, status)
    else if (running) step.startedAt = startedAt

    if (running) {
      const lines = markedTail(output)

      if (lines.length || progress) {
        step.tail = { lines, startedAt }

        if (progress) step.tail.meter = { fraction: testFraction(progress), label: progressNote(progress, status)?.text ?? "" }
      }
    }
  }

  const result = resultBlocks(tool, kind, input, changes)

  if (result.length) step.result = result

  return step
}

/** Code Mode: the model writes a script and the script calls the tools. */
const SCRIPT_TOOL = "execute"

const decodeScriptCall = Schema.decodeUnknownOption(
  Schema.Struct({
    tool: Schema.String,
    status: Schema.Literals(["running", "completed", "error"]),
    input: Schema.optionalKey(Schema.Record(Schema.String, Schema.Json)),
  }),
)

/** The calls a Code Mode script made, in order. `execute` streams them in its metadata rather than as tool parts of their own. */
function scriptCalls(tool: Tool) {
  if (tool.name !== SCRIPT_TOOL) return []

  return Option.getOrElse(decodeList(toolMetadata(tool).toolCalls), () => []).flatMap((call) => Option.toArray(decodeScriptCall(call)))
}

/** The steps of one tool call, before the reader's open rows are put on them (see `stepsOf`). */
function buildSteps(tool: Tool, input: QuietTurnsInput): QuietStep[] {
  const calls = scriptCalls(tool)
  // A script that threw still completes, with `error` in its metadata: its last step is where it failed.
  const threw = tool.name === SCRIPT_TOOL && toolMetadata(tool).error === true

  if (!calls.length) {
    const step = stepOf(tool, input)

    return [threw ? { ...step, status: "failed" } : step]
  }

  const settled = tool.state.status === "completed" || tool.state.status === "error"

  const steps = calls.map((call, index): QuietStep => {
    // SAFETY: the decoded record is JSON checked by its schema; only its readonly mark differs from the state's input type.
    const args = (call.input ?? {}) as Extract<Tool["state"], { status: "running" }>["input"]
    // A call the script left running when it ended did not finish.
    const status = call.status === "running" && settled ? "error" : call.status

    const inner: Tool = {
      ...tool,
      id: `${tool.id}:${index}`,
      name: call.tool,
      state:
        status === "running"
          ? { status: "running", input: args, metadata: {} }
          : { status: "completed", input: args, content: [{ type: "text", text: "" }] },
    }

    const step = stepOf(inner, input)

    return status === "error" ? { ...step, status: "failed" } : step
  })

  if (threw) steps[steps.length - 1] = { ...steps[steps.length - 1], status: "failed" }

  return steps
}

/**
 * The steps of the tool calls that ended, by tool call id. A finished call no longer changes, so its steps are built once
 * (an edit's patch parsed once, a command's output read once) and a streamed token rebuilds only what still runs. An entry is
 * checked against the call's status and output, and the whole cache goes when the folder or the language changes (paths and
 * verbs are in it). The oldest entries go past `SETTLED_LIMIT`.
 */
const settledSteps = new Map<string, { stamp: string; steps: readonly QuietStep[] }>()

const SETTLED_LIMIT = 1000

let settledScope = ""

/**
 * What a finished call's steps are built from, cheaply: its name, status and output size, and its input key by key (a string by
 * its length and start, anything else by the size of its JSON), so a long edit is not serialized on every streamed token.
 */
function settledStamp(tool: Tool) {
  if (tool.state.status !== "completed" && tool.state.status !== "error") return undefined

  const args = Object.entries(toolInput(tool))
    .map(([key, value]) => `${key}=${isString(value) ? `${value.length}:${value.slice(0, 48)}` : (JSON.stringify(value)?.length ?? 0)}`)
    .join("\u0001")

  return `${tool.name}\u0000${tool.state.status}\u0000${toolOutput(tool)?.length ?? -1}\u0000${toolMetadata(tool).error === true}\u0000${args}`
}

function cachedSteps(tool: Tool, input: QuietTurnsInput): readonly QuietStep[] {
  const stamp = settledStamp(tool)

  if (stamp === undefined) return buildSteps(tool, input)
  const scope = `${input.directory ?? ""}\u0000${input.t("quiet.live.verb.read")}`

  if (scope !== settledScope) {
    settledSteps.clear()
    settledScope = scope
  }

  const kept = settledSteps.get(tool.id)

  if (kept && kept.stamp === stamp) return kept.steps
  const steps = buildSteps(tool, input)
  settledSteps.delete(tool.id)
  settledSteps.set(tool.id, { stamp, steps })

  if (settledSteps.size > SETTLED_LIMIT) settledSteps.delete(settledSteps.keys().next().value!)

  return steps
}

/**
 * The steps of one tool call. A Code Mode script is the steps of the calls it made, each read the way the same tool called
 * directly is (its path, its command, the diff of its edit); a script that has called nothing yet is one step of its own.
 * A step with a result opens and closes it as the reader left it. In a turn that is over (`ended`), a step still marked running
 * never finished (the app or the server went away mid-step): it reads as failed.
 */
function stepsOf(tool: Tool, input: QuietTurnsInput, ended = false): QuietStep[] {
  return cachedSteps(tool, input).map((base) => {
    const step: QuietStep =
      ended && base.status === "running" ? { ...base, status: "failed", tail: undefined, startedAt: undefined } : { ...base }

    if (step.result?.length) {
      const key = `step:${step.id}`
      step.open = input.expanded.has(key)
      step.onToggle = () => input.onToggle(key)
    }

    return step
  })
}

/** How a turn ended: on its own, stopped by the person (or the app), or by an error (the provider, a limit). */
type TurnOutcome = "done" | "stopped" | "failed"

/** How a finished turn ended, and its whole seconds. */
type TurnEnd = { seconds: number; outcome: TurnOutcome }

const OUTCOME_SUMMARY = { done: "quiet.live.done", stopped: "quiet.live.stopped", failed: "quiet.live.failed" } as const

const OUTCOME_STATUS = { done: "quiet.status.done", stopped: "quiet.status.stopped", failed: "quiet.status.failed" } as const

/**
 * How a turn ended: its last message's error (an abort is Stop, Escape or the app closing), else what the marker the server
 * writes when the session goes idle says (a failure before or between the steps, a stop with no step running).
 */
function outcomeOf(message: Assistant | undefined, idle?: Idle): TurnOutcome {
  const error = message?.error

  if (error) return error.type === "aborted" ? "stopped" : "failed"

  if (idle?.outcome === "failed") return "failed"

  return idle?.outcome === "interrupted" ? "stopped" : "done"
}

const LIMIT_ERRORS: ReadonlySet<string> = new Set([
  "provider.rate-limit",
  "provider.quota",
  "provider.free-limit",
  "provider.go-limit",
  "provider.chatgpt-limit",
  "provider.chatgpt-workspace-limit",
  "provider.budget-limit",
  "provider.model-budget-limit",
])

/** What went wrong, in a few words, by the kind of error the server named. */
function errorTitle(type: string): ErrorTitleKey {
  if (LIMIT_ERRORS.has(type)) return "quiet.turnError.limit"

  if (type === "provider.auth") return "quiet.turnError.auth"

  if (type === "provider.transport" || type === "provider.timeout") return "quiet.turnError.unreachable"

  if (type === "provider.no-route") return "quiet.turnError.model"

  if (type === "spend.cap") return "quiet.turnError.spend"

  return type.startsWith("provider.") ? "quiet.turnError.provider" : "quiet.turnError.turn"
}

/**
 * The error that ended a turn: its last message's own (a stop is not one), else the one the idle marker carries, which is the
 * only record of a failure that came before any step (a provider refusing the request). Both are stored, so the card is there
 * again after a reload.
 */
function turnError(message: Assistant | undefined, idle: Idle | undefined) {
  if (message?.error) return message.error.type === "aborted" ? undefined : message.error

  return idle?.outcome === "failed" ? idle.error : undefined
}

/** The card of a failed turn: our few words, the server's text as it came (a JSON envelope unwrapped), the response body folded. */
function errorBlock(id: string, error: SessionErrorInfo, input: QuietTurnsInput): QuietBlock {
  const text = unwrapErrorMessage(error.message).trim() || error.type
  const body = error.response?.body.trim()
  const raw = error.message.trim()
  const detail = body && body !== text ? body : raw !== text ? raw : undefined
  const key = `error:${id}`

  const block: Extract<QuietBlock, { type: "error" }> = {
    type: "error",
    id,
    title: input.t(errorTitle(error.type)),
    text,
    open: input.expanded.has(key),
    onToggle: () => input.onToggle(key),
  }

  if (detail) block.detail = detail

  if (input.openLink) block.onOpen = input.openLink

  return block
}

/**
 * "Read 2 files · 1 search · 1 edit": the steps done, by kind, in a fixed order; nothing while none is done. The last group of
 * a finished turn leads with how the turn ended ("Done in 9 s", "Stopped after 4 s").
 */
function summaryOf(steps: readonly QuietStep[], input: QuietTurnsInput, end: TurnEnd | undefined) {
  const parts = KINDS.flatMap((kind) => {
    const count = steps.filter((step) => step.kind === kind && step.status !== "running").length

    return count ? [input.t(`quiet.live.summary.${kind}`, { count })] : []
  })

  if (!parts.length) return undefined
  const lead = end ? [input.t(OUTCOME_SUMMARY[end.outcome], { seconds: end.seconds })] : []
  const text = [...lead, ...parts].join(" · ")

  return text.charAt(0).toUpperCase() + text.slice(1)
}

// --- turns ----------------------------------------------------------------------------------------------------------

type Assistant = Extract<SessionMessageInfo, { type: "assistant" }>

type Idle = Extract<SessionMessageInfo, { type: "idle" }>

type SessionErrorInfo = NonNullable<Idle["error"]>

type Item = { message: Assistant; part: Assistant["content"][number]; index: number }

function thinkingOf(key: string, reasoning: string | undefined, input: QuietTurnsInput): QuietThinking {
  const text = reasoning?.trim()

  return {
    label: input.t("quiet.live.thinking"),
    reasoning: text || undefined,
    open: input.expanded.has(key),
    onToggle: () => input.onToggle(key),
  }
}

/**
 * The blocks of one turn of the agent: the assistant messages that follow one another (each step of the model is a message of
 * its own). Tool calls in a row fold into one group across those messages, up to the next text the model wrote. While the turn
 * is being written (`writing`), its last group shows what is done now: the step in progress, or thinking; with no group at the
 * end, thinking stands alone, unless the reply's text is what grows.
 */
function assistantBlocks(
  messages: readonly Assistant[],
  input: QuietTurnsInput,
  writing: boolean,
  /** The run is the last of a finished turn, which started at `start` (the person's message). */
  finish?: { start: number },
) {
  const items: Item[] = messages.flatMap((message) => message.content.map((part, index) => ({ message, part, index })))
  const blocks: QuietBlock[] = []
  const groups: Extract<QuietBlock, { type: "actions" }>[] = []
  let at = 0

  while (at < items.length) {
    const item = items[at]
    const part = item.part

    if (part.type === "reasoning") {
      at++
    } else if (part.type === "text") {
      at++

      // Only the last part of the turn can still grow: a part that something follows is complete, so it is drawn settled and its
      // renderer is not kept live.
      if (part.text.trim())
        blocks.push({ type: "markdown", id: `${item.message.id}:${item.index}`, text: part.text, streaming: writing && at === items.length })
    } else {
      const tools: Tool[] = []

      while (at < items.length) {
        const next = items[at].part

        // A tool that is shown some other way is no step of the group: the plan has its own place under the last message, and
        // `wrap_up` is the next-step box.
        if (next.type === "tool") {
          if (next.name !== PLAN_TOOL && !HIDDEN_TOOLS.has(next.name)) tools.push(next)
        } else if (next.type !== "reasoning") break
        at++
      }

      if (tools.length === 0) continue

      const id = tools[0].id
      // An older page can add calls before the first, so the group is open while any of its calls is the one that was opened.
      const opened = tools.find((tool) => input.expanded.has(tool.id))?.id
      const steps = tools.flatMap((tool) => stepsOf(tool, input, !writing))

      const group: Extract<QuietBlock, { type: "actions" }> = {
        type: "actions",
        id,
        summary: summaryOf(steps, input, undefined),
        open: opened !== undefined,
        steps,
        onToggle: () => input.onToggle(opened ?? id),
      }

      groups.push(group)
      blocks.push(group)
    }
  }

  const last = items.at(-1)
  const lastGroup = groups.at(-1)
  const thinkKey = `think:${messages[0]?.id ?? "live"}`
  const reasoning = last?.part.type === "reasoning" ? last.part.text : undefined

  if (writing && lastGroup && blocks.at(-1) === lastGroup) {
    const running = lastGroup.steps.findLast((step) => step.status === "running")

    lastGroup.live = running ? { type: "step", step: running } : { type: "thinking", thinking: thinkingOf(thinkKey, reasoning, input) }
  } else if (writing && last?.part.type !== "text") {
    blocks.push({ type: "thinking", thinking: thinkingOf(thinkKey, reasoning, input) })
  }

  // Once the turn is over, its last group says how it ended, counted from the person's message as the line over the composer
  // counts it, so the two agree.
  if (!writing && finish && lastGroup) {
    const end = Math.max(...messages.map((message) => message.time.completed ?? message.time.created))
    const outcome = outcomeOf(messages.at(-1))
    lastGroup.summary = summaryOf(lastGroup.steps, input, { seconds: Math.max(0, Math.floor((end - finish.start) / 1000)), outcome })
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

  const messages = input.messages
  const turnStart = messages.findLastIndex((message) => message.type === "user" || message.type === "shell")
  const tail = messages.at(-1)

  // The message being written is the last assistant message of the turn now running. A note in between (an Auto answer, a
  // session's note) or a hidden message after it does not end it; the person's next message or a shell command does.
  const writing = input.working ? messages.slice(turnStart + 1).findLast((message) => message.type === "assistant") : undefined

  // The last assistant message of each turn: its run carries how the turn ended. The idle marker after it says so too when
  // the failure was not a step's own.
  const ends = new Set<Assistant>()
  const idleOf = new Map<Assistant, Idle>()
  let lastOfTurn: Assistant | undefined

  for (const message of messages) {
    if (message.type === "assistant") lastOfTurn = message
    else if (message.type === "idle") {
      if (lastOfTurn) idleOf.set(lastOfTurn, message)
    } else if (message.type === "user" || message.type === "shell") {
      if (lastOfTurn) ends.add(lastOfTurn)
      lastOfTurn = undefined
    }
  }

  if (lastOfTurn) ends.add(lastOfTurn)
  let opened: number | undefined

  // The assistant messages of one turn, gathered until something else of the conversation comes.
  let run: Assistant[] = []
  // Every assistant message of the turn so far, across the notes that split it into runs: its numbers count them all.
  let turn: Assistant[] = []

  const flush = () => {
    if (!run.length) return
    const live = run.some((message) => message === writing)
    const start = opened ?? turn[0]?.time.created ?? run[0].time.created
    const finish = !live && run.some((message) => ends.has(message)) ? { start } : undefined
    const last = turn.at(-1)
    const idle = finish && last ? idleOf.get(last) : undefined
    const error = finish ? turnError(last, idle) : undefined
    const written = assistantBlocks(run, input, live, finish)
    const blocks = error ? [...written, errorBlock(run[0].id, error, input)] : written
    // While the turn runs, its seconds and tokens count under the reply being written; once it is over they stay there.

    const stats: QuietTurnStats | undefined = live
      ? { outcome: "running", startedAt: start, tokens: turnTokens(turn) }
      : finish
        ? turnStats(turn, start, input, idle)
        : undefined

    // A turn that failed or was stopped before it wrote anything still gets its reply: the only place that says so.
    if (blocks.length || stats?.outcome === "failed" || stats?.outcome === "stopped")
      turns.push(stats ? { type: "assistant", id: run[0].id, blocks, stats } : { type: "assistant", id: run[0].id, blocks })
    run = []
  }

  // A turn the server failed before any step (the provider refused the request): no assistant message, only the idle marker.
  // Its card stands in for the reply, with the turn's seconds under it.
  const failedEarly = (idle: Idle) => {
    if (turn.length || idle.outcome !== "failed" || !idle.error) return
    const startedAt = opened ?? idle.time.created

    const stats: QuietTurnStats = {
      outcome: "failed",
      label: input.t(OUTCOME_STATUS.failed),
      startedAt,
      endedAt: Math.max(startedAt, idle.time.created),
      tokens: 0,
    }

    turns.push({ type: "assistant", id: idle.id, blocks: [errorBlock(idle.id, idle.error, input)], stats })
  }

  // What the learner changed on its own stands where it happened: before the person's first message after it, or at the
  // end of the conversation. It never splits a reply.
  const learned = [...(input.learned ?? [])].toSorted((a, b) => a.time - b.time)

  const place = (before: number) => {
    while (learned.length && learned[0].time < before) {
      const notice = learned.shift()!

      flush()
      turns.push({ type: "assistant", id: notice.id, blocks: [{ type: "learned", id: notice.id, notice }] })
    }
  }

  for (const message of input.messages) {
    if (message.type === "user" || message.type === "shell") place(message.time.created)

    if (message.type === "assistant") {
      run.push(message)
      turn.push(message)

      continue
    }

    // The session went idle: the turn is over, and the marker may be the only record of why it failed.
    if (message.type === "idle") {
      flush()
      failedEarly(message)

      continue
    }

    if (message.type === "user") {
      flush()
      turn = []
      opened = message.time.created

      // SAFETY: opted-in reads leave stored files as `media:` refs, a PromptAttachment variant the generated message type does not list.
      const images = ((message.files ?? []) as PromptAttachment[]).filter((file) => attached(file) && file.mime.startsWith("image/"))

      if (message.text.trim() || images.length > 0) {
        const turn: Extract<QuietTurn, { type: "user" }> = { type: "user", id: message.id, text: userText(message) }

        if (images.length > 0) turn.images = images

        // A reply button of the next-step box is sent as the person's message; the bubble says it was a button.
        if (input.buttonMark && isButtonReply(message.metadata)) turn.via = input.buttonMark

        const rewind = input.rewind?.of(message.id)

        if (input.rewind && rewind) turn.rewind = { label: input.rewind.label, onSelect: rewind }
        turns.push(turn)
      }
    } else if (message.type === "synthetic") {
      const answer = permissionNote(message)

      if (answer) {
        flush()
        turns.push({
          type: "assistant",
          id: message.id,
          blocks: [{ type: "decision", id: message.id, text: answer.text, tone: answer.tone }],
        })

        continue
      }

      const note = input.sessions ? sessionNote(message) : undefined

      if (note && input.sessions) {
        flush()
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
      flush()
      turn = []
      opened = undefined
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

  flush()

  // A message the person just sent, with no answer yet: the agent is thinking about it.
  if (input.working && tail?.type === "user")
    turns.push({
      type: "assistant",
      id: `live:${tail.id}`,
      blocks: assistantBlocks([], input, true),
      stats: { outcome: "running", startedAt: tail.time.created, tokens: 0 },
    })

  if (input.tail?.length) {
    const last = turns.at(-1)

    if (last?.type === "assistant") turns[turns.length - 1] = { ...last, blocks: [...last.blocks, ...input.tail] }
    else turns.push({ type: "assistant", id: "tail", blocks: input.tail })
  }

  // Changes made after the person's last message: under the reply and whatever waits below it.
  place(Number.POSITIVE_INFINITY)

  return turns
}

/** Tokens a part holds, as the model counts them roughly: four characters each. A step reports its own only when it ends. */
const estimate = (text: string) => Math.ceil(text.length / 4)

function partTokens(part: Assistant["content"][number]) {
  if (part.type !== "tool") return estimate(part.text)

  return part.state.status === "streaming" ? estimate(part.state.input) : estimate(JSON.stringify(part.state.input))
}

/** The tokens the messages of a turn wrote: what the provider counted, or an estimate while a message has no count yet. */
function turnTokens(turn: readonly Assistant[]) {
  return turn.reduce(
    (sum, message) =>
      sum +
      (message.tokens
        ? message.tokens.output + message.tokens.reasoning
        : message.content.reduce((total, part) => total + partTokens(part), 0)),
    0,
  )
}

/** When the last message of a turn ended. */
const turnEnd = (turn: readonly Assistant[]) => Math.max(...turn.map((message) => message.time.completed ?? message.time.created))

/**
 * The numbers of a finished turn, for its last reply: how it ended (named only when it failed or was stopped), its start and end,
 * its tokens. Counted as they were counted while the turn ran, so the numbers do not jump when it ends.
 */
function turnStats(turn: readonly Assistant[], startedAt: number, input: QuietTurnsInput, idle?: Idle): QuietTurnStats {
  const outcome = outcomeOf(turn.at(-1), idle)
  const stats: QuietTurnStats = { outcome, startedAt, endedAt: turnEnd(turn), tokens: turnTokens(turn) }

  if (outcome !== "done") stats.label = input.t(OUTCOME_STATUS[outcome])

  return stats
}

/**
 * The phase of the last turn, for a screen reader to hear from a live region: working (thinking or running steps), writing the
 * reply, then how it ended. It changes seldom, so it is told; the step, its count and the seconds change every moment and are
 * only shown, in the conversation. Nothing before the first turn.
 */
export function buildTurnPhase(input: QuietTurnsInput): string | undefined {
  const messages = input.messages
  const start = messages.findLastIndex((message) => message.type === "user")
  const after = messages.slice(start + 1)
  const turn = after.filter((message): message is Assistant => message.type === "assistant")
  const idle = after.findLast((message): message is Idle => message.type === "idle")

  if (start < 0 && turn.length === 0) return undefined

  if (!input.working) return turn.length || idle ? input.t(OUTCOME_STATUS[outcomeOf(turn.at(-1), idle)]) : undefined

  const last = turn.flatMap((message) => message.content).at(-1)

  return last?.type === "text" ? input.t("quiet.status.writing") : input.t("quiet.status.working")
}
