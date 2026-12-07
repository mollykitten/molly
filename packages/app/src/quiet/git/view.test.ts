import { describe, expect, test } from "bun:test"
import type { MollyGit } from "@opencode/schema/molly-git"
import type { MollyReview } from "@opencode/schema/molly-review"
import { ALL_METHODS, available, chipOf, commands, createdPrIn, live, markTone, needsWork, prOf, reviewOf, wording, wrapUpOf } from "./view"

const ref: MollyGit.Ref = { host: "github", hostname: "github.com", repo: "o/r", number: 57, url: "https://github.com/o/r/pull/57" }

const snapshot = (patch: Partial<MollyGit.Snapshot> = {}, ci: Partial<MollyGit.Snapshot["ci"]> = {}): MollyGit.Snapshot => ({
  ref,
  title: "A change",
  state: "open",
  headSha: "abc",
  headBranch: "feature",
  baseBranch: "molly-base",
  ci: { state: "passing", failed: 0, pending: 0, passed: 2, checks: [], ...ci },
  merge: "mergeable",
  comments: 0,
  remarks: [],
  fetchedAt: 1,
  ...patch,
})

const binding = (patch: Partial<MollyGit.Snapshot> = {}, ci: Partial<MollyGit.Snapshot["ci"]> = {}): MollyGit.Binding => ({
  sessionID: "ses_1",
  ref,
  snapshot: snapshot(patch, ci),
  autoFix: false,
})

const t = (key: string, params?: Record<string, string | number>) => `${key}${params ? JSON.stringify(params) : ""}`

describe("chip", () => {
  test("an open pull request with passing CI says only that", () => {
    const chip = chipOf(prOf(binding()), t)
    expect(chip.label).toBe("#57")
    expect(chip.state).toMatchObject({ kind: "open", tone: "ok" })
    expect(chip.ci).toMatchObject({ kind: "passing", tone: "ok" })
    expect(chip.merge).toBeUndefined()
  })

  test("failing CI carries the number of failed checks, conflicts say so, blocked is a warning", () => {
    const failing = chipOf(prOf(binding({ merge: "conflicting" }, { state: "failing", failed: 2 })), t)
    expect(failing.ci).toEqual({ kind: "failing", tone: "bad", text: 'quiet.git.ci.failing{"count":2}' })
    expect(failing.merge).toMatchObject({ kind: "conflicting", tone: "bad" })
    expect(chipOf(prOf(binding({ merge: "blocked" })), t).merge).toMatchObject({ tone: "warn" })
    expect(chipOf(prOf(binding({}, { state: "pending", pending: 1 })), t).ci).toMatchObject({ kind: "pending", tone: "warn" })
  })

  test("a draft is muted, a merged or closed one drops CI and merge", () => {
    expect(chipOf(prOf(binding({ state: "draft" })), t).state).toMatchObject({ kind: "draft", tone: "muted" })

    for (const state of ["merged", "closed"] as const) {
      const chip = chipOf(prOf(binding({ state, merge: "conflicting" }, { state: "failing", failed: 1 })), t)
      expect(chip.ci).toBeUndefined()
      expect(chip.merge).toBeUndefined()
    }

    expect(chipOf(prOf(binding({ state: "merged" })), t).state.tone).toBe("accent")
  })

  test("no checks at all shows no CI; a pull request not looked at yet is just its number", () => {
    expect(chipOf(prOf(binding({}, { state: "none", passed: 0 })), t).ci).toBeUndefined()
    const unseen = prOf({ sessionID: "ses_1", ref, autoFix: false })
    expect(unseen).toMatchObject({ state: "unknown", number: 57, checks: [] })
    expect(chipOf(unseen, t).ci).toBeUndefined()
  })

  test("checks that were all skipped say so, in a warning tone, and are no pass", () => {
    const skipped = chipOf(prOf(binding({}, { state: "skipped", passed: 0 })), t)
    expect(skipped.ci).toMatchObject({ kind: "skipped", tone: "warn", text: "quiet.git.ci.skipped" })
    expect(markTone(prOf(binding({}, { state: "skipped", passed: 0 })))).toBe("warn")
    expect(available(prOf(binding({}, { state: "skipped", passed: 0 }))).has("merge")).toBe(false)
  })

  test("a GitLab merge request whose pipeline has only manual jobs can still be merged when GitLab says it is mergeable; GitHub's cannot", () => {
    const gitlab: MollyGit.Ref = { host: "gitlab", hostname: "git.corp.example", repo: "g/r", number: 5, url: "https://git.corp.example/g/r/-/merge_requests/5" }
    const manual = prOf({ sessionID: "ses_1", ref: gitlab, snapshot: { ...snapshot({}, { state: "skipped", passed: 0 }), ref: gitlab }, autoFix: false })
    expect(available(manual).has("merge")).toBe(true)
    expect(available({ ...manual, merge: "blocked" }).has("merge")).toBe(false)
    expect(available({ ...manual, ci: "failing" }).has("merge")).toBe(false)
  })

  test("a part of the checks or comments is said to be a part", () => {
    expect(prOf(binding()).partial).toBe(false)
    expect(prOf(binding({ partial: true })).partial).toBe(true)
  })

  test("a failed look keeps the last snapshot and carries the reason", () => {
    expect(prOf({ ...binding(), error: "gh is not signed in." })).toMatchObject({ error: "gh is not signed in.", state: "open" })
  })
})

describe("sidebar mark and work", () => {
  test("the worst thing wins; a finished pull request shows its own state", () => {
    expect(markTone(prOf(binding({}, { state: "failing", failed: 1 })))).toBe("bad")
    expect(markTone(prOf(binding({ merge: "conflicting" })))).toBe("bad")
    expect(markTone(prOf(binding({}, { state: "pending", pending: 1 })))).toBe("warn")
    expect(markTone(prOf(binding()))).toBe("ok")
    expect(markTone(prOf(binding({ state: "draft" })))).toBe("muted")
    expect(markTone(prOf(binding({ state: "merged" })))).toBe("accent")
  })

  test("needs work: failing CI or conflicts on a live pull request", () => {
    expect(needsWork(prOf(binding({}, { state: "failing", failed: 1 })))).toBe(true)
    expect(needsWork(prOf(binding({ state: "merged", merge: "conflicting" })))).toBe(false)
    expect(live(prOf(binding({ state: "closed" })))).toBe(false)
  })
})

describe("which actions make sense", () => {
  const names = (value: Parameters<typeof available>[0]) => [...available(value)].sort()

  test("no pull request: commit and Create PR", () => {
    expect(names(undefined)).toEqual(["commit", "create_pr"])
    expect(names(prOf(binding({ state: "merged" })))).toEqual(["commit", "create_pr"])
  })

  test("a healthy open pull request offers Merge, and nothing to fix", () => {
    expect(names(prOf(binding()))).toEqual(["commit", "merge"])
  })

  test("failing CI offers Fix CI and no Merge; comments and conflicts offer their own", () => {
    expect(names(prOf(binding({ comments: 2 }, { state: "failing", failed: 1 })))).toEqual(["address_comments", "commit", "fix_ci"])
    expect(names(prOf(binding({ merge: "conflicting" })))).toEqual(["commit", "resolve_conflicts"])
    expect(names(prOf(binding({ review: "changes_requested" })))).toEqual(["address_comments", "commit", "merge"])
  })

  test("a draft or a pull request still running its checks cannot be merged", () => {
    expect(available(prOf(binding({ state: "draft" }))).has("merge")).toBe(false)
    expect(available(prOf(binding({}, { state: "pending", pending: 1 }))).has("merge")).toBe(false)
    expect(available(prOf(binding({ merge: "blocked" }))).has("merge")).toBe(false)
  })
})

describe("the next-step box", () => {
  type WrapInput = { recap: string; ask?: string; actions?: readonly { action?: string; label?: string }[] }

  const call = (input: WrapInput, status = "completed") => ({ type: "tool", name: "wrap_up", id: "call_1", state: { status, input } })
  const assistant = (...content: object[]) => ({ type: "assistant", id: "msg_1", content })
  const all = new Set<MollyGit.Action>(["commit", "create_pr", "fix_ci", "address_comments", "resolve_conflicts", "merge"])

  test("shows the agent's last call in the final message", () => {
    const box = wrapUpOf(
      [
        { type: "user", id: "u" },
        assistant(
          { type: "text", text: "Done." },
          call({ recap: "Added the chip.", ask: "Commit it?", actions: [{ action: "commit" }, { label: "Not now" }] }),
        ),
      ],
      all,
    )

    expect(box).toEqual({
      id: "call_1",
      recap: "Added the chip.",
      ask: "Commit it?",
      buttons: [
        { kind: "action", action: "commit" },
        { kind: "reply", label: "Not now" },
      ],
    })
  })

  test("a call still running or failed, a user message after it, or no recap shows nothing", () => {
    expect(wrapUpOf([assistant(call({ recap: "x" }, "running"))], all)).toBeUndefined()
    expect(wrapUpOf([assistant(call({ recap: "x" }, "error"))], all)).toBeUndefined()
    expect(wrapUpOf([assistant(call({ recap: "x" })), { type: "user", id: "u2" }], all)).toBeUndefined()
    expect(wrapUpOf([assistant(call({ recap: "x" })), { type: "shell", id: "s" }], all)).toBeUndefined()
    expect(wrapUpOf([assistant(call({ recap: "  " }))], all)).toBeUndefined()
    expect(wrapUpOf([assistant({ type: "text", text: "no tool" })], all)).toBeUndefined()
  })

  test("an action that makes no sense now is dropped, and the question goes with the last button", () => {
    const only = new Set<MollyGit.Action>(["commit"])
    const box = wrapUpOf([assistant(call({ recap: "Green.", ask: "Merge?", actions: [{ action: "merge" }] }))], only)
    expect(box).toEqual({ id: "call_1", recap: "Green.", ask: undefined, buttons: [] })
  })

  test("an action outside the closed list never becomes a button", () => {
    const box = wrapUpOf([assistant(call({ recap: "x", ask: "y?", actions: [{ action: "delete_branch" }, { action: "rm" }] }))], all)
    expect(box?.buttons).toEqual([])
  })

  test("a turn of several assistant messages: the box is found when the model spoke once more after the tool call", () => {
    const box = wrapUpOf(
      [
        { type: "user", id: "u" },
        assistant(call({ recap: "In the middle.", ask: "Commit it?", actions: [{ action: "commit" }] })),
        assistant({ type: "text", text: "That is everything." }),
      ],
      all,
    )

    expect(box?.recap).toBe("In the middle.")
    // But not one the person already answered: a user message in between ends the turn.
    expect(
      wrapUpOf([assistant(call({ recap: "Old." })), { type: "user", id: "u2" }, assistant({ type: "text", text: "Fine." })], all),
    ).toBeUndefined()
  })

  test("the last call wins when the agent called it twice", () => {
    const box = wrapUpOf([assistant(call({ recap: "first" }), call({ recap: "second" }))], all)
    expect(box?.recap).toBe("second")
  })
})

describe("the pull request an agent opened", () => {
  const shell = (command: string, output: string, status = "completed") => ({
    type: "tool",
    name: "shell",
    state: { status, input: { command }, content: [{ type: "text", text: output }] },
  })

  const assistant = (...content: object[]) => ({ type: "assistant", id: "m", content })

  test("takes the link gh pr create printed, GitHub or GitLab", () => {
    expect(createdPrIn([{ type: "user" }, assistant(shell("gh pr create --draft --repo o/r", "https://github.com/o/r/pull/12\n"))])?.number).toBe(12)
    expect(
      createdPrIn([assistant(shell("glab mr create --draft", "!7 ... https://gitlab.example.com/g/s/r/-/merge_requests/7"))]),
    ).toMatchObject({ host: "gitlab", number: 7 })
  })

  test("a link from any other command, a failed command or an earlier turn is not the session's own", () => {
    expect(createdPrIn([assistant(shell("cat notes.md", "see https://github.com/o/r/pull/9"))])).toBeUndefined()
    expect(createdPrIn([assistant(shell("gh pr create", "https://github.com/o/r/pull/9", "error"))])).toBeUndefined()
    expect(
      createdPrIn([assistant(shell("gh pr create", "https://github.com/o/r/pull/9")), { type: "user" }, assistant({ type: "text", text: "ok" })]),
    ).toBeUndefined()
    expect(createdPrIn([assistant(shell("gh pr view 3 && echo gh pr create", "https://github.com/o/r/pull/9"))])).toBeUndefined()
  })

  test("only a command that starts with gh pr create counts: words in another command, in quotes or in a search are not", () => {
    const link = "https://github.com/o/r/pull/9"

    for (const command of [
      `echo "gh pr create"; echo ${link}`,
      `echo "x; gh pr create"`,
      `rg 'gh pr create' docs/`,
      `grep -rn "glab mr create" .`,
      `cat NOTES.md # gh pr create`,
      `echo 'a && gh pr create'`,
    ])
      expect(createdPrIn([assistant(shell(command, link))])).toBeUndefined()

    for (const command of [
      "gh pr create --draft",
      "git push -u origin x && gh pr create --draft --repo o/r",
      "GH_PROMPT_DISABLED=1 gh pr create --title t",
      "cd sub; glab mr create --draft",
      "echo done\ngh pr create",
    ])
      expect(createdPrIn([assistant(shell(command, link))])?.number).toBe(9)
  })

  test("commands splits at separators outside quotes only", () => {
    expect(commands('git push && gh pr create --body "a; b | c"')).toEqual(["git push", 'gh pr create --body "a; b | c"'])
    expect(commands("a | b || c ; d")).toEqual(["a", "b", "c", "d"])
    expect(commands('echo "unterminated; gh pr create')).toEqual(['echo "unterminated; gh pr create'])
  })

  test("the last link wins when there are two", () => {
    expect(
      createdPrIn([
        assistant(shell("gh pr create", "https://github.com/o/r/pull/1"), shell("gh pr create", "https://github.com/o/r/pull/2")),
      ])?.number,
    ).toBe(2)
  })
})

describe("a merge request on GitLab", () => {
  const glRef: MollyGit.Ref = { host: "gitlab", hostname: "git.example.com:8443", repo: "g/s/r", number: 212, url: "https://git.example.com:8443/g/s/r/-/merge_requests/212" }

  const gitlab = (patch: Partial<MollyGit.Snapshot> = {}): MollyGit.Binding => ({
    sessionID: "ses_1",
    ref: glRef,
    snapshot: { ...snapshot({ ref: glRef }), ...patch },
    autoFix: false,
  })

  test("the chip says !212 and GitHub's stays #57", () => {
    expect(prOf(gitlab()).mark).toBe("!212")
    expect(chipOf(prOf(gitlab()), (key) => key).label).toBe("!212")
    expect(prOf({ sessionID: "ses_1", ref, autoFix: false }).mark).toBe("#57")
  })

  test("the words are GitLab's own for the keys that differ and GitHub's key for everything else", () => {
    expect(wording("quiet.git.checks", "gitlab")).toBe("quiet.git.checks.gitlab")
    expect(wording("quiet.git.ci.passing", "gitlab")).toBe("quiet.git.ci.passing.gitlab")
    expect(wording("quiet.git.checks", "github")).toBe("quiet.git.checks")
    expect(wording("quiet.git.action.fix_ci", "gitlab")).toBe("quiet.git.action.fix_ci")
  })

  test("a resolved thread is nothing left to answer; open ones are, and so is a request for changes", () => {
    expect(available(prOf(gitlab({ comments: 3, threads: { open: 0, total: 3 } }))).has("address_comments")).toBe(false)
    expect(available(prOf(gitlab({ comments: 3, threads: { open: 1, total: 3 } }))).has("address_comments")).toBe(true)
    expect(available(prOf(gitlab({ comments: 0, review: "changes_requested" }))).has("address_comments")).toBe(true)
    // GitHub has no threads here: any comment counts, as before.
    expect(available(prOf(binding({ comments: 2 }))).has("address_comments")).toBe(true)
  })

  test("the merge dialog offers what the project allows, all three where the forge says nothing", () => {
    expect(prOf(gitlab()).mergeMethods).toEqual(ALL_METHODS)
    expect(prOf(gitlab({ mergePlan: { methods: ["merge"] } })).mergeMethods).toEqual(["merge"])
    expect(prOf(gitlab({ mergePlan: { methods: ["squash", "merge"], reason: "approvals" } })).blockReason).toBe("approvals")
  })

  test("failed job ids come from the checks that failed and have an id", () => {
    const checks: MollyGit.Check[] = [
      { name: "unit", group: "test", id: "5002", state: "fail", link: "" },
      { name: "lint", group: "test", id: "5001", state: "pass", link: "" },
      { name: "no id", state: "fail", link: "" },
    ]

    expect(prOf(gitlab({ ci: { state: "failing", failed: 2, pending: 0, passed: 1, checks } })).failedJobs).toEqual(["5002"])
  })
})

describe("the background review of a pull request", () => {
  const finding = (id: string, severity: MollyReview.Severity, patch: Partial<MollyReview.Finding> = {}): MollyReview.Finding => ({
    id,
    severity,
    title: `title ${id}`,
    body: `body ${id}`,
    ...patch,
  })

  const entry = (review: Partial<MollyReview.Review> = {}, rest: Partial<MollyReview.Entry> = {}): MollyReview.Entry => ({
    sessionID: "ses_1",
    review: { url: ref.url, headSha: "abcdef0123456", status: "done", startedAt: 1, findings: [], ...review },
    dismissed: [],
    posted: [],
    ...rest,
  })

  const pr = prOf(binding({ headSha: "abcdef0123456" }))

  test("there is nothing to show without a review, for another pull request or for one that is over", () => {
    expect(reviewOf(undefined, pr, t)).toBeUndefined()
    expect(reviewOf(entry({ url: "https://github.com/o/r/pull/58" }), pr, t)).toBeUndefined()
    expect(reviewOf(entry({ findings: [finding("a", "nit")] }), prOf(binding({ state: "merged", headSha: "abcdef0123456" })), t)).toBeUndefined()
  })

  test("notes the person dismissed are gone, the count and the important ones are of what is left, posted ones stay marked", () => {
    const found = reviewOf(
      entry({ findings: [finding("a", "important", { file: "src/x.ts", line: 4 }), finding("b", "nit"), finding("c", "important", { file: "src/y.ts" })] }, { dismissed: ["c"], posted: ["b"] }),
      pr,
      t,
    )

    expect(found?.state).toBe("found")
    expect(found?.items.map((item) => item.id)).toEqual(["a", "b"])
    expect(found?.important).toBe(1)
    expect(found?.items[0]?.place).toBe("src/x.ts:4")
    expect(found?.items.map((item) => item.posted)).toEqual([false, true])
    expect(found?.sha).toBe("abcdef0")
  })

  test("a file without a line is the file; no file is no place", () => {
    const found = reviewOf(entry({ findings: [finding("a", "nit", { file: "src/y.ts" }), finding("b", "nit")] }), pr, t)

    expect(found?.items.map((item) => item.place)).toEqual(["src/y.ts", undefined])
  })

  test("a review that read the changes and found nothing, or whose notes were all dismissed, is clean", () => {
    expect(reviewOf(entry(), pr, t)?.state).toBe("clean")
    expect(reviewOf(entry({ findings: [finding("a", "nit")] }, { dismissed: ["a"] }), pr, t)?.state).toBe("clean")
  })

  test("a running review has no notes, and a skipped one says why in the window's own words", () => {
    expect(reviewOf(entry({ status: "running" }), pr, t)).toMatchObject({ state: "running", items: [] })

    const skipped = reviewOf(entry({ status: "skipped", reason: "no-model" }), pr, t)
    expect(skipped).toMatchObject({ state: "skipped", items: [], hint: "quiet.git.review.skipped.no-model" })
    expect(reviewOf(entry({ status: "skipped" }), pr, t)?.hint).toBe("quiet.git.review.skipped.error")
    // A limit says which one: the cost of one review, the day's reviews of the session, or a diff the forge will not give.
    expect(reviewOf(entry({ status: "skipped", reason: "limit", limit: "daily" }), pr, t)?.hint).toBe(`quiet.git.review.skipped.limit.daily${JSON.stringify({ limit: 20 })}`)
    expect(reviewOf(entry({ status: "skipped", reason: "limit", limit: "size" }), pr, t)?.hint).toBe("quiet.git.review.skipped.limit.size")
    expect(reviewOf(entry({ status: "skipped", reason: "limit" }), pr, t)?.hint).toBe("quiet.git.review.skipped.limit.cost")
  })

  test("a newer commit than the one read makes the review stale; an unknown head does not", () => {
    expect(reviewOf(entry({ findings: [finding("a", "nit")] }), pr, t)?.stale).toBe(false)
    expect(reviewOf(entry({ findings: [finding("a", "nit")] }), prOf(binding({ headSha: "fedcba9876543" })), t)?.stale).toBe(true)
    expect(reviewOf(entry({ findings: [finding("a", "nit")] }), prOf(binding({ headSha: "" })), t)?.stale).toBe(false)
  })

  test("a partial read and its model are carried to the window", () => {
    const found = reviewOf(entry({ partial: true, model: "openai/gpt-x", findings: [finding("a", "nit")] }), pr, t)

    expect(found).toMatchObject({ partial: true, model: "openai/gpt-x" })
  })
})
