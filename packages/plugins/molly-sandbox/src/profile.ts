import { canonical } from "./paths.js"

export interface ProfileInput {
  /** Directories commands may write to, already expanded: the worktree, the temp dir, caches, git dirs. */
  writable: readonly string[]
  /** Paths commands may not read. A directory blocks everything below it. */
  denyRead: readonly string[]
  /** Paths commands may not write even when they sit inside a writable directory. */
  denyWrite: readonly string[]
  /**
   * Paths whose own entry may not be created, renamed, replaced or removed, without touching their children. This is
   * how `.git` itself is protected: a command that renames it and plants another `.git` would make the harness's own
   * git run a hostile config outside the sandbox.
   */
  denyNodes?: readonly string[]
  /** Regular expressions (SBPL syntax, full path) for writes to deny. Build them with `pathRegex`. */
  denyWriteRegex?: readonly string[]
  /**
   * Folders closed to writes in every mode (a sub-session's parent's): `deny` whole, `regex` for those closed but for a `.git`, and
   * `reallow`, the session's own folders inside them, opened again. Placed before the protections of the writable folders, so
   * those still apply inside `reallow`. Ignored when `readOnly`, where nothing is writable anyway.
   */
  keepOut?: { readonly deny: readonly string[]; readonly regex: readonly string[]; readonly reallow: readonly string[] }
  network: boolean
  /** Lets commands talk to `securityd`, which serves the keychain. Off by default: file-read denies don't cover it. */
  allowKeychain?: boolean
  /** Unix sockets commands may not connect to: the Docker daemon and ssh-agent hand out root or your keys. */
  denySockets?: readonly string[]
  /**
   * TCP ports commands may not connect to, on any host: the API boundary around molly's own server. Other loopback ports
   * stay open, so a dev server of the project is still reachable.
   */
  denyPorts?: readonly number[]
  /**
   * Plan mode: nothing may be written anywhere (only the device nodes a shell needs), whatever `writable` says. Combine with
   * `network: false`. This is what makes Plan read-only for a command, instead of a list of command names doing it.
   */
  readOnly?: boolean
  /**
   * The boundary profile of an escape a mode granted: `writable` is everything, then the home directory's dotfiles and `~/Library`
   * (LaunchAgents, Preferences, the agents' own data) are taken back, and only `reallow` (the session's folders, the temp dirs) is
   * writable again below them. The deny lists that come after still apply inside those.
   */
  homeDeny?: { readonly dir: string; readonly reallow: readonly string[] }
}

/**
 * Programs that start work outside the profile: LaunchServices (`open`, `osascript`, `osacompile`, `automator`, `shortcuts`), launchd
 * (`launchctl`), cron and `at`, `sudo`, `ssh` (a shell on this machine through `sshd`), and `defaults` (the preferences daemon
 * writes the plist for it). Executing any of them is denied by the kernel, whoever starts them (`xargs open`, `find -exec`, `env`,
 * `arch`, a script): the check is on the exec, not on the command line. A *copy* of a binary at another path is not caught by a
 * path rule, which is why `lsopen` and `job-creation` below close the frameworks' own routes; see `docs/molly/security-boundary.md`.
 */
export const LAUNCHERS: readonly string[] = [
  "/usr/bin/open",
  "/bin/launchctl",
  "/usr/bin/osascript",
  "/usr/bin/osacompile",
  "/usr/bin/crontab",
  "/usr/bin/at",
  "/usr/bin/batch",
  "/usr/bin/sudo",
  "/usr/bin/ssh",
  "/usr/bin/automator",
  "/usr/bin/shortcuts",
  "/usr/bin/defaults",
  // Registers an app with the LaunchServices database (`lsd` writes it outside the profile).
  "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
  // The path an exec resolves to: the profile matches the real path, not the name that was typed.
  "/System/Library/Frameworks/CoreServices.framework/Versions/A/Frameworks/LaunchServices.framework/Versions/A/Support/lsregister",
]

/** Escapes a path for use inside an SBPL regex: every metacharacter becomes a one-character class. */
export function pathRegex(value: string): string {
  if (/["\\^\0\n\r]/.test(value)) throw new Error(`Unsupported character in path: ${JSON.stringify(value)}`)
  return value.replace(/[.+*?()|[\]{}$]/g, (char) => `[${char}]`)
}

/** Quotes a string for SBPL. Only `"` and `\` need escaping inside a double-quoted literal. */
export function quote(value: string): string {
  if (/[\0\n\r]/.test(value)) throw new Error(`Path contains a control character: ${JSON.stringify(value)}`)
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`
}

const subpath = (value: string) => `(subpath ${quote(canonical(value))})`

/** Device nodes every shell needs to write to. */
const DEVICES = [
  `(literal "/dev/null")`,
  `(literal "/dev/zero")`,
  `(literal "/dev/tty")`,
  `(literal "/dev/dtracehelper")`,
  `(regex #"^/dev/ttys[0-9]+$")`,
  `(regex #"^/dev/fd/[0-9]+$")`,
]

/** What a Plan session may write to: not a terminal, which another session's tty could be. */
const READ_ONLY_DEVICES = [`(literal "/dev/null")`, `(literal "/dev/zero")`, `(literal "/dev/dtracehelper")`, `(regex #"^/dev/fd/[0-9]+$")`]

/**
 * Builds a Seatbelt profile. The base is `(allow default)` so tools keep working; writes are then denied everywhere
 * except `writable`, reads are denied for `denyRead`, and network is denied when `network` is false. SBPL applies the
 * last matching rule, so the order below is load-bearing: allow-writes, then deny-writes for protected paths.
 */
export function buildProfile(input: ProfileInput): string {
  const lines = [
    "(version 1)",
    ";; Generated by molly-sandbox. Do not edit: it is rewritten per command.",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* ${(input.readOnly ? READ_ONLY_DEVICES : DEVICES).join(" ")})`,
  ]
  const writable = input.readOnly ? [] : dedupe(input.writable)
  if (writable.length > 0) lines.push(`(allow file-write* ${writable.map(subpath).join(" ")})`)
  if (input.homeDeny) {
    const home = canonical(input.homeDeny.dir)
    lines.push(`(deny file-write* (regex #"^${pathRegex(home)}/[.]") (regex #"^${pathRegex(home)}/Library(/|$)"))`)
    const reallow = dedupe(input.homeDeny.reallow)
    if (reallow.length > 0) lines.push(`(allow file-write* ${reallow.map(subpath).join(" ")})`)
  }
  const keep = input.readOnly ? undefined : input.keepOut
  if (keep) {
    const closed = dedupe(keep.deny)
    if (closed.length > 0) lines.push(`(deny file-write* ${closed.map(subpath).join(" ")})`)
    for (const body of keep.regex) {
      if (body.includes('"')) throw new Error(`Regular expression contains a quote: ${body}`)
      lines.push(`(deny file-write* (regex #"${body}"))`)
    }
    const reopened = dedupe(keep.reallow)
    if (reopened.length > 0 && (closed.length > 0 || keep.regex.length > 0)) lines.push(`(allow file-write* ${reopened.map(subpath).join(" ")})`)
  }
  const denyWrite = dedupe(input.denyWrite)
  if (denyWrite.length > 0)
    lines.push(`(deny file-write* ${denyWrite.map((item) => `${subpath(item)}`).join(" ")})`)
  for (const body of input.denyWriteRegex ?? []) {
    if (body.includes('"')) throw new Error(`Regular expression contains a quote: ${body}`)
    lines.push(`(deny file-write* (regex #"${body}"))`)
  }
  const denyNodes = dedupe(input.denyNodes ?? [])
  if (denyNodes.length > 0)
    lines.push(`(deny file-write* ${denyNodes.map((item) => `(literal ${quote(item)})`).join(" ")})`)
  const denyRead = dedupe(input.denyRead)
  for (const item of denyRead) lines.push(`(deny file-read* ${subpath(item)})`)
  if (!input.network) lines.push("(deny network*)")
  // Work started outside the profile is the person's to start (a card, an approved escape): never from inside it.
  lines.push(`(deny process-exec ${LAUNCHERS.map((item) => `(literal ${quote(item)})`).join(" ")})`)
  lines.push("(deny lsopen)", "(deny job-creation)")
  // The preferences daemon writes a program's plist for it, outside the profile (`CFPreferences`, `defaults`): not reachable from inside.
  // Verified: with only the file write denied, `defaults write` still lands; with this it fails. Tools that read preferences go on working.
  lines.push(`(deny mach-lookup (global-name "com.apple.cfprefsd.daemon") (global-name "com.apple.cfprefsd.agent"))`)
  for (const socket of dedupeSockets(input.denySockets ?? []))
    lines.push(`(deny network-outbound (remote unix-socket (subpath ${quote(socket)})))`)
  lines.push(...denyPortLines(input.denyPorts ?? []))
  // The keychain is reached through a Mach service, not through files, so the `~/Library/Keychains` read deny alone
  // doesn't stop `security find-generic-password`. TLS, git over https and codesign keep working without it.
  if (!input.allowKeychain)
    lines.push(
      `(deny mach-lookup (global-name "com.apple.SecurityServer") (global-name "com.apple.securityd") (global-name "com.apple.securityd.xpc"))`,
    )
  return lines.join("\n") + "\n"
}

/** A socket is often a symlink (`/var/run/docker.sock`), and the sandbox may see either name, so block both. A directory
 * entry blocks every socket below it. */
function dedupeSockets(items: readonly string[]): string[] {
  return [...new Set(items.flatMap((item) => [item, canonical(item)]))]
}

function dedupe(items: readonly string[]): string[] {
  return [...new Set(items.map((item) => canonical(item)))]
}

/**
 * The SBPL lines that stop connections to the server: any host on these ports, so a loopback name, `127.0.0.1`, `::1`
 * and the machine's own LAN address are all covered (an isolated server binds `0.0.0.0`). Other loopback ports, such as
 * a dev server of the project, are untouched.
 */
export function denyPortLines(ports: readonly number[]): string[] {
  return [...new Set(ports)]
    .filter((port) => Number.isInteger(port) && port > 0 && port < 65536)
    .sort((a, b) => a - b)
    .map((port) => `(deny network-outbound (remote tcp "*:${port}"))`)
}

