export * as GitlabForge from "./gitlab.js"

import { MollyGit } from "@opencode/schema/molly-git"
import { MollyGitlab } from "@opencode/schema/molly-gitlab"
import { validBranch } from "./github.js"
import type { ForgeProvider } from "./provider.js"
import { ForgeRunner } from "./runner.js"

/**
 * GitLab (gitlab.com and self-hosted) through the REST API v4, called with `glab api`. `glab` already knows the login of every
 * host the person signed in to, so molly keeps no token. The call goes through a `Transport`, so the adapter does not care how a
 * request is made: a fake one answers from recorded fixtures in tests, and a transport with a token of its own could replace
 * `glab api` later without touching anything below.
 */

// ---- the transport ------------------------------------------------------------------------------------------------

export type Request = {
  readonly method: "GET" | "PUT"
  /** A path under `/api/v4/`, built by `MollyGitlab.paths` (project path URL-encoded), with no host. */
  readonly path: string
  readonly query?: Readonly<Record<string, string>>
  /** The body of a write: booleans are sent as JSON booleans, strings as strings. */
  readonly fields?: Readonly<Record<string, string | boolean>>
  /** `host` or `host:port`: the GitLab the call is for. */
  readonly hostname: string
  readonly cwd?: string
}

export type Response = { readonly ok: true; readonly status: number; readonly body: unknown; readonly text: string } | { readonly ok: false; readonly status?: number; readonly failure: ForgeRunner.Failure }

export type Transport = (request: Request) => Promise<Response>

/** The status line of `glab api -i`'s output, and the body after the headers. A body with no headers (an old glab) is a 200. */
export function splitResponse(stdout: string): { status: number | undefined; body: string } {
  const head = /^HTTP\/\S+\s+(\d{3})/.exec(stdout)
  if (!head) return { status: undefined, body: stdout }
  const gap = /\r?\n\r?\n/.exec(stdout)
  return { status: Number(head[1]), body: gap ? stdout.slice(gap.index + gap[0].length) : "" }
}

const statusOf = (text: string): number | undefined => {
  const found = /\b(401|403|404|405|409|422)\b/.exec(text)
  return found ? Number(found[1]) : undefined
}

/** The variables `glab` reads a host, a token or a base URL from. Only gitlab.com may be called with a token from the environment. */
const HOST_VARIABLES = ["GITLAB_API_HOST", "GITLAB_URI", "GL_HOST"] as const
const TOKEN_VARIABLES = ["GITLAB_TOKEN", "GITLAB_ACCESS_TOKEN", "OAUTH_TOKEN", "CI_JOB_TOKEN"] as const

/**
 * What `glab` gets on top of the server's environment: the host in `GITLAB_HOST` (`glab api --hostname` refuses a port, and
 * `GITLAB_HOST` takes `host:port`; checked on glab 1.82), the variables that name another host removed, and, for any host but
 * gitlab.com, the token variables too: a token in the environment is meant for one host and would otherwise go to whichever host
 * the call names. A self-hosted host is reached with the login `glab auth login` stored for it.
 */
export const environmentFor = (hostname: string): Record<string, string> => ({
  GITLAB_HOST: hostname,
  ...Object.fromEntries(HOST_VARIABLES.map((name) => [name, ""])),
  ...(hostname === "gitlab.com" ? {} : Object.fromEntries(TOKEN_VARIABLES.map((name) => [name, ""]))),
})

/**
 * `glab api`, the host given in `GITLAB_HOST` and set on every call, so whatever the environment held cannot send the call to
 * another host. It runs in no repository: the folder's own git config does not take part. The path is a URL-encoded project path
 * built from a repository that passed `validRepo`; query values are encoded here.
 */
export const glab = (run: ForgeRunner.Runner): Transport => async (request) => {
  if (!MollyGit.validHostname(request.hostname)) return { ok: false, failure: { kind: "failed", message: "That host's address does not look right." } }
  const query = request.query && Object.keys(request.query).length > 0 ? `?${new URLSearchParams(request.query).toString()}` : ""
  const fields = Object.entries(request.fields ?? {}).flatMap(([name, value]) => (typeof value === "boolean" ? ["--field", `${name}=${value}`] : ["--raw-field", `${name}=${value}`]))
  const result = await run({
    bin: "glab",
    args: ["api", "-i", "--method", request.method, `${request.path}${query}`, ...fields],
    env: environmentFor(request.hostname),
  })
  const { status: header, body } = result.code === 0 || typeof result.code === "number" ? splitResponse(result.stdout) : { status: undefined, body: "" }
  const status = header ?? (result.code === 0 ? 200 : statusOf(`${result.stdout}\n${result.stderr}`))
  if (result.code === 0 && (status === undefined || status < 300)) {
    const text = body
    try {
      return { ok: true, status: status ?? 200, body: text.trim() ? JSON.parse(text) : null, text }
    } catch {
      // Not JSON: a job's log is text. The caller decides whether that is what it asked for.
      return { ok: true, status: status ?? 200, body: undefined, text }
    }
  }
  if (result.code === "missing" || result.code === "timeout") return { ok: false, failure: ForgeRunner.failure("gitlab", result) }
  // A status the API sent is read before the program's own words, which are never repeated.
  if (status === 401) return { ok: false, status, failure: { kind: "auth", message: "`glab` is not signed in. Run `glab auth login` in a terminal." } }
  if (status === 404) return { ok: false, status, failure: ForgeRunner.failure("gitlab", { ...result, stderr: "404 not found" }) }
  const failed = ForgeRunner.failure("gitlab", result)
  return { ok: false, ...(status ? { status } : {}), failure: failed }
}

const bad = (message: string): ForgeRunner.Failure => ({ kind: "failed", message })

// ---- the provider -------------------------------------------------------------------------------------------------

/** A transport over the real or a fake runner; tests give their own. */
export const make = (transportOf: (run: ForgeRunner.Runner) => Transport = glab): ForgeProvider.Provider => {
  const get = (transport: Transport, ref: Pick<MollyGit.Ref, "hostname">, path: string, cwd: string | undefined, query?: Record<string, string>) =>
    transport({ method: "GET", path, hostname: ref.hostname, cwd, ...(query ? { query } : {}) })

  return {
    id: "gitlab",

    async fetch(ref, now, run, cwd) {
      const api = transportOf(run)
      // The merge request is the look; the rest add to it, and a part that cannot be read (a permission, a tier) is left out.
      const [mrRes, discussionsRes, approvalsRes, projectRes] = await Promise.all([
        get(api, ref, MollyGitlab.paths.mr(ref), cwd),
        get(api, ref, MollyGitlab.paths.discussions(ref), cwd, { per_page: "100" }),
        get(api, ref, MollyGitlab.paths.approvals(ref), cwd),
        get(api, ref, MollyGitlab.paths.project(ref), cwd),
      ])
      if (!mrRes.ok) return { ok: false, failure: mrRes.failure }
      const mr = MollyGitlab.parseMr(mrRes.body)
      if (!mr) return { ok: false, failure: bad("That is not a merge request.") }
      const jobsRes = mr.pipeline ? await get(api, ref, MollyGitlab.paths.jobs(ref.repo, mr.pipeline.id), cwd, { per_page: "100" }) : undefined
      const snapshot = MollyGitlab.snapshot(ref, now, {
        mr,
        ...(jobsRes?.ok ? { jobs: MollyGitlab.parseJobs(jobsRes.body) } : {}),
        ...(discussionsRes.ok ? { discussions: MollyGitlab.parseDiscussions(discussionsRes.body, mr.author) } : {}),
        ...(approvalsRes.ok ? { approvals: MollyGitlab.parseApprovals(approvalsRes.body) } : {}),
        ...(projectRes.ok ? { project: MollyGitlab.parseProject(projectRes.body) } : {}),
      })
      return { ok: true, snapshot }
    },

    async forBranch(remote, branch, run, cwd) {
      if (!MollyGit.validRepo(remote.repo) || !MollyGit.validHostname(remote.hostname) || !validBranch(branch)) return undefined
      const res = await get(transportOf(run), remote, MollyGitlab.paths.forBranch(remote.repo), cwd, { source_branch: branch, state: "opened", per_page: "5" })
      if (!res.ok) return res.failure
      for (const item of MollyGit.read.list(res.body)) {
        const row = MollyGit.read.record(item)
        if (row && MollyGit.validNumber(row.iid))
          return { host: "gitlab", hostname: remote.hostname, repo: remote.repo, number: row.iid, url: `https://${remote.hostname}/${remote.repo}/-/merge_requests/${row.iid}` }
      }
      return undefined
    },

    async failedLog(ref, checkId, run, cwd) {
      if (!/^[0-9]{1,12}$/.test(checkId)) return bad("That is not a job.")
      const res = await get(transportOf(run), ref, MollyGitlab.paths.trace(ref.repo, checkId), cwd)
      if (!res.ok) return res.failure
      return tail(res.text)
    },

    async merge(ref, method, sha, run, cwd) {
      const api = transportOf(run)
      // The project decides how it merges; the person confirmed one of the ways it allows, and anything else is refused.
      const project = await get(api, ref, MollyGitlab.paths.project(ref), cwd)
      if (!project.ok) return project.failure
      if (!MollyGitlab.mergeMethods(MollyGitlab.parseProject(project.body)).includes(method)) return bad("This project does not merge that way.")
      const res = await api({
        method: "PUT",
        path: MollyGitlab.paths.merge(ref),
        hostname: ref.hostname,
        cwd,
        // `sha` pins the merge to the commit the person confirmed (409 when the branch moved). Never `auto_merge`: nothing here waits
        // for a pipeline and merges later. The source branch is left alone.
        fields: { sha, squash: method === "squash", should_remove_source_branch: false },
      })
      if (res.ok) return { code: 0, stdout: "", stderr: "" }
      switch (res.status) {
        case 405:
          return bad("GitLab says this merge request cannot be merged right now.")
        case 409:
          return bad("The merge request has a new commit since you looked. Look again.")
        case 422:
          return bad("GitLab could not merge the branch.")
        case 403:
          return bad("This account may not merge here.")
        default:
          return res.failure
      }
    },

    async auth(hostname, run) {
      if (!MollyGit.validHostname(hostname)) return "signed-out"
      const result = await run({ bin: "glab", args: ["auth", "status"], env: environmentFor(hostname) })
      return result.code === "missing" ? "missing" : result.code === 0 ? "signed-in" : "signed-out"
    },
  }
}

export const provider = make()

const TAIL_LINES = 200
const TAIL_CHARS = 12_000

/** The last lines of a job log, without colour codes and control characters (a log is text a job printed). */
export function tail(log: string): ForgeProvider.Log {
  const clean = log
    .replace(/\u001b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\r(?!\n)/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f‎‏‪-‮⁦-⁩]/g, "")
  const lines = clean.split("\n")
  const last = lines.slice(-TAIL_LINES).join("\n")
  const cut = last.length > TAIL_CHARS ? last.slice(-TAIL_CHARS) : last
  return { text: cut.trim(), truncated: lines.length > TAIL_LINES || last.length > TAIL_CHARS }
}
