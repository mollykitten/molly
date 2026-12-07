import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { Option, Schema } from "effect"
import { MollyGit } from "@opencode/schema/molly-git"
import { MollyGitlab } from "@opencode/schema/molly-gitlab"

// A fake GitLab for the Quiet git specs, in the spirit of `fakeGit` (gh): nothing here reaches a network and no `glab` runs.
// It plays the server's `molly.git` RPC and reads the merge request from the same fixtures the schema tests use
// (`packages/schema/test/fixtures/git/gitlab`, shaped after GitLab's own API documentation) through the same parsers
// (`MollyGitlab`) the server's GitLab adapter uses. The adapter itself, with a fake `glab`, is covered by
// `packages/core/test/plugin/molly/git-cli.test.ts` and `git-rpc.test.ts`.

const here = path.dirname(fileURLToPath(import.meta.url))

const fixtures = path.resolve(here, "../../../schema/test/fixtures/git/gitlab")

type Json = string | number | boolean | null | readonly Json[] | { readonly [key: string]: Json }

type Obj = { readonly [key: string]: Json }

const fixture = (name: string): Json => JSON.parse(readFileSync(path.join(fixtures, name), "utf8"))

// oxlint-disable-next-line anti-slop/no-runtime-typeof -- a fixture of this repository, read once: a guard between JSON.parse and the fake
const isObj = (json: Json | undefined): json is Obj => typeof json === "object" && json !== null && !Array.isArray(json)

const object = (json: Json | undefined): Obj => {
  if (!isObj(json)) throw new Error("the fixture is not an object")

  return json
}

const items = (json: Json | undefined): readonly Json[] => {
  if (!Array.isArray(json)) throw new Error("the fixture is not a list")

  return json
}

const Call = Schema.Struct({
  sessionID: Schema.optionalKey(Schema.String),
  target: Schema.optionalKey(Schema.String),
  enabled: Schema.optionalKey(Schema.Boolean),
  branch: Schema.optionalKey(Schema.String),
  url: Schema.optionalKey(Schema.String),
  headSha: Schema.optionalKey(Schema.String),
})

const decodeCall = Schema.decodeUnknownOption(Call)

type Entry = { ref: MollyGit.Ref; autoFix: boolean; snapshot: MollyGit.Snapshot; tracked: MollyGit.Tracked }

export type Pipeline = "failing" | "passing"

export function fakeGitlab() {
  const remote: MollyGit.Remote = { host: "gitlab", hostname: "git.corp.example", repo: "group/sub/repo" }
  const entries = new Map<string, Entry>()
  let pipeline: Pipeline = "failing"
  let ready = false
  let merged = false

  const mr = () => {
    const base = object(fixture("mr.json"))
    const head = { ...object(base.head_pipeline), status: pipeline === "failing" ? "failed" : "success" }

    return {
      ...base,
      head_pipeline: head,
      state: merged ? "merged" : "opened",
      detailed_merge_status: ready ? "mergeable" : pipeline === "failing" ? "ci_must_pass" : "not_approved",
    }
  }

  const jobs = (): Json => {
    const all = items(fixture("jobs.json"))

    return pipeline === "failing" ? all : all.map((job) => ({ ...object(job), status: "success", allow_failure: false }))
  }

  // Once it is ready the reviewers have resolved their threads.
  const discussions = (): Json => {
    const all = items(fixture("discussions.json"))

    if (!ready) return all

    return all.map((item) => ({
      ...object(item),
      notes: items(object(item).notes).map((note) => (object(note).resolvable ? { ...object(note), resolved: true } : note)),
    }))
  }

  const approvals = (): Json =>
    ready ? { iid: 212, approved: true, approvals_required: 1, approvals_left: 0, approved_by: [{ user: { username: "maks" } }] } : fixture("approvals.json")

  const snapshot = (ref: MollyGit.Ref): MollyGit.Snapshot => {
    const parsed = MollyGitlab.parseMr(mr())

    if (!parsed) throw new Error("not a merge request")

    return MollyGitlab.snapshot(ref, Date.now(), {
      mr: parsed,
      jobs: MollyGitlab.parseJobs(jobs()),
      discussions: MollyGitlab.parseDiscussions(discussions(), "alina"),
      approvals: MollyGitlab.parseApprovals(approvals()),
      project: MollyGitlab.parseProject(fixture("project.json")),
    })
  }

  const binding = (sessionID: string, entry: Entry): MollyGit.Binding => ({ sessionID, ref: entry.ref, autoFix: entry.autoFix, snapshot: entry.snapshot })

  const refuse = (message: string): never => {
    throw new Error(message)
  }

  const rpc = ({ rpcID, method, input }: { rpcID: string; method: string; input: unknown }) => {
    if (rpcID !== "molly.git") return undefined
    const none: typeof Call.Type = {}
    const body = Option.getOrElse(decodeCall(input ?? {}), () => none)
    const id = body.sessionID ?? ""

    if (method === "list") return { bindings: [...entries].map(([sessionID, entry]) => binding(sessionID, entry)) }

    if (method === "detect") return { remote }

    if (method === "hosts") return { hosts: [{ hostname: "git.corp.example", forge: "gitlab" }] }

    if (method === "find") return { ref: undefined }

    if (method === "bind") {
      const resolved = MollyGit.resolveTarget(body.target ?? "", remote)

      if (!resolved.ok) return refuse(resolved.message)
      const ref: MollyGit.Ref = { ...resolved.ref, url: resolved.ref.url ?? MollyGit.webUrl(resolved.ref) }
      const first = snapshot(ref)
      const entry: Entry = { ref: first.ref, autoFix: false, snapshot: first, tracked: MollyGit.advance(MollyGit.emptyTracked, first, { autoFix: false }).tracked }
      entries.set(id, entry)

      return binding(id, entry)
    }

    const entry = entries.get(id)

    if (!entry) return refuse("This session has no merge request. Bind one first.")

    if (method === "unbind") {
      entries.delete(id)

      return {}
    }

    if (method === "refresh") {
      const next = snapshot(entry.ref)
      const { tracked, events } = MollyGit.advance(entry.tracked, next, { autoFix: entry.autoFix })
      entry.snapshot = next
      entry.tracked = tracked

      return { binding: binding(id, entry), events }
    }

    if (method === "setAutoFix") {
      entry.autoFix = body.enabled === true

      return binding(id, entry)
    }

    if (method === "autoFixStarted") return {}

    if (method === "merge") {
      if (entry.ref.url !== body.url || entry.snapshot.headSha !== body.headSha) return refuse("not what you confirmed")
      merged = true
      entry.snapshot = snapshot(entry.ref)

      return binding(id, entry)
    }

    return undefined
  }

  return {
    rpc,
    /** The next look finds the pipeline in this state. */
    pipeline(next: Pipeline) {
      pipeline = next
    },
    /** The pipeline passed, the approvals are in and the project's rules let it merge. */
    ready() {
      pipeline = "passing"
      ready = true
    },
    dispose() {},
  }
}
