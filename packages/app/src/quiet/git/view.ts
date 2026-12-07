import { Option, Schema } from "effect"
import { MollyGit } from "@opencode/schema/molly-git"
import { MollyReview } from "@opencode/schema/molly-review"

// What the window draws for a session's pull request, from what the server holds (`MollyGit.Binding`): the chip, its
// details, the sidebar mark, which actions make sense, and the next-step box from the agent's `wrap_up`. Pure: no Solid, no
// i18n runtime (the caller passes `t`), so all of it is tested without a window.

export type Tone = "ok" | "warn" | "bad" | "muted" | "accent"

/** The pull request of a session as the views read it. Everything the server knows, without the session's id. */
export type QuietPr = {
  readonly number: number
  readonly url: string
  readonly host: MollyGit.Host
  /** What the forge calls its number: `#57`, `!212`. */
  readonly mark: string
  readonly state: MollyGit.PrState | "unknown"
  readonly ci: MollyGit.CiState
  readonly failed: number
  readonly pending: number
  readonly merge: MollyGit.Mergeability
  readonly review: MollyGit.ReviewDecision | undefined
  readonly title: string
  readonly headSha: string
  readonly head: string
  readonly base: string
  readonly checks: readonly MollyGit.Check[]
  readonly remarks: readonly MollyGit.Remark[]
  readonly comments: number
  /** Resolvable discussions and how many are open, when the forge has them (GitLab). */
  readonly threads: { readonly open: number; readonly total: number } | undefined
  readonly approvals: { readonly required: number; readonly given: number } | undefined
  /** The ways the project lets this be merged, in the order the dialog shows them. */
  readonly mergeMethods: readonly MollyGit.MergeMethod[]
  /** Why it does not merge although it has no conflicts, in a word, when the forge says. */
  readonly blockReason: MollyGit.BlockReason | undefined
  /** The ids of the failed jobs, for the fix prompt. */
  readonly failedJobs: readonly string[]
  /** The checks or the comments were more than the look reads: what is shown is a part. */
  readonly partial: boolean
  readonly autoFix: boolean
  /** Why the last look failed, in a sentence. */
  readonly error: string | undefined
}

/** What a forge that says nothing of its merge settings allows (GitHub): every way. */
export const ALL_METHODS: readonly MollyGit.MergeMethod[] = ["squash", "merge", "rebase"]

export function prOf(binding: MollyGit.Binding): QuietPr {
  const snapshot = binding.snapshot

  return {
    number: binding.ref.number,
    url: binding.ref.url,
    host: binding.ref.host,
    mark: MollyGit.markOf(binding.ref.host, binding.ref.number),
    state: snapshot?.state ?? "unknown",
    ci: snapshot?.ci.state ?? "none",
    failed: snapshot?.ci.failed ?? 0,
    pending: snapshot?.ci.pending ?? 0,
    merge: snapshot?.merge ?? "unknown",
    review: snapshot?.review,
    title: snapshot?.title ?? "",
    headSha: snapshot?.headSha ?? "",
    head: snapshot?.headBranch ?? "",
    base: snapshot?.baseBranch ?? "",
    checks: snapshot?.ci.checks ?? [],
    remarks: snapshot?.remarks ?? [],
    comments: snapshot?.comments ?? 0,
    threads: snapshot?.threads,
    approvals: snapshot?.approvals,
    mergeMethods: snapshot?.mergePlan?.methods ?? ALL_METHODS,
    blockReason: snapshot?.mergePlan?.reason,
    failedJobs: (snapshot?.ci.checks ?? []).flatMap((check) => (check.state === "fail" && check.id ? [check.id] : [])),
    partial: snapshot?.partial === true,
    autoFix: binding.autoFix,
    error: binding.error,
  }
}

/** Whether it can still change: a draft or an open one. */
export const live = (pr: QuietPr) => pr.state === "draft" || pr.state === "open"

/** An i18n key of the window. The words that differ between forges come from `wording`, so the key is any string of the dictionary. */
export type T = (key: string, params?: Record<string, string | number>) => string

/** The key a forge says differently from GitHub's, or the base key: the list lives in the forge's spec (`molly-forge-*.ts`), the window never branches on the forge. */
export const wording = (key: string, host: MollyGit.Host): string => MollyGit.wording(key, host)

export type Part = { readonly tone: Tone; readonly text: string }

export type Chip = {
  readonly label: string
  /** The pull request's own state: draft, open, merged, closed. */
  readonly state: Part & { readonly kind: QuietPr["state"] }
  /** CI: shown only while the pull request can still change, and only when it has checks. */
  readonly ci: (Part & { readonly kind: MollyGit.CiState }) | undefined
  /** Whether it merges: shown only for a live pull request when something is worth saying (conflicts, or blocked). */
  readonly merge: (Part & { readonly kind: MollyGit.Mergeability }) | undefined
}

const STATE_TONE: Record<QuietPr["state"], Tone> = { draft: "muted", open: "ok", merged: "accent", closed: "bad", unknown: "muted" }

function ciPart(pr: QuietPr, t: T): Chip["ci"] {
  switch (pr.ci) {
    case "none":
      return undefined
    case "failing":
      return { kind: "failing", tone: "bad", text: t(wording("quiet.git.ci.failing", pr.host), { count: pr.failed }) }
    case "pending":
      return { kind: "pending", tone: "warn", text: t(wording("quiet.git.ci.pending", pr.host)) }
    case "passing":
      return { kind: "passing", tone: "ok", text: t(wording("quiet.git.ci.passing", pr.host)) }
    case "skipped":
      return { kind: "skipped", tone: "warn", text: t(wording("quiet.git.ci.skipped", pr.host)) }
  }
}

function mergePart(pr: QuietPr, t: T): Chip["merge"] {
  switch (pr.merge) {
    case "conflicting":
      return { kind: "conflicting", tone: "bad", text: t("quiet.git.merge.conflicting") }
    case "blocked":
      return { kind: "blocked", tone: "warn", text: t("quiet.git.merge.blocked") }
    default:
      return undefined
  }
}

export function chipOf(pr: QuietPr, t: T): Chip {
  const state: Chip["state"] = { kind: pr.state, tone: STATE_TONE[pr.state], text: t(wording(`quiet.git.state.${pr.state}`, pr.host)) }

  // A finished pull request has no CI or mergeability to speak of.
  if (!live(pr)) return { label: pr.mark, state, ci: undefined, merge: undefined }

  return { label: pr.mark, state, ci: ciPart(pr, t), merge: mergePart(pr, t) }
}

// ---- the background review of the pull request --------------------------------------------------------------------------

export type ReviewItem = {
  readonly id: string
  readonly severity: MollyReview.Severity
  /** `file:line`, or the file, or nothing. */
  readonly place: string | undefined
  readonly title: string
  readonly body: string
  /** Already posted to the pull request. */
  readonly posted: boolean
}

export type ReviewModel = {
  /** `running`: reading now. `found`: there are notes. `clean`: it read the changes and found nothing. `skipped`: it did not read, and `hint` says why. */
  readonly state: "running" | "found" | "clean" | "skipped"
  /** The notes the person has not dismissed. */
  readonly items: readonly ReviewItem[]
  readonly important: number
  /** The commit it read, short. */
  readonly sha: string
  /** The pull request has a newer commit than the one the review read: a new review is on its way, and posting waits for it. */
  readonly stale: boolean
  readonly model: string | undefined
  readonly partial: boolean
  /** Why nothing was read, in a sentence, when it was not. */
  readonly hint: string | undefined
}

const place = (finding: MollyReview.Finding): string | undefined => (finding.file ? `${finding.file}${finding.line ? `:${finding.line}` : ""}` : undefined)

/** The sentence for a review that did not read: a limit says which one stopped it. */
const skippedKey = (review: MollyReview.Review): string =>
  review.reason === "limit" ? `quiet.git.review.skipped.limit.${review.limit ?? "cost"}` : `quiet.git.review.skipped.${review.reason ?? "error"}`

/**
 * What the pull request's panel shows of its review. Nothing for a session with no review (the review is off, or the pull request
 * is not yet seen), and nothing for a pull request that is not live: a finished one has nothing left to fix.
 */
export function reviewOf(entry: MollyReview.Entry | undefined, pr: QuietPr, t: T): ReviewModel | undefined {
  if (!entry || entry.review.url !== pr.url || !live(pr)) return undefined
  const review = entry.review
  const sha = review.headSha.slice(0, 7)
  const stale = pr.headSha !== "" && review.headSha !== pr.headSha
  const common = { sha, stale, model: review.model, partial: review.partial === true }

  if (review.status === "running") return { ...common, state: "running", items: [], important: 0, hint: undefined }

  if (review.status === "skipped")
    return { ...common, state: "skipped", items: [], important: 0, hint: review.limit === "daily" ? t(skippedKey(review), { limit: MollyReview.DAILY_LIMIT }) : t(skippedKey(review)) }

  const items = MollyReview.open(entry).map((finding) => ({
    id: finding.id,
    severity: finding.severity,
    place: place(finding),
    title: finding.title,
    body: finding.body,
    posted: entry.posted.includes(finding.id),
  }))

  const important = items.filter((item) => item.severity === "important").length

  return { ...common, state: items.length > 0 ? "found" : "clean", items, important, hint: undefined }
}

/** What the sidebar mark tints by: the worst thing about the pull request, or its own state. */
export function markTone(pr: QuietPr): Tone {
  if (!live(pr)) return STATE_TONE[pr.state]

  if (pr.ci === "failing" || pr.merge === "conflicting") return "bad"

  if (pr.ci === "pending" || pr.ci === "skipped") return "warn"

  return pr.state === "draft" ? "muted" : "ok"
}

/**
 * The actions that make sense now. `commit` is always there: the agent looks at the tree and says whether there is
 * anything to commit. A pull request is offered when there is none (or it is over), a fix when CI fails, comments when
 * there are some, conflicts when there are, and Merge only for an open pull request that merges and whose checks passed.
 */
export function available(pr: QuietPr | undefined): ReadonlySet<MollyGit.Action> {
  const actions = new Set<MollyGit.Action>(["commit"])

  if (!pr || !live(pr)) {
    actions.add("create_pr")

    return actions
  }

  if (pr.ci === "failing") actions.add("fix_ci")

  // Where the forge has discussions that can be resolved, a resolved one is nothing left to answer; elsewhere any comment is.
  if (pr.threads ? pr.threads.open > 0 : pr.comments > 0) actions.add("address_comments")

  if (pr.review === "changes_requested") actions.add("address_comments")

  if (pr.merge === "conflicting") actions.add("resolve_conflicts")

  if (pr.state === "open" && pr.merge === "mergeable" && MollyGit.ciAllowsMerge(pr.ci, pr.host)) actions.add("merge")

  return actions
}

/** Whether the pull request wants the agent: a failing CI, conflicts, or something to answer. The header's quiet dot. */
export const needsWork = (pr: QuietPr) => live(pr) && (pr.ci === "failing" || pr.merge === "conflicting")

// ---- the next-step box ------------------------------------------------------------------------------------------------

export type WrapUpButtonModel =
  | { readonly kind: "action"; readonly action: MollyGit.Action }
  | { readonly kind: "reply"; readonly label: string }

export type WrapUpModel = {
  readonly id: string
  readonly recap: string
  readonly ask: string | undefined
  readonly buttons: readonly WrapUpButtonModel[]
}

// What is read of a message's parts: the tool calls, whatever else the part carries. Parsed once, so nothing below asserts.
const ToolPart = Schema.Struct({
  type: Schema.String,
  name: Schema.optionalKey(Schema.String),
  id: Schema.optionalKey(Schema.String),
  state: Schema.optionalKey(
    Schema.Struct({
      status: Schema.optionalKey(Schema.String),
      input: Schema.optionalKey(Schema.Unknown),
      content: Schema.optionalKey(Schema.Array(Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }))),
    }),
  ),
})

const decodeParts = Schema.decodeUnknownOption(Schema.Array(ToolPart))

const partsOf = (content: readonly unknown[] | undefined) => Option.getOrElse(decodeParts(content ?? []), () => [])

type Message = { readonly type: string; readonly id?: string; readonly content?: readonly unknown[] }

/**
 * The box under the last message: the last `wrap_up` the agent called since the person last spoke, when the conversation ends
 * on an assistant message (a user message or a shell run after it means the box was answered or is stale). A turn is often
 * several assistant messages (the tool call in one, the model's last words in the next), so all of them are read. Only a call
 * that completed counts. An action the pull request makes pointless (`available`) is left out.
 */
export function wrapUpOf(messages: readonly Message[], actions: ReadonlySet<MollyGit.Action>): WrapUpModel | undefined {
  if (messages.at(-1)?.type !== "assistant") return undefined
  const turn: Message[] = []

  for (let index = messages.length - 1; index >= 0 && messages[index]?.type === "assistant"; index--) turn.unshift(messages[index]!)

  for (const message of turn.toReversed()) {
    const call = partsOf(message.content).findLast((part) => part.type === "tool" && part.name === "wrap_up" && part.state?.status === "completed")

    if (!call) continue
    const box = MollyGit.wrapUp(call.state?.input, actions)

    return box ? { id: call.id ?? message.id ?? "wrap_up", recap: box.recap, ask: box.ask, buttons: box.buttons } : undefined
  }

  return undefined
}

/** Whether `wrap_up` is the only thing that turn did with tools: such a tool is the box, not an action row. */
export const HIDDEN_TOOLS: ReadonlySet<string> = new Set(["wrap_up"])

// ---- the pull request an agent just opened -----------------------------------------------------------------------------

const SHELLS = new Set(["shell", "bash"])

// A command that creates a pull request is one that STARTS with it: `echo "gh pr create"` and `rg 'gh pr create' docs/` print
// the words, and the links they print are not the session's.
const CREATES = /^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)*(?:gh\s+pr\s+create|glab\s+mr\s+create)(?:\s|$)/

/**
 * The commands of a command line: split at `;`, `&&`, `||`, `|` and a newline that are not inside quotes. A separator
 * inside quotes belongs to a word, so `echo "x; gh pr create"` is one command, `echo`.
 */
export function commands(line: string): readonly string[] {
  const parts: string[] = []
  let current = ""
  let quote: string | undefined

  for (let index = 0; index < line.length; index++) {
    const char = line[index]!

    if (char === "\\" && quote !== "'") {
      current += char + (line[index + 1] ?? "")
      index++
      continue
    }

    if (quote) {
      if (char === quote) quote = undefined
      current += char
      continue
    }

    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }

    if (char === ";" || char === "\n" || char === "|" || (char === "&" && line[index + 1] === "&")) {
      parts.push(current)
      current = ""

      if (char === "&" || (char === "|" && line[index + 1] === "|")) index++
      continue
    }

    current += char
  }

  parts.push(current)

  return parts.flatMap((part) => (part.trim() ? [part.trim()] : []))
}

const decodeCommand = Schema.decodeUnknownOption(Schema.Struct({ command: Schema.String }))

/**
 * The pull request the agent opened in its latest turn: the link a completed `gh pr create` (or `glab mr create`) printed.
 * A link met anywhere else (a page it read, a comment, a log) is not the session's own, so only a command that creates one
 * counts. Only the turn since the last user message is read. Whether the session should be tied to it is the caller's
 * call (it must be a repository the session's folder pushes to).
 */
export function createdPrIn(messages: readonly Message[]): MollyGit.Ref | undefined {
  let from = 0

  for (let index = messages.length - 1; index >= 0; index--) {
    if (messages[index]?.type === "user") {
      from = index + 1
      break
    }
  }

  let found: MollyGit.Ref | undefined

  for (const message of messages.slice(from)) {
    if (message.type !== "assistant") continue

    for (const part of partsOf(message.content)) {
      if (part.type !== "tool" || !part.name || !SHELLS.has(part.name) || part.state?.status !== "completed") continue
      const command = Option.getOrUndefined(decodeCommand(part.state.input))

      if (!command || !commands(command.command).some((one) => CREATES.test(one))) continue
      const output = (part.state.content ?? []).flatMap((item) => (item.type === "text" && item.text ? [item.text] : [])).join("\n")
      found = MollyGit.findRef(output) ?? found
    }
  }

  return found
}
