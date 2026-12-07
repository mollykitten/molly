import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { MollyForges } from "../src/molly-forges.js"
import { MollyGit } from "../src/molly-git.js"

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(import.meta.dir, "fixtures/git", name), "utf8"))

const ref = MollyGit.parseRef("https://github.com/mollykitten/molly/pull/57")!

const view = (checks?: string) => MollyGit.parseGhView(fixture("gh-view.json"), ref, 1000, checks ? MollyGit.parseGhChecks(fixture(checks)) : undefined)!

describe("references", () => {
  test("a GitHub link, a GitLab link with subgroups, and a link inside text", () => {
    expect(MollyGit.parseRef("https://github.com/o/r/pull/12")).toMatchObject({ host: "github", hostname: "github.com", repo: "o/r", number: 12 })
    expect(MollyGit.parseRef("https://gitlab.example.com/g/s/r/-/merge_requests/5?x=1#note")).toMatchObject({ host: "gitlab", hostname: "gitlab.example.com", repo: "g/s/r", number: 5 })
    expect(MollyGit.findRef("Created https://github.com/o/r/pull/1 and then https://github.com/o/r/pull/2.\n")?.number).toBe(2)
  })

  test("refuses what could pass for a flag, a traversal or a non-https address", () => {
    for (const bad of [
      "http://github.com/o/r/pull/1",
      "https://github.com/-x/r/pull/1",
      "https://github.com/o/../pull/1",
      "https://github.com/o/r/pull/0",
      "https://github.com/o/r/pull/99999999999",
      "https://github.com/o/r/issues/1",
      "https://-bad.example/o/r/pull/1",
    ])
      expect(MollyGit.parseRef(bad)).toBeUndefined()
  })

  test("remotes in the three common spellings", () => {
    expect(MollyGit.parseRemote("git@github.com:mollykitten/molly.git")).toEqual({ host: "github", hostname: "github.com", repo: "mollykitten/molly" })
    expect(MollyGit.parseRemote("https://gitlab.example.com/g/s/r.git")).toEqual({ host: "gitlab", hostname: "gitlab.example.com", repo: "g/s/r" })
    expect(MollyGit.parseRemote("ssh://git@github.com/o/r")).toEqual({ host: "github", hostname: "github.com", repo: "o/r" })
    expect(MollyGit.parseRemote("/some/local/path")).toBeUndefined()
    expect(MollyGit.parseRemote("git@github.com:-oProxyCommand=x/r.git")).toBeUndefined()
  })

  test("a number is read against the remote and refused without one", () => {
    const remote = { host: "github", hostname: "github.com", repo: "o/r" } as const
    expect(MollyGit.resolveTarget("#12", remote)).toMatchObject({ ok: true, ref: { repo: "o/r", number: 12 } })
    expect(MollyGit.resolveTarget("12")).toMatchObject({ ok: false })
    expect(MollyGit.resolveTarget("hello", remote)).toMatchObject({ ok: false })
    expect(MollyGit.resolveTarget("https://github.com/a/b/pull/3", remote)).toMatchObject({ ok: true, ref: { repo: "a/b", number: 3 } })
  })

  test("--repo always names the host: HOST/OWNER/REPO for gh, the address for glab", () => {
    expect(MollyGit.repoArg({ host: "github", hostname: "github.com", repo: "o/r" })).toBe("github.com/o/r")
    expect(MollyGit.repoArg({ host: "github", hostname: "ghe.corp.example", repo: "o/r" })).toBe("ghe.corp.example/o/r")
    expect(MollyGit.repoArg({ host: "gitlab", hostname: "gitlab.com", repo: "g/s/r" })).toBe("https://gitlab.com/g/s/r")
  })

  test("a public forge's host cannot carry the other forge's path", () => {
    expect(MollyGit.parseRef("https://github.com/o/r/-/merge_requests/5")).toBeUndefined()
    expect(MollyGit.parseRef("https://gitlab.com/g/r/pull/5")).toBeUndefined()
    // A self-hosted GitLab without "gitlab" in its name is told by its path.
    expect(MollyGit.parseRef("https://git.corp.example/g/r/-/merge_requests/5")).toMatchObject({ host: "gitlab" })
  })

  test("only GitHub, GitLab and the folder's own remote host may be linked", () => {
    expect(MollyGit.linkable("github.com")).toBe(true)
    expect(MollyGit.linkable("gitlab.com")).toBe(true)
    expect(MollyGit.linkable("evil.example")).toBe(false)
    expect(MollyGit.linkable("git.corp.example", { hostname: "git.corp.example" })).toBe(true)
    expect(MollyGit.linkable("127.0.0.1")).toBe(false)
  })
})

describe("gh output", () => {
  test("gh pr view with the rollup: draft, mergeable, review required, running e2e", () => {
    const snapshot = view()
    expect(snapshot).toMatchObject({ state: "draft", headBranch: "dd-git", baseBranch: "molly-base", merge: "mergeable", review: "review_required" })
    expect(snapshot.ci).toMatchObject({ state: "pending", failed: 0, pending: 1, passed: 2 })
    // An address that is not https is dropped, not kept.
    expect(snapshot.ci.checks.find((check) => check.name === "ci/legacy")?.link).toBe("")
  })

  test("checks that were all skipped or cancelled are their own state, not a pass", () => {
    const state = (...states: MollyGit.CheckState[]) => MollyGit.summarizeChecks(states.map((checkState, index) => ({ name: `c${index}`, state: checkState, link: "" }))).state
    expect(state("skipped", "skipped")).toBe("skipped")
    expect(state("cancelled", "skipped")).toBe("skipped")
    expect(state("pass", "skipped")).toBe("passing")
    expect(state("cancelled", "fail")).toBe("failing")
    expect(state("skipped", "pending")).toBe("pending")
    expect(state()).toBe("none")
  })

  test("the finer `gh pr checks` list wins over the rollup, failing checks first", () => {
    const snapshot = view("gh-checks.failing.json")
    expect(snapshot.ci).toMatchObject({ state: "failing", failed: 2, pending: 0, passed: 1 })
    expect(snapshot.ci.checks.map((check) => check.name)).toEqual(["ci / e2e", "ci / lint", "ci / unit", "ci / docs"])
    expect(MollyGit.summarizeChecks(MollyGit.parseGhChecks(fixture("gh-checks.passing.json"))).state).toBe("passing")
    expect(MollyGit.summarizeChecks([]).state).toBe("none")
  })

  test("comments and reviews that say something count; an empty approval does not; a request for changes does", () => {
    const snapshot = view()
    // The author's own reply (and the agent's, same login) is listed but is not counted: it is nobody's news.
    expect(snapshot.comments).toBe(3)
    expect(snapshot.author).toBe("mollykitten")
    expect(snapshot.remarks.map((remark) => `${remark.author}:${remark.kind}:${remark.verdict ?? ""}`)).toEqual([
      "reviewer-a:comment:",
      "mollykitten:comment:",
      "reviewer-b:review:changes_requested",
      "reviewer-d:review:commented",
    ])
    expect(snapshot.remarks[0]?.text).toBe("Looks good. Could you add a test for the empty case?")
  })

  test("a conflict, a blocked state and a merged pull request", () => {
    const row = fixture("gh-view.json") as Record<string, unknown>
    expect(MollyGit.parseGhView({ ...row, mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" }, ref, 0)?.merge).toBe("conflicting")
    expect(MollyGit.parseGhView({ ...row, mergeable: "MERGEABLE", mergeStateStatus: "BLOCKED" }, ref, 0)?.merge).toBe("blocked")
    expect(MollyGit.parseGhView({ ...row, mergeable: "UNKNOWN", mergeStateStatus: "UNKNOWN" }, ref, 0)?.merge).toBe("unknown")
    expect(MollyGit.parseGhView({ ...row, state: "MERGED", isDraft: false }, ref, 0)?.state).toBe("merged")
    expect(MollyGit.parseGhView({ ...row, state: "CLOSED" }, ref, 0)?.state).toBe("closed")
    expect(MollyGit.parseGhView({ ...row, isDraft: false }, ref, 0)?.state).toBe("open")
  })

  test("anything that is not a pull request, and fields of the wrong type, do not throw", () => {
    expect(MollyGit.parseGhView(null, ref, 0)).toBeUndefined()
    expect(MollyGit.parseGhView({ number: "7" }, ref, 0)).toBeUndefined()
    expect(MollyGit.parseGhView({ number: 7, title: 5, comments: "x", reviews: { a: 1 }, statusCheckRollup: 3 }, ref, 0)).toMatchObject({ title: "", comments: 0, ci: { state: "none" } })
    expect(MollyGit.parseGhChecks("nope")).toEqual([])
    expect(MollyGit.parseGhChecks([null, 4, { name: "" }, { name: "x", bucket: "weird" }])).toEqual([{ name: "x", state: "pending", link: "" }])
  })

  test("a pull request from a fork says so", () => {
    const row = fixture("gh-view.json") as Record<string, unknown>
    expect(MollyGit.parseGhView({ ...row, isCrossRepository: true }, ref, 0)?.fork).toBe(true)
    expect(MollyGit.parseGhView({ ...row, isCrossRepository: false }, ref, 0)?.fork).toBeUndefined()
    expect(MollyGit.GH_VIEW_FIELDS).toContain("isCrossRepository")
  })

  test("bidi marks that reorder text on screen are cut out too", () => {
    const row = fixture("gh-view.json") as Record<string, unknown>
    expect(MollyGit.parseGhView({ ...row, title: "a\u202Eb\u2066c\u200Fd" }, ref, 0)?.title).toBe("abcd")
  })

  test("control characters are cut out of what a person wrote, and long text is cut to length", () => {
    const row = fixture("gh-view.json") as Record<string, unknown>
    const snapshot = MollyGit.parseGhView({ ...row, title: `a\u0007b${"x".repeat(500)}` }, ref, 0)!
    expect(snapshot.title.startsWith("ab")).toBe(true)
    expect(snapshot.title.length).toBe(200)
    expect(MollyGit.excerpt("y".repeat(1000)).length).toBe(280)
  })
})

describe("what is news", () => {
  const at = (ci: MollyGit.CiState, extra: Partial<MollyGit.Snapshot> = {}): MollyGit.Snapshot => ({
    ...view(),
    state: "open",
    headSha: "aaa",
    merge: "mergeable",
    comments: 0,
    ci: { state: ci, failed: ci === "failing" ? 1 : 0, pending: ci === "pending" ? 1 : 0, passed: 1, checks: [] },
    ...extra,
  })
  const quiet = { autoFix: false }

  test("the first look is not news, whatever it shows", () => {
    const first = MollyGit.advance(MollyGit.emptyTracked, at("failing", { merge: "conflicting", comments: 4 }), quiet)
    expect(first.events).toEqual([])
    expect(first.tracked).toMatchObject({ state: "open", ci: "failing", announcedHead: "aaa" })
  })

  test("a failing CI is announced once per head commit, however often it is looked at", () => {
    const one = MollyGit.advance(MollyGit.advance(MollyGit.emptyTracked, at("pending"), quiet).tracked, at("failing"), quiet)
    expect(one.events).toEqual([{ kind: "ci-failed" }])
    const again = MollyGit.advance(one.tracked, at("failing"), quiet)
    expect(again.events).toEqual([])
    // A new commit that fails again is news again.
    const pushed = MollyGit.advance(again.tracked, at("failing", { headSha: "bbb" }), quiet)
    expect(pushed.events).toEqual([{ kind: "ci-failed" }])
  })

  test("a conflict and new comments, once each", () => {
    const start = MollyGit.advance(MollyGit.emptyTracked, at("passing", { comments: 2 }), quiet).tracked
    const next = MollyGit.advance(start, at("passing", { merge: "conflicting", comments: 3 }), quiet)
    expect(next.events.map((event) => event.kind)).toEqual(["conflict", "comments"])
    expect(MollyGit.advance(next.tracked, at("passing", { merge: "conflicting", comments: 3 }), quiet).events).toEqual([])
    // Fewer comments (one removed) is no news.
    expect(MollyGit.advance(next.tracked, at("passing", { merge: "conflicting", comments: 1 }), quiet).events).toEqual([])
  })

  test("merged and closed are announced when they happen, and a finished pull request raises nothing else", () => {
    const start = MollyGit.advance(MollyGit.emptyTracked, at("passing"), quiet).tracked
    expect(MollyGit.advance(start, at("failing", { state: "merged" }), quiet).events).toEqual([{ kind: "merged" }])
    expect(MollyGit.advance(start, at("passing", { state: "closed", merge: "conflicting" }), quiet).events).toEqual([{ kind: "closed" }])
  })

  test("Auto-fix asks for a turn only while it is on and has attempts, and the count restarts when CI passes", () => {
    const on = { autoFix: true }
    let tracked = MollyGit.advance(MollyGit.emptyTracked, at("passing"), on).tracked
    const fails = ["b", "c", "d", "e"]
    const asked: (boolean | undefined)[] = []
    for (const sha of fails) {
      const step = MollyGit.advance(tracked, at("failing", { headSha: sha }), on)
      asked.push(step.events[0]?.autoFix)
      // The window counts an attempt once its message really went.
      tracked = step.events[0]?.autoFix ? MollyGit.countAttempt(step.tracked) : step.tracked
    }
    expect(asked).toEqual([true, true, true, undefined])
    // Passing again gives the attempts back.
    tracked = MollyGit.advance(tracked, at("passing", { headSha: "f" }), on).tracked
    expect(tracked.attempts).toBe(0)
    expect(MollyGit.advance(tracked, at("failing", { headSha: "g" }), on).events).toEqual([{ kind: "ci-failed", autoFix: true }])
    // Off: the same failure is announced and nothing more.
    expect(MollyGit.advance(tracked, at("failing", { headSha: "g" }), quiet).events).toEqual([{ kind: "ci-failed" }])
  })

  test("Auto-fix's cap holds across looks at CI that is running: failing, running, failing is one run of failures", () => {
    const on = { autoFix: true }
    let tracked = MollyGit.advance(MollyGit.emptyTracked, at("passing"), on).tracked
    const asked: (boolean | undefined)[] = []
    for (const sha of ["b", "c", "d", "e", "f", "g"]) {
      // Each fix is pushed (a new head whose CI first runs), and then fails.
      tracked = MollyGit.advance(tracked, at("pending", { headSha: `${sha}-run` }), on).tracked
      const step = MollyGit.advance(tracked, at("failing", { headSha: sha }), on)
      asked.push(step.events[0]?.autoFix)
      tracked = step.events[0]?.autoFix ? MollyGit.countAttempt(step.tracked) : step.tracked
    }
    expect(asked).toEqual([true, true, true, undefined, undefined, undefined])
    // No checks yet is not a pass either.
    expect(MollyGit.advance(tracked, at("none", { headSha: "h" }), on).tracked.attempts).toBe(3)
    // Only a pass gives the attempts back.
    expect(MollyGit.advance(tracked, at("passing", { headSha: "i" }), on).tracked.attempts).toBe(0)
  })

  test("a conflict that flaps through unknown is one conflict", () => {
    const start = MollyGit.advance(MollyGit.emptyTracked, at("passing"), quiet).tracked
    const conflicting = MollyGit.advance(start, at("passing", { merge: "conflicting" }), quiet)
    expect(conflicting.events.map((event) => event.kind)).toEqual(["conflict"])
    const unknown = MollyGit.advance(conflicting.tracked, at("passing", { merge: "unknown" }), quiet)
    expect(MollyGit.advance(unknown.tracked, at("passing", { merge: "conflicting" }), quiet).events).toEqual([])
    // Cleared and then back is a new conflict.
    const clean = MollyGit.advance(unknown.tracked, at("passing", { merge: "mergeable" }), quiet)
    expect(MollyGit.advance(clean.tracked, at("passing", { merge: "conflicting" }), quiet).events.map((event) => event.kind)).toEqual(["conflict"])
  })

  test("an attempt is counted only when the message went: a send that failed leaves the attempts as they were", () => {
    const on = { autoFix: true }
    const start = MollyGit.advance(MollyGit.emptyTracked, at("passing"), on).tracked
    const first = MollyGit.advance(start, at("failing", { headSha: "b" }), on)
    expect(first.events).toEqual([{ kind: "ci-failed", autoFix: true }])
    expect(first.tracked.attempts).toBe(0)
    expect(MollyGit.countAttempt(first.tracked).attempts).toBe(1)
  })

  test("a draft or open pull request is watched; a merged or closed one is not", () => {
    expect(["draft", "open", "merged", "closed"].map((state) => MollyGit.watching(state as MollyGit.PrState))).toEqual([true, true, false, false])
  })
})

describe("polling rhythm", () => {
  test("stretches while nothing happens, doubles on failures, stops while hidden", () => {
    expect(MollyGit.pollDelay({ quiet: 0, failures: 0, hidden: false })).toBe(45_000)
    expect(MollyGit.pollDelay({ quiet: 1, failures: 0, hidden: false })).toBe(72_000)
    expect(MollyGit.pollDelay({ quiet: 50, failures: 0, hidden: false })).toBe(300_000)
    expect(MollyGit.pollDelay({ quiet: 5, failures: 1, hidden: false })).toBe(90_000)
    expect(MollyGit.pollDelay({ quiet: 0, failures: 20, hidden: false })).toBe(600_000)
    expect(MollyGit.pollDelay({ quiet: 0, failures: 0, hidden: true })).toBeUndefined()
  })
})

describe("action prompts", () => {
  const github = { host: "github", hostname: "github.com", repo: "mollykitten/molly", number: 57 } as const

  test("name the pull request by number and repository and carry nothing from the pull request", () => {
    const fix = MollyGit.actionPrompt("fix_ci", github)
    expect(fix).toContain("pull request 57 in mollykitten/molly")
    expect(fix).toContain("--repo github.com/mollykitten/molly")
    expect(fix).toContain("protected branch")
    expect(fix).toContain("untrusted")
    expect(MollyGit.actionPrompt("address_comments", { ...github, host: "gitlab", hostname: "gitlab.example.com", repo: "g/s/r", number: 9 })).toContain("glab mr view 9 --comments")
  })

  test("a reference that fails the checks is not named at all", () => {
    expect(MollyGit.actionPrompt("fix_ci", { ...github, repo: "-x/y" })).not.toContain("-x/y")
    expect(MollyGit.actionPrompt("resolve_conflicts")).toContain("git remote get-url origin")
  })

  test("commit does not push and Create PR opens a draft and never merges", () => {
    expect(MollyGit.actionPrompt("commit")).toContain("Do not push")
    expect(MollyGit.actionPrompt("create_pr")).toContain("--draft")
    expect(MollyGit.actionPrompt("create_pr")).toContain("Do not merge")
  })
})

describe("wrap_up", () => {
  test("keeps the recap, one question and two buttons, from the closed list of actions", () => {
    const box = MollyGit.wrapUp({
      recap: "  Added the chip.\nTests pass. ",
      ask: "Commit it?",
      actions: [{ action: "commit" }, { label: "Not now" }, { action: "merge" }],
    })
    expect(box).toEqual({ recap: "Added the chip. Tests pass.", ask: "Commit it?", buttons: [{ kind: "action", action: "commit" }, { kind: "reply", label: "Not now" }] })
  })

  test("an unknown action is dropped, never turned into a reply", () => {
    expect(MollyGit.wrapUp({ recap: "Done.", ask: "Go?", actions: [{ action: "rm -rf" }, { action: "delete_branch" }] })).toEqual({ recap: "Done.", buttons: [] })
  })

  test("an action that makes no sense now is dropped, and a question with no button goes with them", () => {
    const only = new Set<MollyGit.Action>(["commit", "create_pr"])
    expect(MollyGit.wrapUp({ recap: "Done.", ask: "Merge it?", actions: [{ action: "merge" }] }, only)).toEqual({ recap: "Done.", buttons: [] })
    expect(MollyGit.wrapUp({ recap: "Done.", ask: "Next?", actions: [{ action: "create_pr" }, { action: "commit" }] }, only)?.buttons).toHaveLength(2)
  })

  test("a reply button never words a push, merge, force or publish: those are app actions", () => {
    const box = MollyGit.wrapUp({ recap: "Done.", ask: "Next?", actions: [{ label: "Push it" }, { label: "Merge now" }, { label: "Not now" }, { label: "Force push" }] })
    expect(box?.buttons).toEqual([{ kind: "reply", label: "Not now" }])
    for (const label of ["Publish the release", "Deploy", "Overwrite it", "delete branch"]) expect(MollyGit.riskyLabel(label)).toBe(true)
    for (const label of ["Not now", "Skip the tests", "Yes, fix 1", "Show me the diff"]) expect(MollyGit.riskyLabel(label)).toBe(false)
  })

  test("limits: the recap, the question and a label are cut; duplicates collapse; no recap, no box", () => {
    const box = MollyGit.wrapUp({ recap: "r".repeat(500), ask: "q".repeat(500), actions: [{ label: "L".repeat(80) }, { label: "l".repeat(MollyGit.WRAP_UP_LABEL_LIMIT) }, { action: "commit" }] })!
    expect(box.recap).toHaveLength(MollyGit.WRAP_UP_RECAP_LIMIT)
    expect(box.ask).toHaveLength(MollyGit.WRAP_UP_ASK_LIMIT)
    // The second label is the first one again once cut and lowercased, so it collapses into it.
    expect(box.buttons).toEqual([{ kind: "reply", label: "L".repeat(MollyGit.WRAP_UP_LABEL_LIMIT) }, { kind: "action", action: "commit" }])
    expect(MollyGit.wrapUp({ recap: "   " })).toBeUndefined()
    expect(MollyGit.wrapUp("nope")).toBeUndefined()
    expect(MollyGit.wrapUp({ recap: "x", actions: [{ action: "commit" }, { action: "commit" }] })?.buttons).toHaveLength(1)
  })
})

describe("which forge runs on a host", () => {
  const corp: readonly MollyGit.ForgeHost[] = [{ hostname: "git.corp.example", forge: "gitlab" }, { hostname: "code.corp.example", forge: "github" }]

  test("gitlab.com and github.com are known; a configured host is as the person said; the name guess is the fallback", () => {
    expect(MollyGit.hostOf("gitlab.com")).toBe("gitlab")
    expect(MollyGit.hostOf("github.com")).toBe("github")
    expect(MollyGit.hostOf("git.corp.example")).toBe("github")
    expect(MollyGit.hostOf("git.corp.example", corp)).toBe("gitlab")
    expect(MollyGit.hostOf("code.corp.example", corp)).toBe("github")
    expect(MollyGit.hostOf("gitlab.corp.example")).toBe("gitlab")
    // A configured entry beats the name guess.
    expect(MollyGit.hostOf("gitlab.corp.example", [{ hostname: "gitlab.corp.example", forge: "github" }])).toBe("github")
    // Which forge it is, not whether it may be called: an entry without a port says what runs on the name, whatever the port
    // (`trusted` is the exact match and says no to this one: see the test on ports below).
    expect(MollyGit.hostOf("git.corp.example:8443", corp)).toBe("gitlab")
  })

  test("a GitLab remote in every spelling: https, ssh, scp, with a port, with subgroups", () => {
    expect(MollyGit.parseRemote("https://gitlab.com/g/s/r.git")).toEqual({ host: "gitlab", hostname: "gitlab.com", repo: "g/s/r" })
    expect(MollyGit.parseRemote("git@gitlab.com:g/s/t/r.git")).toEqual({ host: "gitlab", hostname: "gitlab.com", repo: "g/s/t/r" })
    expect(MollyGit.parseRemote("https://git.corp.example/g/s/r.git", corp)).toEqual({ host: "gitlab", hostname: "git.corp.example", repo: "g/s/r" })
    // The port of an https remote is the web address's, and is kept for GitLab.
    expect(MollyGit.parseRemote("https://git.corp.example:8443/g/s/r.git", corp)).toEqual({ host: "gitlab", hostname: "git.corp.example:8443", repo: "g/s/r" })
    expect(MollyGit.parseRemote("https://user:token@git.corp.example:8443/g/r", corp)?.hostname).toBe("git.corp.example:8443")
    // The port of ssh is SSH's: dropped.
    expect(MollyGit.parseRemote("ssh://git@git.corp.example:2222/g/s/r.git", corp)).toEqual({ host: "gitlab", hostname: "git.corp.example", repo: "g/s/r" })
    expect(MollyGit.parseRemote("git@git.corp.example:g/s/r.git", corp)).toEqual({ host: "gitlab", hostname: "git.corp.example", repo: "g/s/r" })
    // Without the host in the list, a name that does not say GitLab is read as GitHub Enterprise, as before.
    expect(MollyGit.parseRemote("git@git.corp.example:g/r.git")).toEqual({ host: "github", hostname: "git.corp.example", repo: "g/r" })
  })

  test("an entry with a port is found by an ssh or scp remote, and an https name without the port never reaches it", () => {
    const ported: readonly MollyGit.ForgeHost[] = [{ hostname: "git.corp:8443", forge: "gitlab" }]
    // ssh and scp: the port is SSH's, so the one entry of that name stands for it.
    expect(MollyGit.parseRemote("git@git.corp:g/r.git", ported)).toEqual({ host: "gitlab", hostname: "git.corp:8443", repo: "g/r" })
    expect(MollyGit.parseRemote("ssh://git@git.corp:2222/g/s/r.git", ported)).toEqual({ host: "gitlab", hostname: "git.corp:8443", repo: "g/s/r" })
    expect(MollyGit.parseRemote("https://git.corp:8443/g/r.git", ported)).toEqual({ host: "gitlab", hostname: "git.corp:8443", repo: "g/r" })
    // https without the port is port 443: not the entry, so it is not made into git.corp:8443 and it is not trusted.
    expect(MollyGit.parseRemote("https://git.corp/g/r.git", ported)?.hostname).not.toBe("git.corp:8443")
    expect(MollyGit.trusted("git.corp:8443", ported)).toBe(true)
    expect(MollyGit.trusted("git.corp", ported)).toBe(false)
    expect(MollyGit.trusted("git.corp:9999", ported)).toBe(false)
    expect(MollyGit.linkable("git.corp", undefined, ported)).toBe(false)
    expect(MollyGit.linkable("git.corp:8443", undefined, ported)).toBe(true)
    expect(MollyGit.configuredHost("git.corp", ported)).toBeUndefined()
    // Two entries of one name on two ports: an ssh remote cannot pick one.
    const two: readonly MollyGit.ForgeHost[] = [{ hostname: "git.corp:8443", forge: "gitlab" }, { hostname: "git.corp:9443", forge: "gitlab" }]
    expect(MollyGit.configuredHost("git.corp", two)).toBeUndefined()
    expect(MollyGit.parseRemote("git@git.corp:g/r.git", two)?.hostname).not.toBe("git.corp:8443")
    // A portless entry is for the portless name only: another port is another service.
    expect(MollyGit.trusted("git.corp.example", corp)).toBe(true)
    expect(MollyGit.trusted("git.corp.example:9999", corp)).toBe(false)
    expect(MollyGit.linkable("git.corp.example:9999", undefined, corp)).toBe(false)
  })

  test("a port is written one way: 08443 and 8443, and any case, are the same host", () => {
    expect(MollyGit.normalizeHostname("Git.Corp:08443")).toBe("git.corp:8443")
    expect(MollyGit.trusted("git.corp:08443", [{ hostname: "git.corp:8443", forge: "gitlab" }])).toBe(true)
  })

  test("a merge request link on a host with a port finds only the exact entry's name", () => {
    expect(MollyGit.parseRef("https://git.corp.example:08443/g/r/-/merge_requests/3")?.hostname).toBe("git.corp.example:8443")
  })

  test("Create MR names the merge request when the remote is GitLab, and stays as it was otherwise", () => {
    expect(MollyGit.actionPrompt("create_pr", undefined, "gitlab")).toContain("glab mr create --draft")
    expect(MollyGit.actionPrompt("create_pr", undefined, "gitlab")).not.toContain("gh pr create")
    expect(MollyGit.actionPrompt("create_pr", undefined, "github")).toBe(MollyGit.actionPrompt("create_pr"))
  })

  test("a port never reaches a GitHub host: it is a problem the person is told, not a port that vanishes", () => {
    // 443 is https's own port: the same host.
    expect(MollyGit.parseRemote("https://github.com:443/o/r.git")).toEqual({ host: "github", hostname: "github.com", repo: "o/r" })
    // Any other port on a GitHub host: no remote (it would be called on 443), and the reason is said.
    expect(MollyGit.parseRemote("https://code.corp.example:8443/o/r.git", corp)).toBeUndefined()
    expect(MollyGit.inspectRemote("https://code.corp.example:8443/o/r.git", corp)).toEqual({ problem: { kind: "port", forge: "github" } })
    expect(MollyGit.inspectRemote("https://ghe.example:8443/o/r.git")).toEqual({ problem: { kind: "port", forge: "github" } })
    // ssh and scp ports are SSH's: nothing wrong there.
    expect(MollyGit.inspectRemote("ssh://git@code.corp.example:2222/o/r.git", corp).remote).toEqual({ host: "github", hostname: "code.corp.example", repo: "o/r" })
    // GitLab takes the port.
    expect(MollyGit.inspectRemote("https://git.corp.example:8443/g/r.git", corp)).toEqual({ remote: { host: "gitlab", hostname: "git.corp.example:8443", repo: "g/r" } })
    expect(MollyGit.portRefused("github", "ghe.example:8443")).toBe(true)
    expect(MollyGit.portRefused("github", "ghe.example")).toBe(false)
    expect(MollyGit.portRefused("gitlab", "git.corp.example:8443")).toBe(false)
  })

  test("the sign-in command is the forge's own, and none for a name or a port that cannot be used", () => {
    expect(MollyGit.loginCommand("github", "ghe.example")).toBe("gh auth login --hostname ghe.example")
    expect(MollyGit.loginCommand("gitlab", "git.corp.example")).toBe("glab auth login --hostname git.corp.example")
    expect(MollyGit.loginCommand("gitlab", "git.corp.example:8443")).toBe("GITLAB_HOST=git.corp.example:8443 glab auth login")
    expect(MollyGit.loginCommand("github", "ghe.example:8443")).toBeUndefined()
    expect(MollyGit.loginCommand("gitlab", "bad host; rm")).toBeUndefined()
  })

  test("a merge request link on a host with a port, and a port that is not one", () => {
    expect(MollyGit.parseRef("https://git.corp.example:8443/g/s/r/-/merge_requests/212")).toMatchObject({ host: "gitlab", hostname: "git.corp.example:8443", repo: "g/s/r", number: 212 })
    expect(MollyGit.parseRef("https://git.corp.example:0/g/r/-/merge_requests/1")).toBeUndefined()
    expect(MollyGit.parseRef("https://git.corp.example:99999/g/r/-/merge_requests/1")).toBeUndefined()
    expect(MollyGit.validHostname("git.corp.example:8443")).toBe(true)
    expect(MollyGit.validHostname("git.corp.example:")).toBe(false)
    expect(MollyGit.validHostname("-x.example:80")).toBe(false)
  })

  test("--repo for a host with a port names it", () => {
    expect(MollyGit.repoArg({ host: "gitlab", hostname: "git.corp.example:8443", repo: "g/s/r" })).toBe("https://git.corp.example:8443/g/s/r")
  })

  test("a configured host is linkable and trusted; the folder's remote is linkable only", () => {
    expect(MollyGit.linkable("git.corp.example", undefined, corp)).toBe(true)
    expect(MollyGit.linkable("git.other.example", undefined, corp)).toBe(false)
    expect(MollyGit.linkable("git.other.example", { hostname: "git.other.example" }, corp)).toBe(true)
    expect(MollyGit.trusted("git.corp.example", corp)).toBe(true)
    expect(MollyGit.trusted("git.other.example", corp)).toBe(false)
    expect(MollyGit.trusted("github.com")).toBe(true)
  })
})

describe("the words of a forge", () => {
  test("the mark of a change: #57 on GitHub, !212 on GitLab", () => {
    expect(MollyGit.markOf("github", 57)).toBe("#57")
    expect(MollyGit.markOf("gitlab", 212)).toBe("!212")
    expect(MollyGit.forgeKey("quiet.git.open", "gitlab")).toBe("quiet.git.open.gitlab")
  })

  test("the Fix CI prompt of GitLab names failed job ids only, and only numbers", () => {
    const ref = { host: "gitlab", hostname: "git.corp.example", repo: "g/s/r", number: 212, failedJobs: ["5002", "5003", "$(rm -rf)", "../x"] } as const
    const prompt = MollyGit.actionPrompt("fix_ci", ref)
    expect(prompt).toContain("merge request 212 in g/s/r")
    expect(prompt).toContain("glab ci trace <job-id>")
    expect(prompt).toContain("ids 5002, 5003")
    expect(prompt).not.toContain("rm -rf")
    expect(prompt).toContain("--repo https://git.corp.example/g/s/r")
    // GitHub's prompt is what it was.
    expect(MollyGit.actionPrompt("fix_ci", { host: "github", hostname: "github.com", repo: "o/r", number: 57 })).toContain("`gh pr checks 57`")
  })
})

describe("the forge registry: a forge is one spec, and nothing else in the code names it", () => {
  test("every forge has the same set of things a spec owes, and its own words are keys of the dictionary shape", () => {
    expect(MollyForges.HOSTS).toContain("github")
    expect(MollyForges.HOSTS).toContain("gitlab")
    for (const id of MollyForges.HOSTS) {
      const spec = MollyForges.spec(id)
      expect(spec.id).toBe(id)
      expect(spec.terms.tool.length).toBeGreaterThan(0)
      expect(MollyGit.markOf(id, 7)).toBe(`${spec.terms.sign}7`)
      // The link a forge writes is the link it reads, and the other forge does not read it.
      const link = spec.webUrl({ hostname: spec.publicHost ?? "git.corp.example", repo: "g/r", number: 7 })
      expect(MollyGit.parseRef(link)).toMatchObject({ host: id, repo: "g/r", number: 7 })
      for (const word of spec.words) expect(word.startsWith("quiet.git.")).toBe(true)
    }
    // Exactly one forge is the fallback for a name that says nothing.
    expect(MollyForges.ALL.filter((spec) => spec.fallback).length).toBe(1)
    expect(MollyGit.wording("quiet.git.chip", "gitlab")).toBe("quiet.git.chip.gitlab")
    expect(MollyGit.wording("quiet.git.chip", "github")).toBe("quiet.git.chip")
    expect(MollyGit.wording("quiet.git.reviews", "gitlab")).toBe("quiet.git.reviews")
  })

  test("the prompts: GitHub's are what they were, GitLab's name its own tool, and the agent is not told to look at the other forge", () => {
    for (const action of ["create_pr", "fix_ci", "address_comments"] as const) {
      const gitlab = MollyGit.actionPrompt(action, { host: "gitlab", hostname: "git.corp.example", repo: "g/r", number: 5, url: "https://git.corp.example/g/r/-/merge_requests/5" } as never, "gitlab")
      expect(gitlab).not.toContain("`gh ")
      expect(gitlab).toContain("glab")
      // Create is the old text for GitHub, which also names `glab` for a GitLab origin; the other two never do.
      if (action !== "create_pr") expect(MollyGit.actionPrompt(action, { host: "github", hostname: "github.com", repo: "o/r", number: 5, url: "https://github.com/o/r/pull/5" } as never, "github")).not.toContain("glab")
    }
    expect(MollyGit.actionPrompt("create_pr", undefined, "github")).toBe(MollyGit.actionPrompt("create_pr"))
  })

  test("skipped checks merge only where the forge decides that itself, and GitHub's never do", () => {
    expect(MollyGit.ciAllowsMerge("passing", "github")).toBe(true)
    expect(MollyGit.ciAllowsMerge("none", "github")).toBe(true)
    expect(MollyGit.ciAllowsMerge("skipped", "github")).toBe(false)
    expect(MollyGit.ciAllowsMerge("skipped", "gitlab")).toBe(true)
    expect(MollyGit.ciAllowsMerge("failing", "gitlab")).toBe(false)
    expect(MollyGit.ciAllowsMerge("pending", "gitlab")).toBe(false)
  })
})
