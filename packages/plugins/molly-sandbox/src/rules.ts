import path from "node:path"
import { globMatch } from "./config.js"
import { expandHome, isWithin } from "./paths.js"

export interface Verdict {
  readonly effect: "ask" | "deny"
  /** Stable rule id, written to the decision log. */
  readonly rule: string
  /** Short sentence shown to the model and the user. */
  readonly reason: string
}

export interface RuleEnv {
  home: string
  /** The session's worktree. */
  root: string
  /** Where the command runs: the tool's `workdir`, or `root`. */
  cwd: string
  tmpDirs: string[]
  /** Paths whose contents are secrets: reads and writes are denied. */
  credentialPaths: string[]
  /** Paths that make the sandbox or the harness itself: writes are denied. */
  protectedPaths: string[]
  prodHosts: string[]
  prodEffect: "ask" | "deny"
}

// ---------------------------------------------------------------------------------------------------------------
// Tokenizing. This is deliberately small: it is not a shell parser. It splits on unquoted command separators, strips
// quotes and keeps redirect operators as words, which is enough to see the verbs and path arguments the rules need.
// Anything cleverer (eval, command substitution that builds a path) shows up as an unresolvable word and is handled
// conservatively.
// ---------------------------------------------------------------------------------------------------------------

export interface Segment {
  words: string[]
  /** Targets of `>`, `>>`, `&>` and `>|` redirections. */
  redirects: string[]
}

export function segments(raw: string): Segment[] {
  const out: Segment[] = []
  let words: string[] = []
  let redirects: string[] = []
  let word = ""
  let has = false
  let quote: "'" | '"' | undefined
  let pendingRedirect = false
  const endWord = () => {
    if (!has) return
    if (pendingRedirect) redirects.push(word)
    else words.push(word)
    pendingRedirect = false
    word = ""
    has = false
  }
  const endSegment = () => {
    endWord()
    if (words.length > 0 || redirects.length > 0) out.push({ words, redirects })
    words = []
    redirects = []
    pendingRedirect = false
  }
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    if (quote) {
      if (c === quote) quote = undefined
      else if (c === "\\" && quote === '"' && i + 1 < raw.length) word += raw[++i]
      else word += c
      continue
    }
    if (c === "'" || c === '"') {
      quote = c
      has = true
    } else if (c === "\\" && i + 1 < raw.length) {
      word += raw[++i]
      has = true
    } else if (/\s/.test(c)) {
      if (c === "\n") endSegment()
      else endWord()
    } else if (c === ";" || c === "|" || c === "&" || c === "(" || c === ")" || c === "{" || c === "}") {
      if (c === "&" && raw[i + 1] === ">") {
        // `&>` redirects both streams; the next iteration sees the `>`.
        endWord()
        continue
      }
      if (c === "&" && raw[i - 1] === ">") continue
      endSegment()
      if ((c === "|" || c === "&") && raw[i + 1] === c) i++
    } else if (c === ">") {
      endWord()
      pendingRedirect = true
      while (raw[i + 1] === ">" || raw[i + 1] === "|") i++
    } else {
      word += c
      has = true
    }
  }
  endSegment()
  return out
}

const WRAPPERS = new Set(["sudo", "doas", "env", "command", "nice", "nohup", "time", "exec", "xargs", "builtin"])

/** The verb and its arguments with leading wrappers and `VAR=value` assignments dropped. */
function verb(words: string[]): { name: string; args: string[]; wrapped: string[] } {
  const wrapped: string[] = []
  let i = 0
  while (i < words.length) {
    const word = words[i]
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) i++
    else if (WRAPPERS.has(path.basename(word))) {
      wrapped.push(path.basename(word))
      i++
      while (i < words.length && words[i].startsWith("-") && words[i] !== "--") i++
    } else break
  }
  const name = path.basename(words[i] ?? "")
  return { name, args: words.slice(i + 1), wrapped }
}

// ---------------------------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------------------------

/** Resolves a word to an absolute path, or undefined when it depends on something unknown (`$VAR`, `$(…)`). */
export function resolveWord(word: string, env: Pick<RuleEnv, "home" | "cwd">): string | undefined {
  const expanded = expandHome(word, env.home)
  if (/[$`]/.test(expanded)) return undefined
  return path.resolve(env.cwd, expanded)
}

const covers = (list: string[], target: string) => list.some((entry) => isWithin(target, entry))

const CREDENTIAL_NAMES = /(^|\/)(id_(rsa|dsa|ecdsa|ed25519)(?!\.pub)|[^/]+\.(pem|p12|pfx|keystore)|\.netrc|\.pgpass)$/

function isCredential(target: string, env: RuleEnv) {
  return covers(env.credentialPaths, target) || CREDENTIAL_NAMES.test(target)
}

/** Dotfiles and dot-directories directly under home, `~/.config` and `~/Library` entries that launch things. */
function isHomeDotfile(target: string, env: RuleEnv) {
  if (!isWithin(target, env.home) || target === env.home) return false
  const first = path.relative(env.home, target).split(path.sep)[0]
  return first.startsWith(".") || first === "Library"
}

const WRITE_VERBS = new Set([
  "tee",
  "cp",
  "mv",
  "ln",
  "rm",
  "rmdir",
  "chmod",
  "chown",
  "chflags",
  "touch",
  "mkdir",
  "install",
  "dd",
  "truncate",
  "rsync",
  "unlink",
  "defaults",
])

function writesTo(segment: Segment, name: string, args: string[]): boolean {
  if (segment.redirects.length > 0) return true
  if (WRITE_VERBS.has(name)) return true
  if ((name === "sed" || name === "perl" || name === "ruby") && args.some((arg) => /^-[A-Za-z]*i/.test(arg))) return true
  if (name === "curl" && args.some((arg) => arg === "-o" || arg === "-O" || arg.startsWith("--output"))) return true
  if (name === "wget" && args.some((arg) => arg === "-O" || arg.startsWith("--output-document"))) return true
  return false
}

// ---------------------------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------------------------

const PROTECTED_BRANCH = /^(?:refs\/heads\/)?(main|master|dev|develop|trunk|release[\w./-]*|prod[\w./-]*)$/

const FETCHERS = "(?:curl|wget|fetch|http|https|xh|aria2c)"
const SHELLS = "(?:ba|z|da|k|c|tc|fi|a)?sh|python3?|perl|ruby|node|bun|deno|php|osascript"
const PIPE_TO_SHELL = new RegExp(
  `\\b${FETCHERS}\\b[^\\n;&]*\\|\\s*(?:sudo\\s+(?:-\\S+\\s+)*)?(?:env\\s+\\S+\\s+)?(?:\\S*/)?(?:${SHELLS})\\b`,
)
const PROCESS_SUBST = new RegExp(`\\b(?:${SHELLS})\\b[^\\n;&|]*<\\(\\s*${FETCHERS}\\b`)
const COMMAND_SUBST = new RegExp(`\\b(?:(?:${SHELLS})\\s+-c|eval|source|\\.)\\s+["']?\\$\\(\\s*${FETCHERS}\\b`)

export function curlPipeShell(raw: string): Verdict | undefined {
  if (PIPE_TO_SHELL.test(raw) || PROCESS_SUBST.test(raw) || COMMAND_SUBST.test(raw))
    return {
      effect: "deny",
      rule: "curl-pipe-shell",
      reason: "Downloading and running code in one step (curl | sh) is not allowed. Download the file, read it, then run it.",
    }
}

function removeRecursive(name: string, args: string[], env: RuleEnv): Verdict | undefined {
  let targets: string[]
  if (name === "rm") {
    const recursive = args.some((arg) => arg === "--recursive" || (/^-[A-Za-z]*[rR]/.test(arg) && !arg.startsWith("--")))
    if (!recursive) return
    targets = args.filter((arg) => arg !== "--" && !arg.startsWith("-"))
  } else if (name === "find" && args.includes("-delete")) {
    // `find <paths…> -delete`: the paths are the leading arguments before the first expression.
    const end = args.findIndex((arg) => arg.startsWith("-") || arg === "(" || arg === "!")
    targets = args.slice(0, end === -1 ? args.length : end)
  } else return
  for (const target of targets) {
    const resolved = resolveWord(target, env)
    if (resolved === undefined)
      return {
        effect: "ask",
        rule: "rm-unresolved",
        reason: `Recursive delete of "${target}": the path depends on a variable or substitution, so it can't be checked.`,
      }
    if (resolved === env.root || isWithin(env.root, resolved))
      return {
        effect: "deny",
        rule: "rm-worktree-root",
        reason: `Recursive delete of ${resolved} would remove the worktree or one of its parents.`,
      }
    const inside = isWithin(resolved, env.root)
    const insideTmp = env.tmpDirs.some((tmp) => isWithin(resolved, tmp) && resolved !== tmp)
    if (!inside && !insideTmp)
      return {
        effect: "deny",
        rule: "rm-outside-worktree",
        reason: `Recursive delete outside the worktree (${resolved}) is not allowed.`,
      }
  }
}

function forcePush(name: string, args: string[]): Verdict | undefined {
  if (name !== "git") return
  // Skip git's global options (and their values) to find the subcommand.
  let i = 0
  while (i < args.length && args[i].startsWith("-"))
    i += ["-C", "-c", "--git-dir", "--work-tree", "--namespace"].includes(args[i]) ? 2 : 1
  if (args[i] !== "push") return
  const rest = args.slice(i + 1)
  const refs = rest.filter((arg) => !arg.startsWith("-"))
  const hard = rest.some((arg) => arg === "--force" || arg === "--mirror" || /^-[A-Za-z]*f[A-Za-z]*$/.test(arg))
  const lease = rest.some((arg) => arg.startsWith("--force-with-lease") || arg === "--force-if-includes")
  const plus = refs.some((ref) => ref.startsWith("+"))
  const deleting = rest.some((arg) => arg === "--delete" || arg === "-d") || refs.some((ref) => ref.startsWith(":"))
  if (!hard && !lease && !plus && !deleting) return
  // The first positional is the remote, the rest are refspecs (`src:dst`, `+src:dst`, `:dst` to delete).
  if (refs.slice(1).some((ref) => PROTECTED_BRANCH.test(ref.replace(/^\+/, "").replace(/^[^:]*:/, ""))))
    return {
      effect: "deny",
      rule: "git-force-push-protected",
      reason: "Force-pushing or deleting a protected branch (main, master, dev, release*, prod*) is not allowed.",
    }
  return {
    effect: "ask",
    rule: "git-force-push",
    reason: "A forced or destructive git push rewrites remote history and needs approval.",
  }
}

const PUBLISH: ReadonlyArray<readonly [string[], string]> = [
  [["npm", "publish"], "npm publish"],
  [["pnpm", "publish"], "pnpm publish"],
  [["yarn", "publish"], "yarn publish"],
  [["yarn", "npm", "publish"], "yarn npm publish"],
  [["bun", "publish"], "bun publish"],
  [["cargo", "publish"], "cargo publish"],
  [["gem", "push"], "gem push"],
  [["twine", "upload"], "twine upload"],
  [["pub", "publish"], "pub publish"],
  [["dart", "pub", "publish"], "dart pub publish"],
  [["flutter", "pub", "publish"], "flutter pub publish"],
  [["docker", "push"], "docker push"],
  [["vsce", "publish"], "vsce publish"],
  [["ovsx", "publish"], "ovsx publish"],
  [["pod", "trunk", "push"], "pod trunk push"],
]

function publish(name: string, args: string[]): Verdict | undefined {
  const words = [name, ...args.filter((arg) => !arg.startsWith("-"))]
  const inline = name === "python" || name === "python3" ? ["twine", ...args.filter((arg) => !arg.startsWith("-") && arg !== "twine" && arg !== "-m")] : words
  for (const [pattern, label] of PUBLISH) {
    const hit = (list: string[]) => pattern.every((part, index) => list[index] === part)
    if (hit(words) || hit(inline) || (name === "npx" && args.includes("publish")))
      return { effect: "ask", rule: "package-publish", reason: `${label} publishes a package and needs approval.` }
  }
}

function danger(name: string, args: string[], wrapped: string[]): Verdict | undefined {
  if (name === "mkfs" || name.startsWith("mkfs.") || (name === "diskutil" && /^(erase|partition|zero|secure)/i.test(args[0] ?? "")))
    return { effect: "deny", rule: "disk-destroy", reason: `${name} destroys disk contents and is not allowed.` }
  if (name === "dd" && args.some((arg) => /^of=\/dev\//.test(arg)))
    return { effect: "deny", rule: "disk-destroy", reason: "dd to a device node is not allowed." }
  if (name === "security" && /^(find|dump|export|delete|add|import)-?/i.test(args[0] ?? "") )
    return { effect: "deny", rule: "keychain-access", reason: "Reading or changing the macOS keychain is not allowed." }
  if (name === "gh" && args[0] === "auth" && (args[1] === "token" || args[1] === "status" && args.includes("-t")))
    return { effect: "deny", rule: "credential-access", reason: "Printing a GitHub token is not allowed." }
  if (wrapped.includes("sudo") || wrapped.includes("doas"))
    return { effect: "ask", rule: "sudo", reason: "Commands run as root need approval." }
  if (name === "launchctl" || name === "crontab" || (name === "defaults" && args[0] === "write"))
    return { effect: "ask", rule: "persistence", reason: `${name} changes what runs on this machine later and needs approval.` }
}

function hostCandidates(word: string): string[] {
  return word
    .toLowerCase()
    .split(/[^a-z0-9.\-_*]+/)
    .flatMap((part) => (part.includes("@") ? part.split("@") : [part]))
    .map((part) => part.replace(/^\.+|\.+$/g, ""))
    .filter((part) => part.includes("."))
}

export function hostMatches(pattern: string, host: string): boolean {
  const p = pattern.toLowerCase()
  if (p.includes("*")) return globMatch(p, host)
  return host === p || host.endsWith(`.${p}`)
}

function prodHost(words: string[], env: RuleEnv): Verdict | undefined {
  if (env.prodHosts.length === 0) return
  for (const word of words) {
    for (const host of hostCandidates(word)) {
      const hit = env.prodHosts.find((pattern) => hostMatches(pattern, host))
      if (hit)
        return {
          effect: env.prodEffect,
          rule: "prod-host",
          reason: `${host} is on the production host list (${hit}); touching it needs approval.`,
        }
    }
  }
}

function pathRules(segment: Segment, name: string, args: string[], env: RuleEnv): Verdict | undefined {
  const writing = writesTo(segment, name, args)
  const candidates = [...segment.words.slice(1), ...segment.redirects]
  let ask: Verdict | undefined
  for (const word of candidates) {
    if (word.startsWith("-") && !word.includes("=")) continue
    const value = word.includes("=") && word.startsWith("-") ? word.slice(word.indexOf("=") + 1) : word.startsWith("of=") ? word.slice(3) : word
    const resolved = resolveWord(value, env)
    if (resolved === undefined) continue
    if (isCredential(resolved, env))
      return {
        effect: "deny",
        rule: "credential-file",
        reason: `${resolved} holds credentials; commands may not read or change it.`,
      }
    if (writing && covers(env.protectedPaths, resolved))
      return {
        effect: "deny",
        rule: "protected-config",
        reason: `${resolved} configures the sandbox or the harness; commands may not change it.`,
      }
    if (writing && isHomeDotfile(resolved, env) && !isWithin(resolved, env.root))
      ask ??= {
        effect: "ask",
        rule: "dotfile-write",
        reason: `Writing ${resolved} changes the user's configuration outside the worktree and needs approval.`,
      }
  }
  return ask
}

const order = { deny: 2, ask: 1 } as const

/** Deterministic classification of a shell command line. Returns the strictest verdict, or undefined for "no opinion". */
export function classifyShell(raw: string, env: RuleEnv): Verdict | undefined {
  const found: Verdict[] = []
  const push = (verdict: Verdict | undefined) => void (verdict && found.push(verdict))
  push(curlPipeShell(raw))
  const parsed = segments(raw)
  for (const segment of parsed) {
    if (segment.words.length === 0 && segment.redirects.length === 0) continue
    const { name, args, wrapped } = verb(segment.words)
    push(removeRecursive(name, args, env))
    push(forcePush(name, args))
    push(publish(name, args))
    push(danger(name, args, wrapped))
    push(pathRules(segment, name, args, env))
    push(prodHost([...segment.words, ...segment.redirects], env))
  }
  return found.sort((a, b) => order[b.effect] - order[a.effect])[0]
}

/** Classifies file paths named by an `edit` or `read` request. */
export function classifyPaths(action: string, resources: readonly string[], env: RuleEnv): Verdict | undefined {
  for (const resource of resources) {
    const resolved = resolveWord(resource, env)
    if (resolved === undefined) continue
    if (isCredential(resolved, env))
      return { effect: "deny", rule: "credential-file", reason: `${resolved} holds credentials; it may not be read or changed.` }
    if (action === "edit" && covers(env.protectedPaths, resolved))
      return {
        effect: "deny",
        rule: "protected-config",
        reason: `${resolved} configures the sandbox or the harness; it may not be changed.`,
      }
    if (action === "edit" && isHomeDotfile(resolved, env) && !isWithin(resolved, env.root))
      return {
        effect: "ask",
        rule: "dotfile-write",
        reason: `Writing ${resolved} changes the user's configuration outside the worktree and needs approval.`,
      }
  }
}

export function classifyHosts(resources: readonly string[], env: RuleEnv): Verdict | undefined {
  return prodHost([...resources], env)
}

const GRAY =
  /\beval\b|base64\s+(?:-d|--decode)|\bpython3?\s+-c\b|\bnode\s+(?:-e|--eval)\b|\bperl\s+-e\b|\bruby\s+-e\b|\bosascript\b|\bxargs\b[^|;&]*\b(?:rm|sh|bash|zsh)\b|\bnc\b|\bncat\b|\bsocat\b|\bscp\b|\bsftp\b|\bssh\b|\bopen\s+-a\b|\bchmod\s+\+x\b/

/** Commands the rules have no opinion on but that deserve a second look from the classifier model. */
export function isGray(raw: string): boolean {
  return GRAY.test(raw)
}
