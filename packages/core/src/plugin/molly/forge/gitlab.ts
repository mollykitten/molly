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
  readonly method: "GET" | "PUT" | "POST"
  /** A path under `/api/v4/`, built by `MollyGitlab.paths` (project path URL-encoded), with no host. */
  readonly path: string
  readonly query?: Readonly<Record<string, string>>
  /** The body of a write: booleans are sent as JSON booleans, strings as strings. */
  readonly fields?: Readonly<Record<string, string | boolean>>
  /** Send every field as a string (`--raw-field`), even a `true`: for text a person or a model wrote. */
  readonly rawFields?: boolean
  /** `host` or `host:port`: the GitLab the call is for. */
  readonly hostname: string
  readonly cwd?: string
}

export type Response = { readonly ok: true; readonly status: number; readonly body: unknown; readonly text: string; /** `X-Next-Page`: the page after this one, when there is one. */ readonly next?: number } | { readonly ok: false; readonly status?: number; readonly failure: ForgeRunner.Failure }

export type Transport = (request: Request) => Promise<Response>

/** The status line of `glab api -i`'s output, the page after this one (`X-Next-Page`), and the body after the headers. A body with no headers (an old glab) is a 200. */
export function splitResponse(stdout: string): { status: number | undefined; body: string; next: number | undefined } {
  const head = /^HTTP\/\S+\s+(\d{3})/.exec(stdout)
  if (!head) return { status: undefined, body: stdout, next: undefined }
  const gap = /\r?\n\r?\n/.exec(stdout)
  const headers = gap ? stdout.slice(0, gap.index) : stdout
  const next = /^x-next-page:[ \t]*(\d{1,6})[ \t]*$/im.exec(headers)
  return { status: Number(head[1]), body: gap ? stdout.slice(gap.index + gap[0].length) : "", next: next ? Number(next[1]) : undefined }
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
  const fields = Object.entries(request.fields ?? {}).flatMap(([name, value]) => (typeof value === "boolean" && request.rawFields !== true ? ["--field", `${name}=${value}`] : ["--raw-field", `${name}=${String(value)}`]))
  const result = await run({
    bin: "glab",
    args: ["api", "-i", "--method", request.method, `${request.path}${query}`, ...fields],
    env: environmentFor(request.hostname),
  })
  const { status: header, body, next } = result.code === 0 || typeof result.code === "number" ? splitResponse(result.stdout) : { status: undefined, body: "", next: undefined }
  const status = header ?? (result.code === 0 ? 200 : statusOf(`${result.stdout}\n${result.stderr}`))
  if (result.code === 0 && (status === undefined || status < 300)) {
    const text = body
    try {
      return { ok: true, status: status ?? 200, body: text.trim() ? JSON.parse(text) : null, text, ...(next ? { next } : {}) }
    } catch {
      // Not JSON: a job's log is text. The caller decides whether that is what it asked for.
      return { ok: true, status: status ?? 200, body: undefined, text, ...(next ? { next } : {}) }
    }
  }
  if (result.code === "missing" || result.code === "timeout") return { ok: false, failure: ForgeRunner.failure("gitlab", result) }
  // A status the API sent is read before the program's own words, which are never repeated.
  if (status === 401) return { ok: false, status, failure: { kind: "auth", message: "`glab` is not signed in. Run `glab auth login` in a terminal." } }
  if (status === 404) return { ok: false, status, failure: ForgeRunner.failure("gitlab", { ...result, stderr: "404 not found" }) }
  const failed = ForgeRunner.failure("gitlab", result)
  return { ok: false, ...(status ? { status } : {}), failure: failed }
}

/** A list is read up to this many pages of this many items; more than that is shown as a part, never as the whole. */
export const PAGE_SIZE = 100
export const MAX_PAGES = 5

const bad = (message: string): ForgeRunner.Failure => ({ kind: "failed", message })

// ---- the provider -------------------------------------------------------------------------------------------------

/** A transport over the real or a fake runner; tests give their own. */
export const make = (transportOf: (run: ForgeRunner.Runner) => Transport = glab): ForgeProvider.Provider => {
  const get = (transport: Transport, ref: Pick<MollyGit.Ref, "hostname">, path: string, cwd: string | undefined, query?: Record<string, string>) =>
    transport({ method: "GET", path, hostname: ref.hostname, cwd, ...(query ? { query } : {}) })

  /** A list read page by page (`per_page=100`, following `X-Next-Page`), up to `MAX_PAGES`. `partial`: there was more than was read. */
  const pages = async (transport: Transport, ref: Pick<MollyGit.Ref, "hostname">, path: string, cwd: string | undefined): Promise<{ ok: true; items: unknown[]; partial: boolean } | { ok: false; failure: ForgeRunner.Failure }> => {
    const items: unknown[] = []
    let page = 1
    while (true) {
      const res = await get(transport, ref, path, cwd, { per_page: String(PAGE_SIZE), page: String(page) })
      // A later page that cannot be read leaves what was read, said to be a part; the first one failing is the part failing.
      if (!res.ok) return page === 1 ? { ok: false, failure: res.failure } : { ok: true, items, partial: true }
      items.push(...MollyGit.read.list(res.body))
      if (!res.next) return { ok: true, items, partial: false }
      if (page >= MAX_PAGES || res.next <= page) return { ok: true, items, partial: true }
      page = res.next
    }
  }

  return {
    id: "gitlab",

    async fetch(ref, now, run, cwd) {
      const api = transportOf(run)
      // The merge request is the look; the rest add to it, and a part that cannot be read (a permission, a tier) is left out.
      const [mrRes, discussionsRes, approvalsRes, projectRes] = await Promise.all([
        get(api, ref, MollyGitlab.paths.mr(ref), cwd),
        pages(api, ref, MollyGitlab.paths.discussions(ref), cwd),
        get(api, ref, MollyGitlab.paths.approvals(ref), cwd),
        get(api, ref, MollyGitlab.paths.project(ref), cwd),
      ])
      if (!mrRes.ok) return { ok: false, failure: mrRes.failure }
      const mr = MollyGitlab.parseMr(mrRes.body)
      if (!mr) return { ok: false, failure: bad("That is not a merge request.") }
      // The jobs of the head pipeline live in the project that ran it: for a merge request from a fork that is not the target's.
      const jobsRes = mr.pipeline ? await pages(api, ref, MollyGitlab.paths.jobs(mr.pipeline.projectId ?? ref.repo, mr.pipeline.id), cwd) : undefined
      const snapshot = MollyGitlab.snapshot(ref, now, {
        mr,
        ...(jobsRes?.ok ? { jobs: MollyGitlab.parseJobs(jobsRes.items) } : {}),
        ...(discussionsRes.ok ? { discussions: MollyGitlab.parseDiscussions(discussionsRes.items, mr.author) } : {}),
        ...(approvalsRes.ok ? { approvals: MollyGitlab.parseApprovals(approvalsRes.body) } : {}),
        ...(projectRes.ok ? { project: MollyGitlab.parseProject(projectRes.body) } : {}),
        ...((jobsRes?.ok && jobsRes.partial) || (discussionsRes.ok && discussionsRes.partial) ? { partial: true } : {}),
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
          return { host: "gitlab", hostname: remote.hostname, repo: remote.repo, number: row.iid, url: MollyGit.webUrl({ host: "gitlab", hostname: remote.hostname, repo: remote.repo, number: row.iid }) }
      }
      return undefined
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
      // No answer is not "not merged": the request may have got through, so it says to check and the caller looks again.
      if (!res.ok && res.failure.kind === "timeout") return ForgeRunner.unsure("gitlab")
      switch (res.status) {
        // 406 is what GitLab answers for a branch that cannot be merged (a conflict); older versions send 405.
        case 405:
        case 406:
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

    async diff(ref, run, cwd) {
      const api = transportOf(run)
      // `/diffs` is the current endpoint; a GitLab older than 15.7 has only the deprecated `/changes`, which is one page.
      const listed = await pages(api, ref, MollyGitlab.paths.diffs(ref), cwd)
      if (listed.ok) return { text: MollyGitlab.composeDiff(listed.items), ...(listed.partial ? { partial: true as const } : {}) }
      const old = await get(api, ref, MollyGitlab.paths.changes(ref), cwd)
      if (!old.ok) return listed.failure
      const row = MollyGit.read.record(old.body)
      return { text: MollyGitlab.composeDiff(MollyGit.read.list(row?.changes)) }
    },

    async comment(ref, body, run, cwd) {
      // A raw field, so the text stays a string whatever it starts with (`-F` would read a leading `@` as a file).
      const res = await transportOf(run)({ method: "POST", path: MollyGitlab.paths.notes(ref), hostname: ref.hostname, cwd, fields: { body }, rawFields: true })
      if (res.ok) return { code: 0, stdout: "", stderr: "" }
      switch (res.status) {
        case 403:
          return bad("This account may not comment here.")
        default:
          return res.failure
      }
    },

    async auth(hostname, run) {
      if (!MollyGit.validHostname(hostname)) return "signed-out"
      // `--hostname` keeps the answer about this host: without it `glab auth status` reports every host it knows, and one broken
      // neighbour reads as signed out here. `glab` refuses `--hostname host:port` (checked on glab 1.82), so a host with a port is
      // asked about through `GITLAB_HOST` alone.
      const result = await run({ bin: "glab", args: hostname.includes(":") ? ["auth", "status"] : ["auth", "status", "--hostname", hostname], env: environmentFor(hostname) })
      return result.code === "missing" ? "missing" : result.code === 0 ? "signed-in" : "signed-out"
    },
  }
}

export const provider = make()
