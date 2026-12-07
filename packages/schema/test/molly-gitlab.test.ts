import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { MollyGit } from "../src/molly-git.js"
import { MollyGitlab } from "../src/molly-gitlab.js"

// Shaped after the examples in docs.gitlab.com/api (merge requests, discussions, jobs, approvals, projects), not recorded from a host.
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(import.meta.dir, "fixtures/git/gitlab", name), "utf8"))
const ref = MollyGit.parseRef("https://git.corp.example/group/sub/repo/-/merge_requests/212")!

const all = () => {
  const mr = MollyGitlab.parseMr(fixture("mr.json"))!
  return MollyGitlab.snapshot(ref, 1000, {
    mr,
    jobs: MollyGitlab.parseJobs(fixture("jobs.json")),
    discussions: MollyGitlab.parseDiscussions(fixture("discussions.json"), mr.author),
    approvals: MollyGitlab.parseApprovals(fixture("approvals.json")),
    project: MollyGitlab.parseProject(fixture("project.json")),
  })
}

describe("pipeline and job status in the common model", () => {
  const table: readonly [string, MollyGit.CheckState][] = [
    ["success", "pass"],
    ["failed", "fail"],
    ["canceled", "cancelled"],
    ["canceling", "cancelled"],
    ["skipped", "skipped"],
    ["manual", "skipped"],
    ["scheduled", "skipped"],
    ["created", "pending"],
    ["waiting_for_resource", "pending"],
    ["preparing", "pending"],
    ["pending", "pending"],
    ["running", "pending"],
    ["something-new", "pending"],
  ]
  for (const [status, state] of table) test(`${status} is ${state}`, () => expect(MollyGitlab.checkState(status)).toBe(state))
  test("not a string is pending", () => expect(MollyGitlab.checkState(undefined)).toBe("pending"))
})

describe("the merge status of a merge request", () => {
  const cases: readonly [string, MollyGit.Mergeability, MollyGit.BlockReason | undefined][] = [
    ["mergeable", "mergeable", undefined],
    ["conflict", "conflicting", undefined],
    ["checking", "unknown", undefined],
    ["unchecked", "unknown", undefined],
    ["preparing", "unknown", undefined],
    ["ci_must_pass", "blocked", "ci"],
    ["ci_still_running", "blocked", "ci"],
    ["not_approved", "blocked", "approvals"],
    ["requested_changes", "blocked", "approvals"],
    ["discussions_not_resolved", "blocked", "discussions"],
    ["need_rebase", "blocked", "rebase"],
    ["draft_status", "blocked", "draft"],
    ["merge_request_blocked", "blocked", "other"],
    ["status_checks_must_pass", "blocked", "other"],
  ]
  for (const [status, merge, reason] of cases)
    test(`${status} → ${merge}${reason ? ` (${reason})` : ""}`, () => expect(MollyGitlab.mergeStatus(status, undefined, false)).toEqual(reason ? { merge, reason } : { merge }))

  test("conflicts win over the status, and an old server's merge_status is read", () => {
    expect(MollyGitlab.mergeStatus("mergeable", undefined, true)).toEqual({ merge: "conflicting" })
    expect(MollyGitlab.mergeStatus(undefined, "can_be_merged", false)).toEqual({ merge: "mergeable" })
    expect(MollyGitlab.mergeStatus(undefined, "cannot_be_merged", false)).toEqual({ merge: "conflicting" })
    expect(MollyGitlab.mergeStatus(undefined, undefined, false)).toEqual({ merge: "unknown" })
  })
})

describe("a merge request with a failing pipeline, unresolved threads and one approval of two", () => {
  const snapshot = all()

  test("the change itself", () => {
    expect(snapshot).toMatchObject({ title: "Fix the tunnel restart", state: "open", headBranch: "fix-tunnel", baseBranch: "main", author: "alina", merge: "blocked" })
    expect(snapshot.ref).toMatchObject({ host: "gitlab", hostname: "git.corp.example", repo: "group/sub/repo", number: 212 })
    expect(snapshot.fork).toBeUndefined()
  })

  test("jobs are the checks, named by stage; a failed job that may fail is not red", () => {
    expect(snapshot.ci).toMatchObject({ state: "failing", failed: 1, pending: 1, passed: 1 })
    expect(snapshot.ci.pipeline).toEqual({ id: "9001", state: "fail", link: "https://git.corp.example/group/sub/repo/-/pipelines/9001" })
    // The failing job is first; its id is there for its log.
    expect(snapshot.ci.checks[0]).toEqual({ name: "unit", state: "fail", link: "https://git.corp.example/group/sub/repo/-/jobs/5002", group: "test", id: "5002" })
    expect(snapshot.ci.checks.find((check) => check.name === "e2e")?.state).toBe("skipped")
    expect(snapshot.ci.checks.find((check) => check.name === "deploy")?.state).toBe("skipped")
  })

  test("discussions: system notes dropped, the author's own replies are not news, unresolved threads counted", () => {
    expect(snapshot.threads).toEqual({ open: 1, total: 2 })
    // maks wrote two, kira one; alina (the author) wrote a reply and a system note.
    expect(snapshot.comments).toBe(3)
    expect(snapshot.remarks.map((remark) => remark.author)).toEqual(["maks", "alina", "maks", "kira"])
    expect(snapshot.remarks[0]).toMatchObject({ kind: "comment", resolved: false, inline: true })
    expect(snapshot.remarks[2]).not.toHaveProperty("resolved")
    expect(snapshot.remarks[0]!.text).toBe("This races with the restart handler. Can we take the lock first?")
  })

  test("approvals, and what the project allows", () => {
    expect(snapshot.approvals).toEqual({ required: 2, given: 1 })
    expect(snapshot.review).toBe("review_required")
    expect(snapshot.mergePlan).toEqual({ methods: ["merge", "squash"], reason: "ci" })
  })

  test("the model has no GitLab words", () => {
    expect(JSON.stringify({ ...snapshot, ref: undefined })).not.toMatch(/merge_request|iid|head_pipeline|detailed/)
  })
})

describe("what is missing is left out, not made up", () => {
  const mr = MollyGitlab.parseMr(fixture("mr.json"))!

  test("only the merge request: the pipeline is one check, comments are the note count", () => {
    const snapshot = MollyGitlab.snapshot(ref, 0, { mr })
    expect(snapshot.ci.checks).toEqual([{ name: "pipeline", state: "fail", link: "https://git.corp.example/group/sub/repo/-/pipelines/9001" }])
    expect(snapshot.comments).toBe(4)
    expect(snapshot.threads).toBeUndefined()
    expect(snapshot.approvals).toBeUndefined()
    expect(snapshot.mergePlan).toEqual({ methods: ["merge", "squash"], reason: "ci" })
  })

  test("no pipeline is no CI; a pipeline that failed with no failed job is still red", () => {
    expect(MollyGitlab.snapshot(ref, 0, { mr: { ...mr, pipeline: undefined } }).ci.state).toBe("none")
    const configError = MollyGitlab.snapshot(ref, 0, { mr, jobs: [] })
    expect(configError.ci).toMatchObject({ state: "failing", failed: 1 })
    const passingJobs = MollyGitlab.snapshot(ref, 0, { mr, jobs: [{ name: "a", state: "pass", link: "" }] })
    expect(passingJobs.ci).toMatchObject({ state: "failing", failed: 1 })
  })

  test("an unresolved merge request that has everything is mergeable", () => {
    const ok = MollyGitlab.parseMr({ ...(fixture("mr.json") as object), detailed_merge_status: "mergeable", head_pipeline: { id: 9001, status: "success" } })!
    const snapshot = MollyGitlab.snapshot(ref, 0, { mr: ok, jobs: [{ name: "unit", state: "pass", link: "" }], approvals: { required: 0, given: 1, approved: true } })
    expect(snapshot).toMatchObject({ merge: "mergeable", ci: { state: "passing" }, review: "approved" })
    expect(snapshot.mergePlan).toBeUndefined()
  })

  test("a fork, a draft, a merged and a closed request", () => {
    const row = fixture("mr.json") as Record<string, unknown>
    expect(MollyGitlab.parseMr({ ...row, source_project_id: 9 })?.fork).toBe(true)
    expect(MollyGitlab.parseMr({ ...row, draft: true })?.state).toBe("draft")
    expect(MollyGitlab.parseMr({ ...row, state: "merged" })?.state).toBe("merged")
    expect(MollyGitlab.parseMr({ ...row, state: "locked" })?.state).toBe("closed")
    expect(MollyGitlab.parseMr({ ...row, detailed_merge_status: "requested_changes" })?.changesRequested).toBe(true)
    expect(MollyGitlab.parseMr([])).toBeUndefined()
    expect(MollyGitlab.parseMr({ iid: 0 })).toBeUndefined()
  })

  test("text from outside is cleaned and cut", () => {
    const hostile = MollyGitlab.parseMr({ ...(fixture("mr.json") as object), title: `a\u0007b${"x".repeat(500)}` })!
    expect(hostile.title.startsWith("ab")).toBe(true)
    expect(hostile.title.length).toBe(200)
    const jobs = MollyGitlab.parseJobs([{ id: 1, name: "x", status: "failed", web_url: "javascript:alert(1)" }, { id: "no", name: "y", status: "success", web_url: "http://insecure.example" }])
    expect(jobs.map((job) => job.link)).toEqual(["", ""])
    expect(jobs[1]).not.toHaveProperty("id")
  })
})

describe("how a project merges", () => {
  const project = (merge_method: string, squash_option: string) => MollyGitlab.parseProject({ merge_method, squash_option })
  test("merge commit, rebase and merge, fast-forward, squash allowed, forbidden, required", () => {
    expect(MollyGitlab.mergeMethods(project("merge", "default_off"))).toEqual(["merge", "squash"])
    expect(MollyGitlab.mergeMethods(project("rebase_merge", "default_on"))).toEqual(["merge", "squash"])
    expect(MollyGitlab.mergeMethods(project("ff", "default_off"))).toEqual(["rebase", "squash"])
    expect(MollyGitlab.mergeMethods(project("ff", "never"))).toEqual(["rebase"])
    expect(MollyGitlab.mergeMethods(project("merge", "never"))).toEqual(["merge"])
    expect(MollyGitlab.mergeMethods(project("merge", "always"))).toEqual(["squash"])
    expect(MollyGitlab.mergeMethods(undefined)).toEqual(["merge", "squash"])
  })
})

describe("paths", () => {
  test("the project is its URL-encoded full path, so subgroups are one segment", () => {
    expect(MollyGitlab.paths.mr({ repo: "group/sub/repo", number: 212 })).toBe("projects/group%2Fsub%2Frepo/merge_requests/212")
    expect(MollyGitlab.paths.jobs("g/r", "9001")).toBe("projects/g%2Fr/pipelines/9001/jobs")
  })
})

describe("what is read from a merge request's discussions and pipeline", () => {
  const discussion = (id: number, username: string, extra: Record<string, unknown> = {}) => ({
    id: String(id),
    notes: [{ id, body: `note ${id}`, system: false, resolvable: false, author: { username, ...extra }, created_at: `2026-01-01T00:0${id}:00Z` }],
  })

  test("a bot's note is a remark but is not counted as news", () => {
    const found = MollyGitlab.parseDiscussions(
      [discussion(1, "bob"), discussion(2, "project_88_bot_abc"), discussion(3, "renovate-bot"), discussion(4, "someone", { bot: true }), discussion(5, "alina")],
      "alina",
    )
    expect(found.remarks.length).toBe(5)
    expect(found.others).toBe(1)
    expect(MollyGitlab.isBot({ username: "robotics-fan" })).toBe(false)
    expect(MollyGitlab.isBot(undefined)).toBe(false)
  })

  test("the pipeline names the project that ran it, only when it is a real number", () => {
    const mr = (pipeline: unknown) => MollyGitlab.parseMr({ iid: 1, state: "opened", head_pipeline: pipeline })
    expect(mr({ id: 9, status: "success", project_id: 91 })?.pipeline).toMatchObject({ id: "9", projectId: 91 })
    expect(mr({ id: 9, status: "success", project_id: "../x" })?.pipeline?.projectId).toBeUndefined()
    expect(mr({ id: 9, status: "success", project_id: -4 })?.pipeline?.projectId).toBeUndefined()
    expect(MollyGitlab.paths.jobs(91, "9")).toBe("projects/91/pipelines/9/jobs")
    expect(MollyGitlab.paths.jobs("g/r", "9")).toBe("projects/g%2Fr/pipelines/9/jobs")
  })

  test("a part is said to be a part", () => {
    const parts = { mr: MollyGitlab.parseMr({ iid: 1, state: "opened" })! }
    expect(MollyGitlab.snapshot(ref, 1, parts).partial).toBeUndefined()
    expect(MollyGitlab.snapshot(ref, 1, { ...parts, partial: true }).partial).toBe(true)
  })
})
