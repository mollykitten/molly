export * as CodeModeApiPolicy from "./api-policy.js"

/**
 * molly: which API routes a Code Mode script may reach with `fetch("opencode:///api/...")`.
 *
 * That fetch runs in the server's process with the server's own credential, so neither the launch secret nor the
 * sandbox's port rule applies to it (docs/molly/security-boundary.md). The only other guard is a permission request,
 * which an auto-allow rule answers. This is the guard that does not depend on anyone answering: an explicit list, checked
 * on the normalized path, closed by default. A route that is not here is refused, new routes included.
 *
 * Out on purpose: the RPC routes (`molly.extensions`, `molly.settings`, `molly.links`, ...), the slash-command API,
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
  // What is available, and where the session is.
  { method: "GET", pattern: "/api/info" },
  { method: "GET", pattern: "/api/agent" },
  { method: "GET", pattern: "/api/agent/**" },
  { method: "GET", pattern: "/api/command" },
  { method: "GET", pattern: "/api/skill" },
  { method: "GET", pattern: "/api/model" },
  { method: "GET", pattern: "/api/model/**" },
  { method: "GET", pattern: "/api/provider" },
  { method: "GET", pattern: "/api/provider/**" },
  { method: "GET", pattern: "/api/location" },
  { method: "GET", pattern: "/api/project" },
  { method: "GET", pattern: "/api/project/**" },
  { method: "GET", pattern: "/api/worktree" },
  { method: "GET", pattern: "/api/worktree/**" },
  { method: "GET", pattern: "/api/vcs" },
  { method: "GET", pattern: "/api/vcs/**" },
  // Reading sessions: the list, and what a session said and did. Reading a form or a permission request only reads.
  { method: "GET", pattern: "/api/session" },
  { method: "GET", pattern: "/api/session/active" },
  { method: "GET", pattern: "/api/session/{}" },
  { method: "GET", pattern: "/api/session/{}/context" },
  { method: "GET", pattern: "/api/session/{}/diff" },
  { method: "GET", pattern: "/api/session/{}/message" },
  { method: "GET", pattern: "/api/session/{}/message/{}" },
  { method: "GET", pattern: "/api/session/{}/inbox" },
  { method: "GET", pattern: "/api/session/{}/form" },
  { method: "GET", pattern: "/api/session/{}/permission" },
  { method: "GET", pattern: "/api/form" },
  { method: "GET", pattern: "/api/permission/request" },
  { method: "GET", pattern: "/api/experimental/blob/**" },
  // Writing: start a session, and act on the calling one. Never on another session.
  { method: "POST", pattern: "/api/session" },
  { method: "POST", pattern: "/api/session/{self}/fork" },
  { method: "POST", pattern: "/api/session/{self}/prompt" },
  { method: "POST", pattern: "/api/session/{self}/interrupt" },
  { method: "POST", pattern: "/api/session/{self}/compact" },
  { method: "POST", pattern: "/api/experimental/session/{}/wait" },
  { method: "POST", pattern: "/api/experimental/generate/**" },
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

/**
 * Decides one request. `target` is the path and query after `/api/session/current` was replaced by the calling session's
 * ID. The returned `path` is the normalized one and is what must be sent.
 */
export function authorize(input: { readonly method: string; readonly target: string; readonly sessionID: string }): Verdict {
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
  return { allowed: true, path: `${path}${url.search}` }
}
