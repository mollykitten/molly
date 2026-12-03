/**
 * The text a "Copy details" button puts on the clipboard after a crash. It is read by a person who is not the user (a
 * friend, a maintainer), so it carries what is needed to find the fault and nothing that identifies the account:
 * no tokens, keys or passwords, no e-mail addresses, and no folder under the user's home beyond `~`.
 */

const REDACTED = "[redacted]"

// A crash report is read once; a stack that long is not worth a stalled window. Every pattern below is also bounded, so
// no input makes `redact` cost more than a few passes over the text.
const MAX_LENGTH = 50_000

// A path under a home folder on macOS, Linux or Windows. The user name goes with the prefix: `~` stands for all of it.
// A Windows name may hold spaces, so it runs to the next separator.
const HOME_FOLDER = /(?:\/Users\/|\/home\/)[^\\/\s"'`<>:)]{1,64}|[A-Za-z]:[\\/]+Users[\\/]+[^\\/\r\n"'`<>:)]{1,64}/gi

// Another disk carries the name of a client or a project in its path.
const VOLUME = /\/Volumes\/[^/\s"'`<>:)]{1,64}/g

// The address of a server is its key in the route: base64 of its URL, which can hold a password.
const SERVER_KEY = /\/server\/[A-Za-z0-9_=-]{1,2048}/g

// `https://user:secret@host` keeps the host and drops the credentials.
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/@:]{1,256}(?::[^\s/@]{0,256})?@/gi

// A header carries its whole line: `Authorization: ApiKey abc`, `Cookie: sid=1; csrf=2`.
const SECRET_HEADER = /\b(authorization|proxy-authorization|cookie|set-cookie)(["']?\s{0,4}[:=]\s{0,4}["']?)[^\r\n]{0,2048}/gi

const BEARER = /\b(Bearer|Basic)\s{1,4}[A-Za-z0-9._~+/=-]{8,512}/g

// `token=abc`, `"apiKey": "abc"`, `password: abc`, `client_secret=abc`; a value in quotes may hold an escaped quote.
const SECRET_FIELD =
  /(["']?[A-Za-z0-9_.-]{0,40}(?:token|secret|password|passwd|api[_-]?key|apikey|credential|private[_-]?key|session[_-]?id)[A-Za-z0-9_.-]{0,40}["']?\s{0,4}[:=]\s{0,4})(?:"(?:[^"\\]|\\.){0,2048}"|'(?:[^'\\]|\\.){0,2048}'|[^\s"',;&)}\]]{1,2048})/gi

// The same names are common words as plain parameters, so they count only inside a query string.
const SECRET_QUERY = /([?&](?:key|code|auth|sig|signature|sid|state|pwd|pass|otp)=)[^&\s"'#]{0,2048}/gi

// Well-known token prefixes: OpenAI-style keys, GitHub, GitLab, Hugging Face, Stripe, npm, Slack, AWS, Google, JWTs.
const KNOWN_TOKENS = [
  /\bsk[-_][A-Za-z0-9_-]{16,256}/g,
  /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,256}/g,
  /\bglpat-[A-Za-z0-9_-]{16,256}/g,
  /\bhf_[A-Za-z0-9]{20,256}/g,
  /\bnpm_[A-Za-z0-9]{30,256}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,256}/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bAIza[0-9A-Za-z_-]{30,256}/g,
  /\beyJ[A-Za-z0-9_-]{8,2048}\.[A-Za-z0-9_-]{8,2048}\.[A-Za-z0-9_-]{8,2048}/g,
]

const EMAIL = /\b[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9.-]{1,255}\.[A-Za-z]{2,24}\b/g

// A long run of letters and digits that mixes both is a key or a hash of one; a plain word or number is not.
const LONG_RUN = /[A-Za-z0-9_-]{40,}/g

const mixesLettersAndDigits = (run: string) => /[A-Za-z]/.test(run) && /\d/.test(run)

export function redact(text: string) {
  const bounded = text.length > MAX_LENGTH ? `[earlier text cut]\n${text.slice(-MAX_LENGTH)}` : text

  return KNOWN_TOKENS.reduce((value, pattern) => value.replace(pattern, REDACTED), bounded)
    .replace(URL_CREDENTIALS, "$1")
    .replace(SECRET_HEADER, `$1$2${REDACTED}`)
    .replace(BEARER, `$1 ${REDACTED}`)
    .replace(SECRET_FIELD, `$1${REDACTED}`)
    .replace(SECRET_QUERY, `$1${REDACTED}`)
    .replace(SERVER_KEY, "/server/[server]")
    .replace(LONG_RUN, (run) => (mixesLettersAndDigits(run) ? REDACTED : run))
    .replace(EMAIL, "[email]")
    .replace(HOME_FOLDER, "~")
    .replace(VOLUME, "/Volumes/[volume]")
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
