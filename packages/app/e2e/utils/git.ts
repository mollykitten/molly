import { spawnSync } from "node:child_process"
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Option, Schema } from "effect"
import { MollyGit } from "@opencode/schema/molly-git"
import type { MollyReview } from "@opencode/schema/molly-review"

// A fake `gh` for the Quiet git specs: nothing here reaches GitHub. The binary and its fixtures are the ones the core tests
// use (`packages/schema/test/fixtures/git`), put first on a PATH of the test's own. The app's e2e harness answers the API with
// mocks, so this plays the server's `molly.git` RPC: it runs the fake `gh` with an argument list, reads what it prints through
// the same parsers as the server (`MollyGit`), and decides what is news with the same state machine. The real runner and the
// real plugin are covered by `packages/core/test/plugin/molly/git-cli.test.ts` and `git-rpc.test.ts`.

const here = path.dirname(fileURLToPath(import.meta.url))

const fixtures = path.resolve(here, "../../../schema/test/fixtures/git")

const fixture = (name: string): string => readFileSync(path.join(fixtures, name), "utf8")

type Entry = { ref: MollyGit.Ref; autoFix: boolean; snapshot: MollyGit.Snapshot | undefined; tracked: MollyGit.Tracked }

/** What the window asks of the RPC; any other field of the call is not read. */
const Call = Schema.Struct({
  sessionID: Schema.optionalKey(Schema.String),
  target: Schema.optionalKey(Schema.String),
  enabled: Schema.optionalKey(Schema.Boolean),
  method: Schema.optionalKey(Schema.String),
  branch: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  headSha: Schema.optionalKey(Schema.String),
  ids: Schema.optionalKey(Schema.Array(Schema.String)),
})

const decodeCall = Schema.decodeUnknownOption(Call)

/** What the fake answers: the shapes of `MollyGit.Definition`'s outputs. */
type Answer =
  | { readonly bindings: readonly MollyGit.Binding[] }
  | { readonly remote: MollyGit.Remote }
  | MollyGit.Binding
  | { readonly reviews: readonly MollyReview.Entry[] }
  | { readonly binding: MollyGit.Binding; readonly events: readonly MollyGit.Event[] }
  | Record<string, never>
  | undefined

const CI_EXIT: Record<CiScenario, string> = { pending: "8", failing: "1", passing: "0" }

export type CiScenario = "pending" | "failing" | "passing"

export function fakeGit() {
  const root = mkdtempSync(path.join(os.tmpdir(), "molly-e2e-gh-"))
  const bin = path.join(root, "bin")
  const state = path.join(root, "state")
  mkdirSync(bin, { recursive: true })
  mkdirSync(state, { recursive: true })

  for (const name of ["gh", "glab"]) {
    copyFileSync(path.join(fixtures, "bin", name), path.join(bin, name))
    chmodSync(path.join(bin, name), 0o755)
  }

  const put = (name: string, text: string) => writeFileSync(path.join(state, name), text)
  put("view.json", fixture("gh-view.json"))
  put("checks.json", fixture("gh-checks.pending.json"))
  writeFileSync(path.join(state, "calls.log"), "")

  const env = { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`, FAKE_GH_DIR: state }
  const entries = new Map<string, Entry>()
  // The pull requests a session was untied from: the agent's own command does not tie them again.
  const dismissed = new Map<string, Set<string>>()
  // The background review of each session's pull request: what the spec puts there with `review()`, and what the person does to it.
  const reviews = new Map<string, MollyReview.Entry>()
  const reviewed: { method: string; ids: readonly string[] }[] = []
  const remote: MollyGit.Remote = { host: "github", hostname: "github.com", repo: "mollykitten/molly" }

  const gh = (args: readonly string[]) => spawnSync("gh", [...args], { env, encoding: "utf8" })

  const fetch = (ref: MollyGit.Ref) => {
    const repo = MollyGit.repoArg(ref)
    const view = gh(["pr", "view", String(ref.number), "--repo", repo, "--json", MollyGit.GH_VIEW_FIELDS.join(",")])
    const checks = gh(["pr", "checks", String(ref.number), "--repo", repo, "--json", MollyGit.GH_CHECK_FIELDS.join(",")])

    if (view.status !== 0) throw new Error("gh could not read the pull request")

    const parsedChecks = (() => {
      try {
        const value: unknown = JSON.parse(checks.stdout)

        return Array.isArray(value) ? MollyGit.parseGhChecks(value) : undefined
      } catch {
        return undefined
      }
    })()

    const snapshot = MollyGit.parseGhView(JSON.parse(view.stdout), ref, Date.now(), parsedChecks)

    if (!snapshot) throw new Error("not a pull request")

    return snapshot
  }

  const binding = (sessionID: string, entry: Entry): MollyGit.Binding => {
    const base = { sessionID, ref: entry.ref, autoFix: entry.autoFix }

    return entry.snapshot ? { ...base, snapshot: entry.snapshot } : base
  }

  // The mock answers an RPC with a value and has no way to refuse it as `invalid`: the refusals are the core test's.
  const refuse = (message: string): never => {
    throw new Error(message)
  }

  const rpc = ({ rpcID, method, input }: { rpcID: string; method: string; input: unknown }): Answer => {
    if (rpcID !== "molly.git") return undefined
    const none: typeof Call.Type = {}
    const body = Option.getOrElse(decodeCall(input ?? {}), () => none)
    const id = body.sessionID ?? ""

    if (method === "list") return { bindings: [...entries].map(([sessionID, entry]) => binding(sessionID, entry)) }

    if (method === "detect") return { remote }

    if (method === "reviews") return { reviews: [...reviews.values()] }

    if (method === "reviewNow") {
      reviewed.push({ method, ids: [] })

      return {}
    }

    if (method === "reviewDismiss") {
      const found = reviews.get(id)
      const ids = body.ids ?? []
      reviewed.push({ method, ids })

      if (found) reviews.set(id, { ...found, dismissed: [...new Set([...found.dismissed, ...ids])] })

      return {}
    }

    if (method === "reviewPost") {
      const found = reviews.get(id)
      const ids = body.ids ?? []
      reviewed.push({ method, ids })

      // Like the server: only what the person saw (this pull request, this commit) is written.
      if (!found || found.review.url !== body.url || found.review.headSha !== body.headSha) return refuse("not what you confirmed")
      reviews.set(id, { ...found, posted: [...new Set([...found.posted, ...ids])] })

      return {}
    }

    if (method === "bind") {
      const resolved = MollyGit.resolveTarget(body.target ?? "", remote)

      if (!resolved.ok) return refuse(resolved.message)
      const ref: MollyGit.Ref = { ...resolved.ref, url: resolved.ref.url ?? `https://${resolved.ref.hostname}/${resolved.ref.repo}/pull/${resolved.ref.number}` }
      const snapshot = fetch(ref)

      // The window's own tie (the agent opened the pull request) needs the session's branch and never replaces a tie.
      if (body.branch !== undefined && (entries.has(id) || snapshot.headBranch !== body.branch || dismissed.get(id)?.has(snapshot.ref.url))) return refuse("not tied")

      if (body.branch === undefined) dismissed.get(id)?.delete(snapshot.ref.url)
      const entry: Entry = { ref: snapshot.ref, autoFix: false, snapshot, tracked: MollyGit.advance(MollyGit.emptyTracked, snapshot, { autoFix: false }).tracked }
      entries.set(id, entry)

      return binding(id, entry)
    }

    const entry = entries.get(id)

    if (!entry) return refuse("This session has no pull request. Bind one first.")

    if (method === "unbind") {
      dismissed.set(id, new Set([...(dismissed.get(id) ?? []), entry.ref.url]))
      entries.delete(id)

      return {}
    }

    if (method === "refresh") {
      const snapshot = fetch(entry.ref)
      const { tracked, events } = MollyGit.advance(entry.tracked, snapshot, { autoFix: entry.autoFix })
      entry.snapshot = snapshot
      entry.tracked = tracked

      return { binding: binding(id, entry), events }
    }

    if (method === "autoFixStarted") {
      if (entry.autoFix) entry.tracked = MollyGit.countAttempt(entry.tracked)

      return {}
    }

    if (method === "setAutoFix") {
      entry.autoFix = body.enabled === true
      entry.tracked = { ...entry.tracked, attempts: 0 }

      return binding(id, entry)
    }

    if (method === "merge") {
      const snapshot = fetch(entry.ref)

      if (entry.ref.url !== body.url || snapshot.headSha !== body.headSha) return refuse("not what you confirmed")

      if (snapshot.state !== "open" || snapshot.merge !== "mergeable" || snapshot.ci.state === "failing" || snapshot.ci.state === "pending")
        return refuse("It is not ready to merge.")
      gh(["pr", "merge", String(entry.ref.number), "--repo", MollyGit.repoArg(entry.ref), `--${body.method ?? "squash"}`, "--match-head-commit", snapshot.headSha])
      put("view.json", JSON.stringify({ ...JSON.parse(readFileSync(path.join(state, "view.json"), "utf8")), state: "MERGED", isDraft: false }))
      entry.snapshot = fetch(entry.ref)

      return binding(id, entry)
    }

    return undefined
  }

  /** What `gh pr view` prints next: a patch over the fixture's pull request. */
  const view = (patch: Record<string, string | boolean>) =>
    put("view.json", JSON.stringify({ ...JSON.parse(readFileSync(path.join(state, "view.json"), "utf8")), ...patch }))

  return {
    rpc,
    /** The session's pull request has this review: the notes of the commit it read (the fixture's head by default). */
    review(input: { sessionID: string; findings?: readonly MollyReview.Finding[]; status?: MollyReview.Status; reason?: MollyReview.Reason; headSha?: string; model?: string }) {
      reviews.set(input.sessionID, {
        sessionID: input.sessionID,
        review: {
          url: entries.get(input.sessionID)?.ref.url ?? "",
          headSha: input.headSha ?? entries.get(input.sessionID)?.snapshot?.headSha ?? "",
          status: input.status ?? "done",
          reason: input.reason,
          model: input.model ?? "openai/gpt-quiet",
          startedAt: 1,
          finishedAt: 2,
          findings: input.findings ?? [],
        },
        dismissed: [],
        posted: [],
      })
    },
    /** What the person did to the review, in order: `reviewNow`, `reviewDismiss` and `reviewPost` with the ids. */
    reviewed: () => [...reviewed],
    /** What the server holds of the session's review now. */
    reviewEntry: (sessionID: string) => reviews.get(sessionID),
    /** The next look finds the checks in this state (a new head commit makes a failure news again). */
    ci(scenario: CiScenario, head?: string) {
      put("checks.json", fixture(`gh-checks.${scenario}.json`))
      put("checks.exit", CI_EXIT[scenario])

      if (head) view({ headRefOid: head })
    },
    /** The pull request leaves draft and merges cleanly. */
    ready() {
      view({ isDraft: false, mergeable: "MERGEABLE", mergeStateStatus: "CLEAN" })
    },
    conflicts() {
      view({ mergeable: "CONFLICTING", mergeStateStatus: "DIRTY" })
    },
    /** Every call the fake `gh` got, one list of arguments each. */
    calls: () =>
      readFileSync(path.join(state, "calls.log"), "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => line.split("\t").filter(Boolean)),
    dispose: () => rmSync(root, { recursive: true, force: true }),
  }
}
