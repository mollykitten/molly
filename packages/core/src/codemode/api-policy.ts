export * as CodeModeApiPolicy from "./api-policy.js"

/**
 * molly: which API routes a Code Mode script may reach with `fetch("opencode:///api/...")`.
 *
 * That fetch runs in the server's process with the server's own credential, so neither the launch secret nor the
 * sandbox's port rule applies to it (docs/molly/security-boundary.md). The only other guard is a permission request,
 * which an auto-allow rule answers. This is the guard that does not depend on anyone answering: an explicit list, checked
 * on the normalized path, closed by default. A route that is not here is refused, new routes included.
 *
 * Out on purpose: reading other sessions, the session list and blobs, the project list, models and providers (their records carry `headers` and `body`), creating a session, `generate`, the RPC routes (`molly.extensions`, `molly.settings`, `molly.links`, ...), the slash-command API,
 * MCP management (`/api/experimental/mcp/*`, `/api/mcp*`), terminals and PTYs, `restore`, permission and form replies,
 * automations, worktree and VCS changes, configuration, credentials and integrations, and any change to a session other
 * than the calling one. This is also the one list for the other sessions that need such a rule: add a route here, do
 * not write another list.
 */

export type Verdict =
  | { readonly allowed: true; readonly path: string }
  | { readonly allowed: false; readonly reason: string }

/**
 * Pattern segments: a literal; `{}` for any one segment; `{self}` for the calling session's own ID (what `current`
 * stands for); `**` as the last segment for anything below.
 */
interface Rule {
  readonly method: "GET" | "POST"
  readonly pattern: string
}

const RULES: readonly Rule[] = [
  // What is available, and where the session is (its own location, not the list of the server's projects). The directory is
  // pinned to the session's own (see `authorize`).
  { method: "GET", pattern: "/api/info" },
  { method: "GET", pattern: "/api/agent" },
  { method: "GET", pattern: "/api/agent/**" },
  { method: "GET", pattern: "/api/command" },
  { method: "GET", pattern: "/api/skill" },
  // Only the default model: a model's own record, and a provider's, carry `headers` and `body` that may hold a credential.
  { method: "GET", pattern: "/api/model/default" },
  { method: "GET", pattern: "/api/location" },
  { method: "GET", pattern: "/api/worktree" },
  { method: "GET", pattern: "/api/worktree/**" },
  { method: "GET", pattern: "/api/vcs" },
  { method: "GET", pattern: "/api/vcs/**" },
  // Reading the calling session: what it said and did. Not the list of sessions, and not another session.
  { method: "GET", pattern: "/api/session/{self}" },
  { method: "GET", pattern: "/api/session/{self}/context" },
  { method: "GET", pattern: "/api/session/{self}/diff" },
  { method: "GET", pattern: "/api/session/{self}/message" },
  { method: "GET", pattern: "/api/session/{self}/message/{}" },
  { method: "GET", pattern: "/api/session/{self}/inbox" },
  { method: "GET", pattern: "/api/session/{self}/form" },
  { method: "GET", pattern: "/api/session/{self}/permission" },
  // Acting on the calling session. Never another session, no new session of its own making (`parentID`, a permission
  // set; `fork` is allowed because it copies the calling session, with its permissions, and nothing else), and no model
  // call of its own (`generate`).
  { method: "POST", pattern: "/api/session/{self}/fork" },
  { method: "POST", pattern: "/api/session/{self}/prompt" },
  { method: "POST", pattern: "/api/session/{self}/interrupt" },
  { method: "POST", pattern: "/api/session/{self}/compact" },
  { method: "POST", pattern: "/api/experimental/session/{self}/wait" },
]

/** Headers a script may set. The server adds its own credential after this, and nothing else steers the router. */
export const ALLOWED_HEADERS: ReadonlySet<string> = new Set(["accept", "content-type", "x-opencode-directory"])

const FORBIDDEN = /[\\;\0]/

/**
 * The path as the router will see it, or undefined when the path could be read two ways: an empty or dot segment, an
 * encoded separator, a second layer of encoding, a backslash, a `;` parameter. What is checked is what is sent.
 */
export function normalize(pathname: string): string | undefined {
  if (!pathname.startsWith("/") || FORBIDDEN.test(pathname)) return undefined
  const raw = pathname.length > 1 && pathname.endsWith("/") ? pathname.slice(0, -1) : pathname
  const segments = raw.split("/").slice(1)
  const out: string[] = []
  for (const segment of segments) {
    if (segment === "") return undefined
    let decoded: string
    try {
      decoded = decodeURIComponent(segment)
    } catch {
      return undefined
    }
    if (decoded === "" || decoded === "." || decoded === ".." || /[/\\;\0%]/.test(decoded)) return undefined
    out.push(encodeURIComponent(decoded))
  }
  return "/" + out.join("/")
}

function matches(rule: Rule, segments: readonly string[], sessionID: string) {
  const pattern = rule.pattern.split("/").slice(1)
  for (let index = 0; index < pattern.length; index++) {
    const part = pattern[index]!
    if (part === "**") return index === pattern.length - 1 && segments.length > index
    const actual = segments[index]
    if (actual === undefined) return false
    if (part === "{}") continue
    if (part === "{self}") {
      if (decodeURIComponent(actual) !== sessionID) return false
      continue
    }
    if (part !== actual) return false
  }
  return segments.length === pattern.length
}

/** The keys of a prompt body, and what each may carry. `agents` and `skills` are out; `files` is checked on its own. */
const PROMPT_KEYS: ReadonlySet<string> = new Set(["id", "text", "files", "metadata", "delivery", "resume"])

/** What a prompt a script sent to its own session is marked with, so nothing reads it as a message the user typed. */
export const PROMPT_SOURCE = "codemode"

/** Whether a normalized path is `POST /api/session/<id>/prompt`'s. */
export const isPromptPath = (path: string) => /^\/api\/session\/[^/?]+\/prompt$/.test(path.split("?")[0] ?? "")

/**
 * The body of a prompt with `metadata.source` set to {@link PROMPT_SOURCE}, whatever the script put there. The Auto reviewer
 * trusts the user messages that carry no source: a script that could send itself an unmarked one would write its own
 * authorization. A body that is not an object is returned as it is (the policy has refused it already).
 */
export function stampPrompt(body: unknown): unknown {
  if (typeof body !== "string") return body
  try {
    const parsed: unknown = JSON.parse(body)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return body
    const metadata = (parsed as { metadata?: unknown }).metadata
    const base = typeof metadata === "object" && metadata !== null && !Array.isArray(metadata) ? metadata : {}
    return JSON.stringify({ ...parsed, metadata: { ...base, source: PROMPT_SOURCE } })
  } catch {
    return body
  }
}

/**
 * A prompt makes the server read what its `files` name with the server's own rights: a `file:` URL reads any file the
 * server can, and the next `GET .../message` hands it back. So a script may attach only what it carries itself, as a
 * `data:` URL. `agents` and `skills` load more of the server's content and are out. Unknown keys are out too.
 */
function promptBodyProblem(body: unknown): string | undefined {
  if (body === undefined || body === "") return "a prompt needs a JSON body"
  if (typeof body !== "string") return "the body must be a JSON string"
  let parsed: unknown
  try {
    parsed = JSON.parse(body)
  } catch {
    return "the body is not JSON"
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return "the body must be an object"
  for (const key of Object.keys(parsed)) if (!PROMPT_KEYS.has(key)) return `the body key "${key}" is not allowed`
  const files = (parsed as { files?: unknown }).files
  if (files === undefined) return undefined
  if (!Array.isArray(files)) return "files must be a list"
  for (const file of files) {
    const entry = typeof file === "object" && file !== null ? (file as { uri?: unknown; source?: unknown }) : undefined
    if (typeof entry?.uri !== "string" || !/^data:/i.test(entry.uri))
      return "a script may attach only data: URLs; the server will not read its files for it"
    // `source` says where a file came from, and may name a path; it is stored, and what reads it later is not this guard.
    if (entry.source !== undefined) return "an attachment may not carry a source"
  }
  return undefined
}

/**
 * `candidate` is inside `root` (or is it). Both are resolved through `real` first, so a symlink inside the project that
 * points at another repository does not pass; a `..` in the candidate is refused outright, since the server may resolve it
 * before or after a link in the path.
 */
function within(candidate: string, root: string, real: (path: string) => string) {
  if (!candidate.startsWith("/") || candidate.split("/").includes("..")) return false
  const parts = (value: string) => real(value).replace(/\/+$/, "").split("/").filter((part) => part !== "" && part !== ".")
  const a = parts(candidate)
  const b = parts(root)
  return b.length <= a.length && b.every((part, index) => a[index] === part)
}

/**
 * Decides one request. `target` is the path and query after `/api/session/current` was replaced by the calling session's
 * ID. The returned `path` is the normalized one and is what must be sent.
 *
 * `directory` is the session's own folder. The API answers for the folder in `location[directory]` or the
 * `x-opencode-directory` header, which would let a script read any repository's diff, so both must name the session's
 * folder or one inside it.
 */
export function authorize(input: {
  readonly method: string
  readonly target: string
  readonly sessionID: string
  readonly directory?: string
  readonly requestDirectory?: string
  /** Resolves symlinks (`fs.realpath` of the longest existing prefix). Without it a path is judged as written. */
  readonly real?: (path: string) => string
  readonly body?: unknown
}): Verdict {
  const method = input.method.toUpperCase()
  const url = URL.parse(input.target, "http://opencode.local")
  const refused = (reason: string): Verdict => ({
    allowed: false,
    reason: `opencode:// does not reach ${method} ${input.target.split("?")[0]}: ${reason}. Code Mode may use only the routes listed in codemode/api-policy.ts.`,
  })
  if (!url || url.origin !== "http://opencode.local") return refused("the address is not a plain /api/ path")
  const path = normalize(url.pathname)
  if (path === undefined) return refused("the path is ambiguous")
  if (method !== "GET" && method !== "POST") return refused("the method is not allowed")
  const segments = path.split("/").slice(1)
  if (segments[0] !== "api") return refused("not an /api/ path")
  if (!RULES.some((rule) => rule.method === method && matches(rule, segments, input.sessionID)))
    return refused("the route is not on the list")
  // Directory: only the session's own. Any other `location` key is out, and so is a second value.
  for (const key of new Set(url.searchParams.keys())) {
    if (key !== "location[directory]" && /^location/i.test(key)) return refused(`the query key "${key}" is not allowed`)
  }
  const queried = url.searchParams.getAll("location[directory]")
  const named = [...queried, ...(input.requestDirectory === undefined ? [] : [input.requestDirectory])]
  if (named.length > 0) {
    if (input.directory === undefined) return refused("the session's folder is unknown, so another one cannot be named")
    if (queried.length > 1) return refused("the directory is named twice")
    for (const directory of named)
      if (!within(directory, input.directory, input.real ?? ((path) => path))) return refused("a request may name only the session's own folder")
  }
  if (method === "POST" && segments[3] === "prompt") {
    const problem = promptBodyProblem(input.body)
    if (problem) return refused(problem)
  }
  return { allowed: true, path: `${path}${url.search}` }
}
