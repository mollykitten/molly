/**
 * The text a "Copy details" button puts on the clipboard after a crash. It is read by a person who is not the user (a
 * friend, a maintainer), so it carries what is needed to find the fault and nothing that identifies the account:
 * no tokens, keys or passwords, no e-mail addresses, and no folder under the user's home beyond `~`.
 */

const REDACTED = "[redacted]"

// A path under a home folder on macOS, Linux or Windows. The user name goes with the prefix: `~` stands for all of it.
const HOME_FOLDER = /(?:\/Users\/|\/home\/|[A-Za-z]:[\\/]+Users[\\/]+)[^\\/\s"'`<>:)]+/gi

// `https://user:secret@host` keeps the host and drops the credentials.
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@:]+(?::[^\s/@]*)?@/gi

const AUTHORIZATION = /\b(authorization|proxy-authorization)(["']?\s*[:=]\s*["']?)(?:Bearer|Basic|Token)?\s*[^\s"',;]+/gi

const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g

// `token=abc`, `"apiKey": "abc"`, `password: abc`, `client_secret=abc`.
const SECRET_FIELD =
  /(["']?[A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[_-]?key|apikey|credential|private[_-]?key|cookie|session[_-]?id)[A-Za-z0-9_.-]*["']?\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s"',;&)}\]]+)/gi

// Well-known token shapes: OpenAI-style keys, GitHub, Slack, AWS, Google, JSON web tokens.
const KNOWN_TOKENS = [
  /\bsk-[A-Za-z0-9_-]{16,}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,}/g,
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
]

const EMAIL = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g

// A long run of letters and digits that mixes both is a key or a hash of one; a plain word or number is not.
const LONG_SECRET = /\b(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{40,}\b/g

export function redact(text: string) {
  return KNOWN_TOKENS.reduce((value, pattern) => value.replace(pattern, REDACTED), text)
    .replace(URL_CREDENTIALS, "$1")
    .replace(AUTHORIZATION, `$1$2${REDACTED}`)
    .replace(BEARER, `$1 ${REDACTED}`)
    .replace(SECRET_FIELD, `$1${REDACTED}`)
    .replace(LONG_SECRET, REDACTED)
    .replace(EMAIL, "[email]")
    .replace(HOME_FOLDER, "~")
}

/** The page's address without its query and fragment: they can carry a pairing code or a token. */
export function safeAddress(href: string) {
  const index = href.search(/[?#]/)

  return index === -1 ? href : href.slice(0, index)
}

export type CrashReport = {
  /** The formatted error chain (message, stack and causes). */
  error: string
  version?: string
  platform?: string
  os?: string
  /** The page's address. */
  address?: string
  /** An HTTP status found in the error. */
  status?: number
}

export function crashReport(input: CrashReport) {
  const lines = [
    "Molly crash report",
    ...(input.version ? [`Version: ${input.version}`] : []),
    ...(input.platform ? [`Platform: ${[input.platform, input.os].filter(Boolean).join(" / ")}`] : []),
    ...(input.address ? [`Page: ${safeAddress(input.address)}`] : []),
    ...(input.status ? [`Status: ${input.status}`] : []),
    "",
    input.error,
  ]

  return redact(lines.join("\n"))
}
