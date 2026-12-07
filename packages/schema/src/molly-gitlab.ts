export * as MollyGitlab from "./molly-gitlab.js"

import { MollyGit } from "./molly-git.js"

/**
 * GitLab's side of `MollyGit`: the paths of the REST API v4 a look and a merge need, and the pure parsers for what it answers
 * (a merge request, its head pipeline's jobs, its discussions, its approvals, the project's merge settings). No IO here: the
 * server asks (`packages/core/src/plugin/molly/forge/gitlab.ts`) and these turn the JSON into the model. What comes back is
 * untrusted text and is cut and cleaned like everything else `MollyGit` reads.
 *
 * Field names follow docs.gitlab.com/api (merge_requests, discussions, jobs, merge_request_approvals, projects).
 */

const { record, text, list, link } = MollyGit.read

// ---- the paths ----------------------------------------------------------------------------------------------------

/** `projects/g%2Fs%2Fr`: the project by its URL-encoded full path (or its number), never `:fullpath`, so no folder decides where a call goes. */
export const projectPath = (project: string | number): string => `projects/${encodeURIComponent(String(project))}`

export const paths = {
  project: (ref: Pick<MollyGit.Ref, "repo">) => projectPath(ref.repo),
  mr: (ref: Pick<MollyGit.Ref, "repo" | "number">) => `${projectPath(ref.repo)}/merge_requests/${ref.number}`,
  discussions: (ref: Pick<MollyGit.Ref, "repo" | "number">) => `${projectPath(ref.repo)}/merge_requests/${ref.number}/discussions`,
  approvals: (ref: Pick<MollyGit.Ref, "repo" | "number">) => `${projectPath(ref.repo)}/merge_requests/${ref.number}/approvals`,
  merge: (ref: Pick<MollyGit.Ref, "repo" | "number">) => `${projectPath(ref.repo)}/merge_requests/${ref.number}/merge`,
  diffs: (ref: Pick<MollyGit.Ref, "repo" | "number">) => `${projectPath(ref.repo)}/merge_requests/${ref.number}/diffs`,
  changes: (ref: Pick<MollyGit.Ref, "repo" | "number">) => `${projectPath(ref.repo)}/merge_requests/${ref.number}/changes`,
  notes: (ref: Pick<MollyGit.Ref, "repo" | "number">) => `${projectPath(ref.repo)}/merge_requests/${ref.number}/notes`,
  jobs: (project: string | number, pipelineId: string) => `${projectPath(project)}/pipelines/${pipelineId}/jobs`,
  forBranch: (repo: string) => `${projectPath(repo)}/merge_requests`,
} as const

// ---- pipelines and jobs -------------------------------------------------------------------------------------------

/**
 * A pipeline's or a job's status in the common model. `manual` and `scheduled` wait on somebody or on time, so they are not a pass
 * (`skipped`: nothing ran); everything still on its way is `pending`; GitLab's `canceled` is spelt once.
 */
export function checkState(status: unknown): MollyGit.CheckState {
  switch (typeof status === "string" ? status.toLowerCase() : "") {
    case "success":
      return "pass"
    case "failed":
      return "fail"
    case "canceled":
    case "cancelled":
    case "canceling":
      return "cancelled"
    case "skipped":
    case "manual":
    case "scheduled":
      return "skipped"
    default:
      // created, waiting_for_resource, preparing, pending, running: not finished.
      return "pending"
  }
}

/** `projectId`: the project that ran the pipeline, when the merge request says (a merge request from a fork: not the target's). */
export type Pipeline = { readonly id: string; readonly state: MollyGit.CheckState; readonly link: string; readonly projectId?: number }

const pipelineOf = (value: unknown): Pipeline | undefined => {
  const row = record(value)
  const id = typeof row?.id === "number" && Number.isSafeInteger(row.id) && row.id > 0 ? String(row.id) : undefined
  const projectId = typeof row?.project_id === "number" && Number.isSafeInteger(row.project_id) && row.project_id > 0 ? row.project_id : undefined
  return row && id ? { id, state: checkState(row.status), link: link(row.web_url), ...(projectId ? { projectId } : {}) } : undefined
}

/**
 * `GET /projects/:id/pipelines/:pipeline_id/jobs`: the jobs as checks, named by their stage. A job that failed but is allowed to fail
 * (`allow_failure`) did not fail the pipeline, so it is `skipped` here, not red.
 */
export function parseJobs(json: unknown): readonly MollyGit.Check[] {
  return list(json).flatMap((item): MollyGit.Check[] => {
    const row = record(item)
    const name = text(row?.name, 120)
    if (!row || !name) return []
    const id = typeof row.id === "number" && Number.isSafeInteger(row.id) && row.id > 0 ? String(row.id) : undefined
    const state = checkState(row.status)
    const group = text(row.stage, 60)
    return [
      {
        name,
        state: state === "fail" && row.allow_failure === true ? "skipped" : state,
        link: link(row.web_url),
        ...(group ? { group } : {}),
        ...(id ? { id } : {}),
      },
    ]
  })
}

// ---- the merge request --------------------------------------------------------------------------------------------

export type Mr = {
  readonly number: number
  readonly title: string
  readonly state: MollyGit.PrState
  readonly headSha: string
  readonly headBranch: string
  readonly baseBranch: string
  readonly author: string
  readonly fork: boolean
  readonly pipeline: Pipeline | undefined
  readonly merge: MollyGit.Mergeability
  readonly reason: MollyGit.BlockReason | undefined
  readonly changesRequested: boolean
  /** `user_notes_count`: only used when the discussions could not be read. */
  readonly notes: number
}

/** `detailed_merge_status` (docs.gitlab.com/api/merge_requests) in the common model, with the reason a change that does not conflict is held. */
export function mergeStatus(detailed: unknown, legacy: unknown, conflicts: unknown): { merge: MollyGit.Mergeability; reason?: MollyGit.BlockReason } {
  if (conflicts === true) return { merge: "conflicting" }
  const status = typeof detailed === "string" && detailed ? detailed.toLowerCase() : typeof legacy === "string" ? legacy.toLowerCase() : ""
  switch (status) {
    case "mergeable":
    case "can_be_merged":
      return { merge: "mergeable" }
    case "conflict":
    case "cannot_be_merged":
      return { merge: "conflicting" }
    case "checking":
    case "unchecked":
    case "preparing":
    case "approvals_syncing":
    case "cannot_be_merged_recheck":
    case "":
      return { merge: "unknown" }
    case "ci_must_pass":
    case "ci_still_running":
      return { merge: "blocked", reason: "ci" }
    case "not_approved":
    case "requested_changes":
      return { merge: "blocked", reason: "approvals" }
    case "discussions_not_resolved":
      return { merge: "blocked", reason: "discussions" }
    case "need_rebase":
      return { merge: "blocked", reason: "rebase" }
    case "draft_status":
      return { merge: "blocked", reason: "draft" }
    default:
      return { merge: "blocked", reason: "other" }
  }
}

/** `GET /projects/:id/merge_requests/:iid`. Undefined when it is not a merge request. */
export function parseMr(json: unknown): Mr | undefined {
  const row = record(json)
  if (!row || !MollyGit.validNumber(row.iid)) return undefined
  const state = typeof row.state === "string" ? row.state.toLowerCase() : ""
  const prState: MollyGit.PrState =
    state === "merged" ? "merged" : state === "closed" || state === "locked" ? "closed" : row.draft === true || row.work_in_progress === true ? "draft" : "open"
  const status = mergeStatus(row.detailed_merge_status, row.merge_status, row.has_conflicts)
  const notes = typeof row.user_notes_count === "number" && Number.isFinite(row.user_notes_count) ? Math.max(0, Math.floor(row.user_notes_count)) : 0
  const sourceProject = row.source_project_id
  const targetProject = row.target_project_id
  return {
    number: row.iid,
    title: text(row.title, MollyGit.TITLE_LIMIT),
    state: prState,
    headSha: text(row.sha, 64),
    headBranch: text(row.source_branch, 200),
    baseBranch: text(row.target_branch, 200),
    author: text(record(row.author)?.username, 60),
    fork: typeof sourceProject === "number" && typeof targetProject === "number" && sourceProject !== targetProject,
    pipeline: pipelineOf(row.head_pipeline) ?? pipelineOf(row.pipeline),
    merge: status.merge,
    reason: status.reason,
    changesRequested: typeof row.detailed_merge_status === "string" && row.detailed_merge_status.toLowerCase() === "requested_changes",
    notes,
  }
}

// ---- discussions --------------------------------------------------------------------------------------------------

export type Discussions = { readonly remarks: readonly MollyGit.Remark[]; readonly others: number; readonly threads: { readonly open: number; readonly total: number } }

/**
 * `GET /projects/:id/merge_requests/:iid/discussions`. System notes ("added 2 commits") are not conversation and are dropped. Each note
 * with words is a remark, oldest first; a thread that can be resolved is counted, and open while any of its notes is unresolved.
 * `others` is what people other than `author` wrote: the author's own replies, the agent's (same login) and a bot's are not news.
 */
/** A bot account: GitLab marks project and group bots by name (`project_12_bot_…`, `group_3_bot_…`), and a user JSON may say `bot`. What a bot wrote is not people's news. */
export const isBot = (author: Record<string, unknown> | undefined): boolean => {
  const name = typeof author?.username === "string" ? author.username : ""
  return author?.bot === true || /^(?:project|group)_\d+_bot/i.test(name) || /[-_]bot$/i.test(name)
}

export function parseDiscussions(json: unknown, author: string): Discussions {
  const remarks: MollyGit.Remark[] = []
  const bots = new Set<string>()
  let open = 0
  let total = 0
  for (const item of list(json)) {
    const discussion = record(item)
    if (!discussion) continue
    const notes = list(discussion.notes).flatMap((note) => {
      const row = record(note)
      return row && row.system !== true ? [row] : []
    })
    const resolvable = notes.filter((note) => note.resolvable === true)
    if (resolvable.length > 0) {
      total += 1
      if (resolvable.some((note) => note.resolved !== true)) open += 1
    }
    for (const note of notes) {
      const body = MollyGit.excerpt(note.body)
      if (!body) continue
      if (isBot(record(note.author))) bots.add(text(record(note.author)?.username, 60) || "unknown")
      remarks.push({
        author: text(record(note.author)?.username, 60) || "unknown",
        kind: "comment",
        text: body,
        at: text(note.created_at, 40),
        ...(note.resolvable === true ? { resolved: note.resolved === true } : {}),
        ...(note.type === "DiffNote" ? { inline: true } : {}),
      })
    }
  }
  const sorted = remarks.toSorted((a, b) => a.at.localeCompare(b.at))
  return {
    remarks: sorted.slice(-MollyGit.MAX_REMARKS),
    others: sorted.filter((remark) => remark.author !== author && !bots.has(remark.author)).length,
    threads: { open, total },
  }
}

// ---- approvals ----------------------------------------------------------------------------------------------------

export type Approvals = { readonly required: number; readonly given: number; readonly approved: boolean }

/**
 * `GET /projects/:id/merge_requests/:iid/approvals`. `approvals_required` is Enterprise only: without it, `required` is 0 (nobody
 * said how many) and `approved` is what GitLab says.
 */
export function parseApprovals(json: unknown): Approvals | undefined {
  const row = record(json)
  if (!row) return undefined
  const count = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0)
  return { required: count(row.approvals_required), given: list(row.approved_by).length, approved: row.approved === true }
}

// ---- the project's merge settings ---------------------------------------------------------------------------------

export type Project = {
  readonly method: "merge" | "rebase_merge" | "ff"
  readonly squash: "never" | "always" | "default_on" | "default_off"
}

/** `GET /projects/:id`: how the project merges, and whether squashing is allowed. A project that says nothing merges with a merge commit. */
export function parseProject(json: unknown): Project | undefined {
  const row = record(json)
  if (!row) return undefined
  const method = row.merge_method === "rebase_merge" || row.merge_method === "ff" ? row.merge_method : "merge"
  const squash =
    row.squash_option === "never" || row.squash_option === "always" || row.squash_option === "default_on" ? row.squash_option : "default_off"
  return { method, squash }
}

/**
 * The merge strategies a project allows, in the order the dialog shows them, in the three words the window knows. A project
 * that merges by fast-forward has no merge commit, which is GitHub's "rebase and merge"; one that merges with a merge commit
 * (also the semi-linear `rebase_merge`) is "merge". Squash is offered unless the project forbids it, and is the only choice when
 * it is required.
 */
export function mergeMethods(project: Project | undefined): readonly MollyGit.MergeMethod[] {
  const base: MollyGit.MergeMethod = project?.method === "ff" ? "rebase" : "merge"
  if (project?.squash === "always") return ["squash"]
  if (project?.squash === "never") return [base]
  return [base, "squash"]
}

// ---- the snapshot -------------------------------------------------------------------------------------------------

export type Parts = {
  readonly mr: Mr
  /** The head pipeline's jobs, when they could be read. */
  readonly jobs?: readonly MollyGit.Check[]
  readonly discussions?: Discussions
  readonly approvals?: Approvals
  readonly project?: Project
  /** The jobs or the discussions were more than could be read: what is here is a part. */
  readonly partial?: boolean
}

/**
 * The snapshot of a merge request from what was read. Every part but the merge request itself may be missing (a permission, a
 * tier, an old server): the snapshot says what it knows and leaves the rest out, rather than failing the look.
 */
export function snapshot(ref: MollyGit.Ref, now: number, parts: Parts): MollyGit.Snapshot {
  const { mr, jobs, discussions, approvals, project } = parts
  const pipeline = mr.pipeline
  const checks: readonly MollyGit.Check[] = jobs && jobs.length > 0 ? jobs : pipeline ? [{ name: "pipeline", state: pipeline.state, link: pipeline.link }] : []
  const summary = MollyGit.summarizeChecks(checks)
  // A pipeline that failed with no failed job (a broken config, a failed stage setup) is still red.
  const ci: MollyGit.Snapshot["ci"] =
    pipeline?.state === "fail" && summary.failed === 0
      ? MollyGit.summarizeChecks([{ name: "pipeline", state: "fail", link: pipeline.link }, ...checks])
      : summary
  const review: MollyGit.ReviewDecision | undefined = mr.changesRequested
    ? "changes_requested"
    : approvals?.approved && approvals.given > 0
      ? "approved"
      : approvals && approvals.required > approvals.given
        ? "review_required"
        : undefined
  const methods = mergeMethods(project)
  return {
    ref: { ...ref, number: mr.number },
    title: mr.title,
    state: mr.state,
    headSha: mr.headSha,
    headBranch: mr.headBranch,
    baseBranch: mr.baseBranch,
    ci: pipeline ? { ...ci, pipeline } : ci,
    merge: mr.merge,
    ...(project || mr.reason ? { mergePlan: { methods, ...(mr.reason ? { reason: mr.reason } : {}) } } : {}),
    ...(mr.author ? { author: mr.author } : {}),
    ...(mr.fork ? { fork: true } : {}),
    ...(review ? { review } : {}),
    ...(discussions ? { threads: discussions.threads } : {}),
    ...(approvals ? { approvals: { required: approvals.required, given: approvals.given } } : {}),
    comments: discussions ? discussions.others : mr.notes,
    remarks: discussions?.remarks ?? [],
    ...(parts.partial ? { partial: true } : {}),
    fetchedAt: now,
  }
}

// ---- the diff -------------------------------------------------------------------------------------------------------------

/**
 * A merge request's file list (`/diffs`, or `/changes` on a GitLab that has no `/diffs`) as one unified diff. Each item carries
 * its own `diff` text (hunks only), so the headers are written here. A file whose diff GitLab left out (`too_large`, `collapsed`,
 * or a binary one) is named with a line saying so, so the reviewer knows it was not shown. Paths are cleaned: they are text from outside.
 */
export function composeDiff(items: readonly unknown[]): string {
  const parts: string[] = []
  for (const item of items) {
    const row = MollyGit.read.record(item)
    if (!row) continue
    const to = MollyGit.read.text(row.new_path, 300).replace(/\s+/g, " ").trim()
    const from = MollyGit.read.text(row.old_path, 300).replace(/\s+/g, " ").trim() || to
    if (!to) continue
    const diff = typeof row.diff === "string" ? row.diff : ""
    const head = `diff --git a/${from} b/${to}\n${row.new_file === true ? "new file\n" : ""}${row.deleted_file === true ? "deleted file\n" : ""}${row.renamed_file === true ? `rename from ${from}\nrename to ${to}\n` : ""}`
    const left = row.too_large === true || row.collapsed === true
    parts.push(diff && !left ? `${head}--- a/${from}\n+++ b/${to}\n${diff}${diff.endsWith("\n") ? "" : "\n"}` : `${head}[the diff of this file is not shown: ${left ? "GitLab left it out because it is large" : "binary or empty"}]\n`)
  }
  return parts.join("")
}
