import { lstatSync, readlinkSync } from "node:fs"
import path from "node:path"
import { globMatch } from "./config.js"
import { canonical, expandHome, isWithin } from "./paths.js"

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
  /** The extra folders of a session whose project has some (see `session-folders.ts`): writable like the worktree. */
  extraRoots?: string[]
  /** Where the command runs: the tool's `workdir`, or `root`. `undefined` once a `cd` made it unknowable. */
  cwd: string | undefined
  tmpDirs: string[]
  /** Paths whose contents are secrets: reads and writes are denied. */
  credentialPaths: string[]
  /** Paths that make the sandbox or the harness itself: writes are denied. */
  protectedPaths: string[]
  /** Folders a sub-session keeps out of in every mode (its parent's), except `keepIn`, its own roots inside them. */
  keepOut?: string[]
  keepIn?: string[]
  /** Project configuration the agent can edit but that loads code outside the sandbox later: `edit` asks. */
  projectConfig: string[]
  prodHosts: string[]
  prodEffect: "ask" | "deny"
  /** The person let commands use the macOS keychain (Settings → Security): `security` may look things up in it. */
  allowKeychain?: boolean
  /** The branch checked out in a folder, when the caller can tell (a `git push` with no branch named pushes it). */
  currentBranch?: (cwd: string | undefined) => string | undefined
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
  /** The current word had a quote in it: a quoted `"2"` before `>` is an argument, not a stream number. */
  let quoted = false
  let quote: "'" | '"' | undefined
  let pendingRedirect = false
  const endWord = () => {
    if (!has) return
    if (pendingRedirect) redirects.push(word)
    else words.push(word)
    pendingRedirect = false
    word = ""
    has = false
    quoted = false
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
      quoted = true
    } else if (c === "\\" && i + 1 < raw.length) {
      word += raw[++i]
      has = true
      quoted = true
    } else if (/\s/.test(c)) {
      if (c === "\n") endSegment()
      else endWord()
    } else if (c === ";" || c === "|" || c === "&" || c === "(" || c === ")") {
      if (c === "&" && raw[i + 1] === ">") {
        // `&>` redirects both streams; the next iteration sees the `>`.
        endWord()
        continue
      }
      if (c === "&" && raw[i - 1] === ">") {
        // `>&2`, `2>&1`, `>&-`: a stream copied or closed, no file. `>& file` (a name) sends both streams to that file.
        const dup = /^(\d+|-)(?=$|[\s;|&()<>])/.exec(raw.slice(i + 1))
        if (dup) {
          i += dup[0].length
          pendingRedirect = false
        }
        continue
      }
      endSegment()
      if ((c === "|" || c === "&") && raw[i + 1] === c) i++
    } else if (c === "<") {
      // `< path` and `<path` read a file: the path is an ordinary word. `<(…)` is a process substitution.
      endWord()
      while (raw[i + 1] === "<") i++
    } else if (c === ">") {
      // `2>file`: digits right before `>` name the stream, they are not an argument (`2 > f` and `"2">f` are).
      if (has && !quoted && !pendingRedirect && /^\d+$/.test(word)) {
        word = ""
        has = false
      }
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

const WRAPPERS = new Set(["sudo", "doas", "env", "command", "nice", "nohup", "time", "exec", "xargs", "builtin", "timeout", "caffeinate"])

/** Options of a wrapper that take a value, which must not be mistaken for the command that follows. */
const WRAPPER_VALUE_FLAGS: Record<string, readonly string[]> = {
  xargs: ["-n", "-I", "-P", "-L", "-s", "-E", "-d", "-a", "-R", "-S"],
  nice: ["-n"],
  sudo: ["-u", "-g", "-C", "-h", "-p", "-r", "-t", "-U", "-D", "-T"],
  doas: ["-u", "-C"],
  env: ["-u", "-C", "-S"],
  timeout: ["-s", "-k"],
  time: ["-f", "-o"],
  caffeinate: ["-t", "-w"],
}

/** Shell keywords that can precede a command on the same segment: `then rm -rf x`, `do rm …`, `{ rm …`, `! rm …`. */
const RESERVED = new Set(["if", "then", "else", "elif", "fi", "for", "while", "until", "do", "done", "case", "esac", "!", "time", "function", "select", "{", "}"])

/** The verb and its arguments with leading wrappers, keywords and `VAR=value` assignments dropped. */
function verb(words: string[]): { name: string; args: string[]; wrapped: string[] } {
  const wrapped: string[] = []
  let i = 0
  while (i < words.length) {
    const word = words[i]
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(word)) i++
    else if (RESERVED.has(word) && !WRAPPERS.has(word)) i++
    else if (WRAPPERS.has(path.basename(word))) {
      const wrapper = path.basename(word)
      wrapped.push(wrapper)
      i++
      while (i < words.length && words[i].startsWith("-") && words[i] !== "--") {
        const flag = words[i]
        i++
        if (WRAPPER_VALUE_FLAGS[wrapper]?.includes(flag)) i++
      }
      // `timeout 5 cmd`: the duration is positional.
      if (wrapper === "timeout" && i < words.length) i++
    } else break
  }
  const name = path.basename(words[i] ?? "")
  return { name, args: words.slice(i + 1), wrapped }
}

// ---------------------------------------------------------------------------------------------------------------
// Paths
// ---------------------------------------------------------------------------------------------------------------

/** Resolves a word to an absolute path, or undefined when it depends on something unknown (`$VAR`, `$(…)`). */
export function resolveWord(word: string, env: { home: string; cwd: string | undefined }): string | undefined {
  const expanded = expandHome(word, env.home)
  if (/[$`]/.test(expanded)) return undefined
  if (env.cwd === undefined) return path.isAbsolute(expanded) ? path.resolve(expanded) : undefined
  return path.resolve(env.cwd, expanded)
}

/** A shell word made absolute but not normalized (see `rawPath`); undefined where `resolveWord` gives up. */
function rawWord(word: string, env: { home: string; cwd: string | undefined }): string | undefined {
  const expanded = expandHome(word, env.home)
  if (/[$`]/.test(expanded)) return undefined
  if (path.isAbsolute(expanded)) return expanded
  return env.cwd === undefined ? undefined : `${env.cwd}${path.sep}${expanded}`
}

/** The path a file tool names, made absolute but not normalized: a `..` after a symlink is for the kernel to apply. */
function rawPath(resource: string, env: { home: string; cwd?: string; root: string }): string {
  const expanded = resource === "~" || resource.startsWith("~/") ? path.join(env.home, resource.slice(1)) : resource
  return path.isAbsolute(expanded) ? expanded : `${env.cwd ?? env.root}${path.sep}${expanded}`
}

/**
 * A path a file tool names. It is a literal path, not a shell word: `$` and backticks are ordinary characters of a file
 * name (`k$` can be a symlink to `~/.ssh/id_rsa`), so nothing here may skip a path for containing them.
 */
export function resolveLiteral(resource: string, env: { home: string; cwd: string | undefined }): string {
  const expanded = resource === "~" || resource.startsWith("~/") ? path.join(env.home, resource.slice(1)) : resource
  return path.resolve(env.cwd ?? env.home, expanded)
}

/**
 * Whether a path is one the session is held out of: a protected one, or one in a folder it keeps out of and not in its own.
 * Each form of the path is judged on its own (the name as typed, its real path, and where a link at its end leads, a dangling one
 * too): the exception of "its own folder" must hold for the same form that is in the closed folder. A name inside the child's own
 * worktree (`<child>/lnk/a.txt`) whose real path is the parent's (`P/a.txt`) is the parent's file.
 */
function isProtected(env: RuleEnv, target: string, raw?: string): boolean {
  if (coversTyped(env.protectedPaths, target, raw)) return true
  if (!env.keepOut?.length) return false
  const chain = linkChain(target)
  // `raw` is the path as typed, its `..` not yet folded away: after a link `a/..` is the link target's parent, not the parent of `a`.
  const forms = [target, canonical(target), through(target), ...(raw === undefined ? [] : [through(raw)]), ...chain.paths, ...chain.paths.map(canonical)]
  const closed = env.keepOut.flatMap((entry) => [entry, canonical(entry)])
  const own = (env.keepIn ?? []).flatMap((entry) => [entry, canonical(entry)])
  return forms.some((form) => closed.some((item) => isWithin(form, item)) && !own.some((item) => isWithin(form, item)))
}

/**
 * Where a write to `target` would land if every link on the way is followed by its text (`readlink`), a dangling one too: a link to
 * a directory that does not exist yet (`<child>/dir -> P/newdir`) still names `P/newdir/new.txt`, which `canonical` cannot see because
 * it stops at the first component that does not resolve. `..` is applied to the place reached so far, as the kernel does, never to
 * the text before it: `a/../x` with `a -> P/deep` is `P/x`. An absolute link text restarts at the root, a relative one continues from
 * the link's directory. With `followLast` false the last component is kept as a name, whatever it is. A path that loops through too
 * many links stays as it was.
 */
function through(target: string, followLast = true): string {
  const queue = (path.isAbsolute(target) ? target : path.sep + target).split(path.sep).filter(Boolean)
  let current: string = path.sep
  let budget = 40
  while (queue.length > 0) {
    const name = queue.shift()!
    if (name === ".") continue
    if (name === "..") {
      current = path.dirname(current)
      continue
    }
    const next = path.join(current, name)
    let destination: string | undefined
    if (queue.length > 0 || followLast) {
      try {
        if (lstatSync(next).isSymbolicLink()) destination = readlinkSync(next)
      } catch {
        // Nothing there (or unreadable): the rest of the path is taken as written.
      }
    }
    if (destination === undefined) {
      current = next
      continue
    }
    if (--budget < 0) return path.join(path.sep, ...target.split(path.sep).filter((part) => part !== "" && part !== "." && part !== ".."))
    if (path.isAbsolute(destination)) current = path.sep
    queue.unshift(...destination.split(path.sep).filter(Boolean))
  }
  return current
}

function covers(list: string[], target: string): boolean {
  const targets = [target, canonical(target)]
  return list.some((entry) => {
    const entries = [entry, canonical(entry)]
    return targets.some((candidate) => entries.some((item) => isWithin(candidate, item)))
  })
}

// Files whose name says they are credentials, wherever they are: private keys and password files by name, and key containers by extension.
// The names stay denied in every mode. The extensions (`KEY_MATERIAL`) are a different matter inside the session's own folders, where a
// project generates and uses them (a test certificate, a keystore): see `keyMaterialInOwnFolders`.
/**
 * `covers`, for the path as typed too: after a link `d/..` is the link target's parent, so the folded path (`resolved`) can be a place no list
 * names while the kernel opens one a list does. `raw` is the path as typed, made absolute and not folded (`rawPath`, `rawWord`).
 */
function coversTyped(list: string[], target: string, raw?: string): boolean {
  return covers(list, target) || (raw !== undefined && covers(list, through(raw)))
}

/** The places a path as typed can name: itself and where its links and `..` lead (see `coversTyped`). */
const typedForms = (raw?: string): string[] => (raw === undefined ? [] : [through(raw), canonical(through(raw))])

const HARD_CREDENTIAL_NAMES = /(^|\/)(id_(rsa|dsa|ecdsa|ed25519)(?!\.pub)|\.netrc|\.pgpass)$/i
const KEY_MATERIAL = /(^|\/)[^/]+\.(pem|p12|pfx|keystore)$/i

function isCredential(target: string, env: RuleEnv) {
  const real = canonical(target)
  return covers(env.credentialPaths, target) || HARD_CREDENTIAL_NAMES.test(target) || HARD_CREDENTIAL_NAMES.test(real) || KEY_MATERIAL.test(target) || KEY_MATERIAL.test(real)
}

/**
 * A key container (`.pem`, `.p12`, `.pfx`, `.keystore`) that sits in the session's own folders, and nowhere else: every place the path
 * can land (itself, its real path, each link of its chain) is inside the worktree or an extra folder, and none is a credential location.
 * Such a file is a question (the mode answers it), not a refusal: the project made it or owns it. A `.pem` outside those folders, or a link
 * that leads out of them or to a credential location, is not covered: `isCredential` stays a deny.
 */
function keyMaterialInOwnFolders(target: string, env: RuleEnv, raw?: string): boolean {
  if (HARD_CREDENTIAL_NAMES.test(target) || HARD_CREDENTIAL_NAMES.test(canonical(target))) return false
  // A session whose folder is the home directory, a parent of it or `/` has no folder of its own to speak of: everything the user has is
  // "inside" it. Those roots do not count, whatever else the session has.
  const home = canonical(env.home)
  const roots = worktrees(env).filter((root) => !isWithin(home, root) && root !== path.parse(root).root)
  if (roots.length === 0) return false
  const chain = linkChain(target)
  if (chain.unresolved) return false
  // `raw` is the path as typed, its `..` not yet folded away: after a link `d/..` is the link target's parent, not the parent of `d`.
  const typed = raw === undefined ? [] : [through(raw), canonical(through(raw))]
  const landing = [target, canonical(target), through(target), canonical(through(target)), ...typed, ...chain.paths, ...chain.paths.map(canonical)]
  if (!landing.some((form) => KEY_MATERIAL.test(form))) return false
  return landing.every((form) => roots.some((root) => isWithin(form, root)) && !covers(env.credentialPaths, form) && !HARD_CREDENTIAL_NAMES.test(form))
}

const keyMaterialAsk = (resolved: string): Verdict => ({
  effect: "ask",
  rule: "key-material",
  reason: `${resolved} is a key or certificate file inside the session's folders; reading or writing it needs approval.`,
})

/** Dotfiles and dot-directories directly under home, `~/.config` and `~/Library` entries that launch things. */
function isHomeDotfile(target: string, env: RuleEnv) {
  for (const candidate of [target, canonical(target)]) {
    for (const home of [env.home, canonical(env.home)]) {
      if (!isWithin(candidate, home) || candidate === home) continue
      const first = path.relative(home, candidate).split(path.sep)[0]
      if (first.startsWith(".") || first === "Library") return true
    }
  }
  return false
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
])

/** `defaults` subcommands that change a preferences file or write one (`export <domain> <path>`); `read`, `domains`, `find` only read. */
const DEFAULTS_WRITES = /^-?(write|delete|import|rename|export)$/

/**
 * Whether `defaults` writes: judged by its subcommand, the first argument that is not an option (`-currentHost`, `-host <name>`),
 * so a domain or key that happens to be called `delete` (`defaults read com.x delete`) is not one.
 */
function defaultsWrites(args: readonly string[]): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (DEFAULTS_WRITES.test(arg)) return true
    if (arg === "-host") i++
    else if (!arg.startsWith("-")) return false
  }
  return false
}

/** `plutil` writes in place (`-convert`, `-replace`, `-insert`, `-remove`, `-create`) or to `-o <file>` (`-o -` is stdout). */
function plutilWrites(args: readonly string[]): boolean {
  return args.some((arg, i) => /^-(convert|replace|insert|remove|create)$/.test(arg) || (arg === "-o" && args[i + 1] !== undefined && args[i + 1] !== "-"))
}

/**
 * Whether the command itself writes to the paths among its arguments. A redirect is not judged here: it writes to its own
 * target only (see `pathRules`), so `ls ~/Library 2>/dev/null` reads `~/Library` and writes nothing.
 */
function verbWrites(name: string, args: string[]): boolean {
  if (WRITE_VERBS.has(name)) return true
  if (name === "defaults") return defaultsWrites(args)
  // Writers that are not plain write verbs: `plutil` (in place or `-o <file>`) and `ditto` (a copy).
  if (name === "plutil") return plutilWrites(args)
  if (name === "ditto" || (name === "xattr" && args.some((arg) => /^-[a-z]*[wdc]/.test(arg)))) return true
  if ((name === "sed" || name === "perl" || name === "ruby") && args.some((arg) => /^-[A-Za-z]*i/.test(arg))) return true
  if (name === "curl" && args.some((arg) => arg === "-o" || arg === "-O" || arg.startsWith("--output"))) return true
  if (name === "wget" && args.some((arg) => arg === "-O" || arg.startsWith("--output-document"))) return true
  return false
}

// ---------------------------------------------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------------------------------------------

// What a plain `git push <remote> <name>` is judged against: the named branches, and release/prod ones by their usual shapes
// (`release/1.2`, `release-1.2`, `production`), not any name that starts with the same letters (`release-notes`, `product-search`).
const PLAIN_PROTECTED = /^(?:refs\/heads\/)?(main|master|dev|develop|trunk|release(?:[/-]\d[\w.-]*)?|prod(?:uction)?)$/

const PROTECTED_BRANCH = /^(?:refs\/heads\/)?(main|master|dev|develop|trunk|release[\w./-]*|prod[\w./-]*)$/

const FETCHERS = "(?:curl|wget|fetch|http|https|xh|aria2c)"
const SHELLS = "(?:ba|z|da|k|c|tc|fi|a)?sh|python3?|perl|ruby|node|bun|deno|php|osascript"
const PIPE_TO_SHELL = new RegExp(
  `\\b${FETCHERS}\\b[^\\n;&]*\\|\\s*(?:sudo\\s+(?:-\\S+\\s+)*)?(?:env\\s+(?:-\\S+\\s+|\\S+=\\S+\\s+)*)?(?:\\S*/)?(?:${SHELLS})\\b`,
)
const PROCESS_SUBST = new RegExp(`(?:\\b(?:${SHELLS})\\b[^\\n;&|]*|\\b(?:source|\\.)\\s+)<\\(\\s*${FETCHERS}\\b`)
const COMMAND_SUBST = new RegExp(`\\b(?:(?:${SHELLS})\\s+-c|eval|source|\\.)\\s+["']?\\$\\(\\s*${FETCHERS}\\b`)

export function curlPipeShell(raw: string): Verdict | undefined {
  if (PIPE_TO_SHELL.test(raw) || PROCESS_SUBST.test(raw) || COMMAND_SUBST.test(raw))
    return {
      effect: "deny",
      rule: "curl-pipe-shell",
      reason: "Downloading and running code in one step (curl | sh) is not allowed. Download the file, read it, then run it.",
    }
}

/**
 * A command that names the RPC which sets a session's permission mode. **A text heuristic, not a boundary**: what keeps an
 * agent from the server's API is the launch secret, the sandbox's port rule and Code Mode's route allowlist
 * (docs/molly/security-boundary.md); this turns a plain attempt into a refusal with a reason, in every permission mode.
 */
export function reachesPermissionModeApi(raw: string): boolean {
  const texts = [raw]
  try {
    texts.push(decodeURIComponent(raw))
  } catch {}
  return texts.some((text) => {
    const plain = text.replace(/\\\r?\n/g, " ").replace(/["'`\\]/g, " ").replace(/\/{2,}/g, "/").toLowerCase()
    return (
      /\/api\/rpc\/molly\.sandbox\/(setpermissionmode|permissionmode)/.test(plain) ||
      (/\bopencode\b/.test(plain) && /\brpc\.call\b/.test(plain) && plain.includes("molly.sandbox"))
    )
  })
}

function permissionModeApi(raw: string): Verdict | undefined {
  if (reachesPermissionModeApi(raw))
    return {
      effect: "deny",
      rule: "permission-mode-api",
      reason: "The permission mode is changed by the user in the app, not through the API by an agent.",
    }
}

const GLOB = /[*?[]/

function isRecursiveRm(args: string[]) {
  return args.some((arg) => arg === "--recursive" || (/^-[A-Za-z]*[rR]/.test(arg) && !arg.startsWith("--")))
}

/** The session's worktree and its extra folders, as real paths. */
const worktrees = (env: RuleEnv) => [env.root, ...(env.extraRoots ?? [])].map(canonical)

/** Judges one delete target. `target` is a word as typed; `where` says what the targets are, for the message. */
function judgeDelete(target: string, env: RuleEnv, allowRoot = false): Verdict | undefined {
  const resolved = resolveWord(target, env)
  if (resolved === undefined) {
    // `/Users/x/$d`: the variable part is unknown but the directory before it is not.
    const literal = expandHome(target, env.home).split(/[$`]/)[0]
    const dir = literal.slice(0, literal.lastIndexOf("/") + 1)
    if (path.isAbsolute(dir) && dir.length > 1) {
      const real = canonical(dir)
      const tmp = env.tmpDirs.map(canonical)
      if (!worktrees(env).some((root) => isWithin(real, root)) && !tmp.some((item) => isWithin(real, item) && real !== item))
        return {
          effect: "deny",
          rule: "rm-outside-worktree",
          reason: `Recursive delete outside the worktree (${dir}…) is not allowed.`,
        }
    }
    return {
      effect: "ask",
      rule: "rm-unresolved",
      reason: `Recursive delete of "${target}": the path depends on a variable, a substitution or a directory change, so it can't be checked.`,
    }
  }
  // Compare real paths: `/tmp` is `/private/tmp`, and a symlink in the worktree can point anywhere. `rm` removes a
  // symlink itself (`rm -rf node_modules` when that is a link into a shared cache), unless the path ends in a slash.
  const real = /[\\/]$/.test(target) ? canonical(resolved) : path.join(canonical(path.dirname(resolved)), path.basename(resolved))
  const roots = worktrees(env)
  if (!allowRoot && roots.some((root) => real === root || isWithin(root, real)))
    return {
      effect: "deny",
      rule: "rm-worktree-root",
      reason: `Recursive delete of ${resolved} would remove the worktree or one of its parents.`,
    }
  if (roots.some((root) => isWithin(real, root))) return
  const tmp = env.tmpDirs.map(canonical)
  // `rm -rf /tmp/*` clears every other process's scratch files too.
  if (GLOB.test(path.basename(real)) && tmp.includes(path.dirname(real)))
    return {
      effect: "deny",
      rule: "rm-tmp-root",
      reason: `Recursive delete of everything in ${path.dirname(real)} is not allowed.`,
    }
  if (tmp.some((dir) => isWithin(real, dir) && real !== dir)) return
  return {
    effect: "deny",
    rule: "rm-outside-worktree",
    reason: `Recursive delete outside the worktree (${resolved}) is not allowed.`,
  }
}

function removeRecursive(name: string, args: string[], wrapped: string[], env: RuleEnv): Verdict | undefined {
  if (name === "rm") {
    if (!isRecursiveRm(args)) return
    const targets = args.filter((arg) => arg !== "--" && !arg.startsWith("-"))
    // `xargs rm -rf` takes its targets from stdin: there is nothing to check them against.
    if (targets.length === 0 && wrapped.includes("xargs"))
      return {
        effect: "ask",
        rule: "rm-unresolved",
        reason: "xargs rm -rf deletes whatever is piped to it, so the targets can't be checked.",
      }
    for (const target of targets) {
      const verdict = judgeDelete(target, env)
      if (verdict) return verdict
    }
    return
  }
  if (name === "find") {
    const exec = args.findIndex((arg) => arg === "-exec" || arg === "-execdir" || arg === "-ok")
    const deletes = args.includes("-delete") || (exec !== -1 && path.basename(args[exec + 1] ?? "") === "rm")
    if (!deletes) return
    // `find <paths…> <expression>`: the paths are the leading arguments before the first expression.
    const end = args.findIndex((arg) => arg.startsWith("-") || arg === "(" || arg === "!")
    const targets = args.slice(0, end === -1 ? args.length : end)
    // `find .` with a filter is how files in the worktree are normally cleaned up, so the root itself is allowed here.
    for (const target of targets.length > 0 ? targets : ["."]) {
      const verdict = judgeDelete(target, env, true)
      if (verdict) return verdict
    }
  }
}

function forcePush(name: string, args: string[], env: RuleEnv): Verdict | undefined {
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
  if (!hard && !lease && !plus && !deleting) {
    // A plain push that names a protected branch (`git push origin main`, `HEAD:main`) publishes to it: the user's decision.
    // A push that names none (`git push`) pushes the branch that is checked out, which this cannot see.
    const named = refs.slice(1)

    if (named.some((ref) => PLAIN_PROTECTED.test(ref.replace(/^[^:]*:/, ""))))
      return { effect: "ask", rule: "git-push-protected", reason: "Pushing to a protected branch (main, master, dev, release*, prod*) needs approval." }

    // `git push`, `git push origin` and `git push origin HEAD` push the branch that is checked out: protected is protected.
    if (named.every((ref) => ref === "HEAD" || ref === "@")) {
      const current = env.currentBranch?.(env.cwd)

      if (current && PLAIN_PROTECTED.test(current))
        return { effect: "ask", rule: "git-push-protected", reason: `This pushes ${current}, a protected branch, and needs approval.` }
    }

    return
  }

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

/** Flags of gh and glab that take a value, so the value is not mistaken for the subcommand. */
const VALUE_FLAGS = new Set(["-R", "--repo", "--hostname", "-B", "--base", "-H", "--head", "-F", "--field", "-f", "--raw-field", "-X", "--method", "--jq", "-q", "-t", "--template"])

/** The words of a gh/glab command line that are not flags or the values of flags: `pr --repo o/r merge 5` is `pr merge 5`. */
function positionals(args: string[]): string[] {
  const words: string[] = []

  for (let index = 0; index < args.length; index++) {
    const arg = args[index]

    if (arg === "--") {
      words.push(...args.slice(index + 1))
      break
    }

    if (arg.startsWith("-")) {
      if (VALUE_FLAGS.has(arg)) index++
      continue
    }

    words.push(arg)
  }

  return words
}

const FIELD_FLAGS = new Set(["-f", "-F", "--field", "--raw-field"])

/** Whether the body of an API call is hidden from this text: read from a file or from a variable (`-f query=@q.graphql`, `--input -`, `$QUERY`). */
function opaqueBody(args: string[]): boolean {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]

    if (arg === "--input" || arg.startsWith("--input=")) return true
    const value = FIELD_FLAGS.has(arg) ? args[index + 1] : /^--(?:raw-)?field=/.test(arg) ? arg.slice(arg.indexOf("=") + 1) : undefined

    if (value !== undefined && /(?:^|=)[@$]|\$\(|`/.test(value)) return true
  }

  return false
}

/** The HTTP method of a `gh api` / `glab api` call: the flag, else POST when fields are sent, else GET. */
function apiMethod(args: string[]): string {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]

    if (arg === "-X" || arg === "--method") return (args[index + 1] ?? "GET").toUpperCase()

    if (arg.startsWith("--method=")) return arg.slice(9).toUpperCase()
  }

  return args.some((arg) => FIELD_FLAGS.has(arg) || /^--(?:raw-)?field=/.test(arg) || arg === "--input") ? "POST" : "GET"
}

/**
 * `gh pr merge`, `glab mr merge|accept`, and the API calls that do the same, flags anywhere: a merge or rebase endpoint, the
 * repository's `merges` endpoint and a write to a protected branch's ref (`git/refs/heads/main`), GraphQL merge mutations, and any
 * call whose body is read from a file or a variable (this text cannot tell what it does). An alias can hide any of them, so
 * defining one asks too. This is a text check, not a boundary: a program that builds the call at run time is not seen.
 */
function mergesPullRequest(name: string, args: string[]): boolean {
  if (name !== "gh" && name !== "glab") return false
  const words = positionals(args)

  if (name === "gh" && words[0] === "pr" && words[1] === "merge") return true

  if (name === "glab" && (words[0] === "mr" || words[0] === "merge-request") && (words[1] === "merge" || words[1] === "accept")) return true

  if (words[0] === "alias" && (words[1] === "set" || words[1] === "import")) return true

  if (words[0] !== "api") return false

  if (opaqueBody(args)) return true

  const write = apiMethod(args) !== "GET"

  return args.some(
    (arg) =>
      /\/(pulls|merge_requests)\/[^/\s]+\/(merge|rebase)\b|mergePullRequest|enablePullRequestAutoMerge|enqueuePullRequest|mergeMergeRequest/i.test(arg) ||
      (write && (/\/merges\/?$/.test(arg) || /\/git\/refs\/heads\/(?:main|master|dev|develop|trunk|release[\w./-]*|prod[\w./-]*)\/?$/.test(arg))),
  )
}

/** `launchctl` subcommands that only print what is loaded. (The profile denies running `launchctl` anyway; this is the question.) */
const LAUNCHCTL_READS = new Set(["list", "print", "print-cache", "print-disabled", "blame", "version", "help", "managerpid", "manageruid", "managername", "error", "hostinfo", "resolveport"])

/** `security` subcommands that only name what is in the keychain (they print no secret). */
const KEYCHAIN_LOOKUPS = new Set(["find-identity", "find-certificate", "find-key"])

/** The subcommand of a `security` call after its global flags (`-q`, `-v`, `-p <prompt>`); `-i` (commands read from stdin) is the verb itself. */
function securityVerb(args: string[]): string | undefined {
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === "-i") return arg
    if (arg === "-p") index++
    else if (!arg.startsWith("-")) return arg
  }
}

function danger(name: string, args: string[], wrapped: string[], env: RuleEnv): Verdict | undefined {
  if (name === "mkfs" || name.startsWith("mkfs.") || (name === "diskutil" && /^(erase|partition|zero|secure)/i.test(args[0] ?? "")))
    return { effect: "deny", rule: "disk-destroy", reason: `${name} destroys disk contents and is not allowed.` }
  if (name === "dd" && args.some((arg) => /^of=\/dev\//.test(arg)))
    return { effect: "deny", rule: "disk-destroy", reason: "dd to a device node is not allowed." }
  const keychainVerb = name.toLowerCase() === "security" ? securityVerb(args) : undefined
  if (keychainVerb !== undefined && /^(find|dump|export|delete|add|import)-?|^-i$/i.test(keychainVerb)) {
    // With the keychain setting on, a lookup of signing identities, certificates and keys (what Xcode needs) is what the person allowed.
    // Passwords (`find-generic-password`), dumping, exporting and changing the keychain still ask.
    if (env.allowKeychain && KEYCHAIN_LOOKUPS.has(keychainVerb.toLowerCase())) return
    return env.allowKeychain
      ? { effect: "ask", rule: "keychain-access", reason: "Dumping, exporting or changing the macOS keychain needs approval." }
      : { effect: "deny", rule: "keychain-access", reason: "Reading or changing the macOS keychain is not allowed." }
  }
  if (name === "gh" && args[0] === "auth" && (args[1] === "token" || args[1] === "status" && args.includes("-t")))
    return { effect: "deny", rule: "credential-access", reason: "Printing a GitHub token is not allowed." }
  // Merging a pull request puts the work on the base branch for everyone: the user's decision, in the app's Merge button
  // or as an answer in the chat, whatever the allow rules say. Auto-merge and an administrator's merge are the same act.
  if (mergesPullRequest(name, args))
    return { effect: "ask", rule: "merge-pr", reason: "Merging a pull request is the user's decision and needs approval." }
  if (wrapped.includes("sudo") || wrapped.includes("doas"))
    return { effect: "ask", rule: "sudo", reason: "Commands run as root need approval." }
  if (name === "open" && args.some((arg) => arg === "-a" || arg === "-b" || arg === "-n" || /\.(app|command|terminal|workflow)\/?$/i.test(arg)))
    return { effect: "ask", rule: "launch-app", reason: "Launching an app runs code outside the sandbox and needs approval." }
  if (name === "osascript" || name === "shortcuts")
    return { effect: "ask", rule: "launch-app", reason: `${name} can drive other apps outside the sandbox and needs approval.` }
  if (
    (name === "launchctl" && !LAUNCHCTL_READS.has(args[0] ?? "")) ||
    (name === "crontab" && !(args.length === 1 && args[0] === "-l")) ||
    name === "at" ||
    name === "batch" ||
    (name === "defaults" && defaultsWrites(args))
  )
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

/** Redirect targets that are not files: the null device and the process's own streams. */
const STREAM_TARGET = /^\/dev\/(null|stdout|stderr|tty|fd\/\d+)$/

function pathRules(segment: Segment, name: string, args: string[], env: RuleEnv): Verdict | undefined {
  const verbWriting = verbWrites(name, args)
  const candidates = [
    ...segment.words.slice(1).map((word) => ({ word, writing: verbWriting })),
    ...segment.redirects.map((word) => ({ word, writing: !STREAM_TARGET.test(word) })),
  ]
  let ask: Verdict | undefined
  // A key file in the session's own folders: asked about last, so a stronger question about the same command (code that loads later) wins.
  let keyAsk: Verdict | undefined
  for (const { word, writing } of candidates) {
    if (word.startsWith("-") && !word.includes("=")) continue
    const value = word.includes("=") && word.startsWith("-") ? word.slice(word.indexOf("=") + 1) : word.startsWith("of=") ? word.slice(3) : word
    const resolved = resolveWord(value, env)
    if (resolved === undefined) continue
    const raw = rawWord(value, env)
    if (isCredential(resolved, env)) {
      if (!keyMaterialInOwnFolders(resolved, env, raw))
        return {
          effect: "deny",
          rule: "credential-file",
          reason: `${resolved} holds credentials; commands may not read or change it.`,
        }
      keyAsk ??= keyMaterialAsk(resolved)
    }
    if (writing && (isProtected(env, resolved, raw) || coversTyped(env.projectConfig, resolved, raw)))
      return {
        effect: "deny",
        rule: "protected-config",
        reason: `${resolved} configures the sandbox or the harness; commands may not change it.`,
      }
    if (writing && [resolved, ...typedForms(raw)].some((form) => CODE_LOADING_NAME.test(form)))
      ask ??= {
        effect: "ask",
        rule: "code-loading-file",
        reason: `${resolved} is a hook, task or configuration file that runs code outside the sandbox later, so changing it needs approval.`,
      }
    if (writing && isHomeDotfile(resolved, env) && !worktrees(env).some((root) => isWithin(canonical(resolved), root)))
      ask ??= {
        effect: "ask",
        rule: "dotfile-write",
        reason: `Writing ${resolved} changes the user's configuration outside the worktree and needs approval.`,
      }
  }
  return ask ?? keyAsk
}

// A key file in the session's folders is the weakest question there is: next to any other ask (code that loads later, a dotfile, `sudo`),
// that one is the verdict, so a mode that answers the weak one does not answer the strong one with it.
const rank = (verdict: Verdict) => (verdict.effect === "deny" ? 3 : verdict.rule === "key-material" ? 1 : 2)

const SHELLS_C = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"])
const MAX_DEPTH = 4
const MAX_COMMAND = 20_000

/** `$(…)` and backtick bodies inside a word, which the tokenizer keeps whole when they sit in double quotes. */
export function substitutions(text: string): string[] {
  const out: string[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "$" && text[i + 1] === "(") {
      let depth = 1
      let j = i + 2
      for (; j < text.length && depth > 0; j++) {
        if (text[j] === "(") depth++
        else if (text[j] === ")") depth--
      }
      out.push(text.slice(i + 2, depth === 0 ? j - 1 : j))
      // Only the outer substitution: its own substitutions are found when it is classified in turn.
      i = j - 1
    } else if (text[i] === "`") {
      const end = text.indexOf("`", i + 1)
      if (end === -1) break
      out.push(text.slice(i + 1, end))
      i = end
    }
  }
  return out
}

/** The script a `sh -c '…'` style invocation will run, if this is one. */
function inlineScript(name: string, args: string[]): string | undefined {
  if (name === "eval") return args.join(" ")
  if (!SHELLS_C.has(name)) return
  const flag = args.findIndex((arg) => /^-[A-Za-z]*c[A-Za-z]*$/.test(arg))
  return flag === -1 ? undefined : args[flag + 1]
}

/** Deterministic classification of a shell command line. Returns the strictest verdict, or undefined for "no opinion". */
export function classifyShell(raw: string, env: RuleEnv, depth = 0): Verdict | undefined {
  if (raw.length > MAX_COMMAND)
    return {
      effect: "ask",
      rule: "too-long",
      reason: `The command is ${raw.length} characters long, too long to check against the rules.`,
    }
  const found: Verdict[] = []
  const push = (verdict: Verdict | undefined) => void (verdict && found.push(verdict))
  push(curlPipeShell(raw))
  push(permissionModeApi(raw))
  // Substitutions run before the command they sit in; the tokenizer keeps them inside quoted words, so read them off the
  // raw text (this also looks inside single quotes, which only ever errs towards asking).
  if (depth < MAX_DEPTH) for (const inner of substitutions(raw)) push(classifyShell(inner, env, depth + 1))
  let cwd = env.cwd
  for (const segment of segments(raw)) {
    if (segment.words.length === 0 && segment.redirects.length === 0) continue
    const local: RuleEnv = { ...env, cwd }
    const { name, args, wrapped } = verb(segment.words)
    push(removeRecursive(name, args, wrapped, local))
    push(forcePush(name, args, local))
    push(publish(name, args))
    push(danger(name, args, wrapped, env))
    push(pathRules(segment, name, args, local))
    push(prodHost([...segment.words, ...segment.redirects], env))
    if (depth < MAX_DEPTH) {
      // Code the command hands to another shell, and substitutions that run before it.
      const script = inlineScript(name, args)
      if (script) push(classifyShell(script, local, depth + 1))
      // `xargs … rm -rf {}` and `xargs sh -c 'rm -rf {}'` delete whatever is piped in: nothing to check the targets against.
      if (wrapped.includes("xargs") && ((name === "rm" && isRecursiveRm(args)) || (script && /\brm\b[^;|&]*\s-[A-Za-z]*[rR]/.test(script))))
        push({
          effect: "ask",
          rule: "rm-unresolved",
          reason: "xargs rm -rf deletes whatever is piped to it, so the targets can't be checked.",
        })
    }
    // `cd` changes where the rest of the line runs. Best effort: a subshell or an `if` makes this wrong in either direction,
    // so it is a tripwire for the common `cd dir && rm -rf x`, and the sandbox is what actually stops a stray delete.
    if (name === "cd" || name === "pushd") {
      const target = args.find((arg) => arg === "-" || !arg.startsWith("-"))
      cwd = target === undefined ? env.home : target === "-" ? undefined : resolveWord(target, { home: env.home, cwd })
    } else if (name === "popd") cwd = undefined
  }
  return found.sort((a, b) => rank(b) - rank(a))[0]
}

// Where a relative `edit` resource resolves depends on the session's working directory, which the permission request
// doesn't carry (a `cd` tool call moves it). So project configuration is also recognised by name.
const PROJECT_CONFIG_NAME = /(^|\/)(\.opencode(\/|$)|opencode\.jsonc?$)/i
// What makes git run code or follow a redirect: the `.git` entry itself (a gitfile `gitdir: …` is a file), its config
// and hooks, and the same inside the registries of linked worktrees and submodules.
const GIT_INTERNALS_NAME =
  /(^|\/)\.git(\/(config|config\.worktree|hooks|commondir|gitdir)(\/|$)|\/(modules|worktrees)\/.+\/(config|config\.worktree|hooks|commondir|gitdir)(\/|$)|$)/i

/** Classifies file paths named by an `edit` or `read` request. */
export function classifyPaths(action: string, resources: readonly string[], env: RuleEnv): Verdict | undefined {
  let ask: Verdict | undefined
  let keyAsk: Verdict | undefined
  for (const resource of resources) {
    const resolved = resolveLiteral(resource, { home: env.home, cwd: env.cwd ?? env.root })
    if (isCredential(resolved, env)) {
      if (!keyMaterialInOwnFolders(resolved, env, rawPath(resource, env)))
        return { effect: "deny", rule: "credential-file", reason: `${resolved} holds credentials; it may not be read or changed.` }
      keyAsk ??= keyMaterialAsk(resolved)
    }
    if (action !== "edit") continue
    if (
      isProtected(env, resolved, rawPath(resource, env)) ||
      GIT_INTERNALS_NAME.test(resource) ||
      GIT_INTERNALS_NAME.test(resolved) ||
      // A symlink or a `..` can name the same file differently: judge the real path too.
      GIT_INTERNALS_NAME.test(canonical(resolved)) ||
      // The path as typed, a `..` after a link applied the way the kernel does.
      typedForms(rawPath(resource, env)).some((form) => GIT_INTERNALS_NAME.test(form))
    )
      return {
        effect: "deny",
        rule: "protected-config",
        reason: `${resolved} configures the sandbox or git; it may not be changed.`,
      }
    // Where the write would land if the last component is a link, dangling or not.
    const chain = linkChain(resolved)
    if (chain.unresolved)
      ask ??= {
        effect: "ask",
        rule: "unresolved-link",
        reason: `${resolved} is a symlink that loops or cannot be read, so it can't be checked where a write would land.`,
      }
    const landing = [resolved, canonical(resolved), ...chain.paths, ...chain.paths.map(canonical), ...typedForms(rawPath(resource, env))]
    if (landing.some((candidate) => CODE_LOADING_NAME.test(candidate)) || CODE_LOADING_NAME.test(resource))
      ask ??= {
        effect: "ask",
        rule: "code-loading-file",
        reason: `${resource} is a hook, task or configuration file that runs code outside the sandbox later, so changing it needs approval.`,
      }
    if (coversTyped(env.projectConfig, resolved, rawPath(resource, env)) || PROJECT_CONFIG_NAME.test(resource))
      ask ??= {
        effect: "ask",
        rule: "project-config",
        reason: `${resource} is harness configuration: plugins and agents there run outside the sandbox, so changing it needs approval.`,
      }
    if (isHomeDotfile(resolved, env) && !worktrees(env).some((root) => isWithin(canonical(resolved), root)))
      ask ??= {
        effect: "ask",
        rule: "dotfile-write",
        reason: `Writing ${resolved} changes the user's configuration outside the worktree and needs approval.`,
      }
  }
  return ask ?? keyAsk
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

// ---------------------------------------------------------------------------------------------------------------
// Accept edits: what may go through without a question when the user said "accept edits".
// ---------------------------------------------------------------------------------------------------------------

/**
 * What a path that is a symlink points at, link by link: a dangling link (its target does not exist yet) still names where a write
 * would land. `unresolved` is a chain that loops or cannot be read: nothing can be said about where it ends.
 */
export function linkChain(target: string): { paths: string[]; unresolved: boolean } {
  const paths: string[] = []
  let current = through(target, false)
  for (let step = 0; step < 8; step++) {
    let link: boolean
    try {
      link = lstatSync(current).isSymbolicLink()
    } catch {
      return { paths, unresolved: false }
    }
    if (!link) return { paths, unresolved: false }
    let destination: string
    try {
      destination = readlinkSync(current)
    } catch {
      return { paths, unresolved: true }
    }
    // Relative text continues from the link's own directory, without folding its `..` away (see `through`).
    current = through(path.isAbsolute(destination) ? destination : `${path.dirname(current)}${path.sep}${destination}`, false)
    paths.push(current)
  }
  return { paths, unresolved: true }
}

/** The real path of `target`, following symlinks, or with the last component kept as a name (what `rm` and `mv` act on). */
function realPath(target: string, followLast: boolean): string {
  return followLast || /[\\/]$/.test(target) ? canonical(target) : path.join(canonical(path.dirname(target)), path.basename(target))
}

/**
 * Files whose change runs code outside the sandbox later: the inside of `.git` (not only its config and hooks), the hook
 * directories and files tools run before a push or commit, `.envrc`, the dev container and IDE configuration, mise and the
 * agents' own settings files. Case does not matter: the filesystem is case-insensitive. The profile closes the same names for
 * commands (`codeLoadingRegexes` in `engine.ts`); this table is for the file tools, which run outside the sandbox.
 */
const CODE_LOADING_NAME =
  /(^|\/)\.git(\/|$)|(^|\/)(\.husky|\.githooks|\.devcontainer|\.idea|\.cursor)(\/|$)|(^|\/)(\.pre-commit-config\.ya?ml|\.envrc|\.?lefthook\.ya?ml|\.?mise\.toml|\.mcp\.json)$|(^|\/)\.vscode\/(tasks|settings|launch)\.json$|(^|\/)\.claude\/settings[^/]*\.json$|(^|\/)\.zed\/settings\.json$|(^|\/)\.config\/mise\/config\.toml$/i

/** Whether a path is one whose change runs code outside the sandbox later (see `CODE_LOADING_NAME`). */
export const isCodeLoadingPath = (name: string) => CODE_LOADING_NAME.test(name)

export const touchesCodeLoading = (resources: readonly string[]) => resources.some((resource) => CODE_LOADING_NAME.test(resource))

/** A path that names another machine (`gpu:/work/app`): it is not under this one's folders, whatever it resolves to here. */
const MACHINE_PREFIX = /^[A-Za-z0-9._-]+:[\\/~]/

/** Strictly inside one of the session's folders (never a folder itself), and not a place the sandbox protects. */
function plainFileInside(resolved: string, followLast: boolean, env: RuleEnv, raw?: string): boolean {
  const chain = followLast ? linkChain(resolved) : { paths: [] as string[], unresolved: false }
  if (chain.unresolved) return false
  const roots = worktrees(env)
  // The path itself and, for a write that follows links, every place the links lead (a dangling one too).
  for (const candidate of [resolved, ...chain.paths, ...(raw === undefined ? [] : [through(raw)])]) {
    const real = candidate === resolved ? realPath(resolved, followLast) : canonical(candidate)
    if (CODE_LOADING_NAME.test(candidate) || CODE_LOADING_NAME.test(real)) return false
    if (!roots.some((root) => real !== root && isWithin(real, root))) return false
    if (isCredential(candidate, env) || isCredential(real, env)) return false
    if (isProtected(env, candidate, candidate === resolved ? raw : undefined) || isProtected(env, real)) return false
    if (covers(env.projectConfig, candidate) || covers(env.projectConfig, real)) return false
    if (GIT_INTERNALS_NAME.test(candidate) || GIT_INTERNALS_NAME.test(real) || PROJECT_CONFIG_NAME.test(candidate)) return false
  }
  return true
}

/** An `edit`, `write` or `patch` request whose every path is a plain file inside the session's folders. */
export function isEditInsideSession(resources: readonly string[], env: RuleEnv): boolean {
  if (resources.length === 0) return false
  return resources.every(
    (resource) =>
      !MACHINE_PREFIX.test(resource) && plainFileInside(resolveLiteral(resource, { home: env.home, cwd: env.cwd ?? env.root }), true, env, rawPath(resource, env)),
  )
}

const PLAIN_WORD = /^[A-Za-z0-9._\/@+,-]+$/
const SIMPLE_FILE_COMMANDS = new Set(["mkdir", "touch", "mv", "cp", "rm"])
const SIMPLE_FLAGS: Record<string, RegExp> = {
  mkdir: /^-p$/,
  touch: /^-[acm]+$/,
  mv: /^-[nfv]+$/,
  cp: /^-[nfvp]+$/,
  rm: /^-[fv]+$/,
}
const MAX_SIMPLE_ARGS = 8

/**
 * Whether a command line is nothing but `mkdir`, `touch`, `mv`, `cp` and `rm` of single files, all of it inside the
 * session's folders (with `cd` into a folder between them). No variables, substitutions, redirects, wrappers, globs, or
 * recursive delete: anything else is not "a simple file command" and goes the normal way.
 */
export function isSimpleFileCommand(raw: string, env: RuleEnv): boolean {
  // Variables, substitutions, braces, backslashes (line continuations) and control characters other than a newline between commands.
  if (raw.length === 0 || raw.length > 2000 || /[$`{}\\]|<\(|>\(|[\u0000-\u0009\u000b-\u001f\u007f]/.test(raw)) return false
  let cwd = env.cwd
  const parsed = segments(raw)
  if (parsed.length === 0) return false
  for (const segment of parsed) {
    if (segment.redirects.length > 0 || segment.words.length === 0) return false
    const { name, args, wrapped } = verb(segment.words)
    // The command is the first word as typed: not a path (`./rm`, `/tmp/x/mkdir`: a program the agent may have just
    // written), not behind `VAR=value` (`DYLD_INSERT_LIBRARIES=… touch`), a keyword or a wrapper.
    if (wrapped.length > 0 || segment.words[0] !== name) return false
    if (name === "cd") {
      // A `..` in the word is not folded away after a link (`cd d/..`), so the folder reached is not the one this reads: not simple.
      const target = args.length === 1 && !args[0].startsWith("-") && PLAIN_WORD.test(args[0]) && !args[0].split("/").includes("..") ? args[0] : undefined
      const resolved = target === undefined ? undefined : resolveWord(target, { home: env.home, cwd })
      const real = resolved === undefined ? undefined : canonical(resolved)
      if (real === undefined || !worktrees(env).some((root) => isWithin(real, root))) return false
      cwd = resolved
      continue
    }
    if (!SIMPLE_FILE_COMMANDS.has(name)) return false
    const flags = args.filter((arg) => arg.startsWith("-") && arg !== "-")
    const targets = args.filter((arg) => !arg.startsWith("-"))
    if (args.includes("--")) return false
    if (!flags.every((flag) => SIMPLE_FLAGS[name].test(flag))) return false
    if (targets.length === 0 || targets.length > MAX_SIMPLE_ARGS) return false
    // The shell expands more than a tokenizer sees (`{a,b}`, `~user`, `\<newline>`, `=cmd`, `:` machine prefixes): a word that
    // is not plain path characters is not a simple file command.
    if (targets.some((target) => !PLAIN_WORD.test(target) || GLOB.test(target) || target.endsWith("/") || target.startsWith("~") || target.startsWith("="))) return false
    // A copy needs a source and a destination; a move too.
    if ((name === "mv" || name === "cp") && targets.length < 2) return false
    const resolved = targets.map((target) => resolveWord(target, { home: env.home, cwd }))
    if (resolved.some((item) => item === undefined)) return false
    const typed = targets.map((target) => rawWord(target, { home: env.home, cwd }))
    const last = resolved.length - 1
    for (const [index, item] of resolved.entries()) {
      // `rm` and the sources of `mv` act on a link itself; everything else follows it.
      const acts = name === "rm" || (name === "mv" && index < last)
      if (!plainFileInside(item!, !acts, env, typed[index])) return false
    }
  }
  return true
}

// ---------------------------------------------------------------------------------------------------------------
// Plan mode: what a read-only session may run.
// ---------------------------------------------------------------------------------------------------------------

const READ_VERBS = new Set([
  "ls", "cat", "head", "tail", "wc", "stat", "pwd", "du", "df", "date", "uname", "whoami", "which", "type",
  "echo", "printf", "grep", "egrep", "fgrep", "rg", "jq", "sort", "cut", "tr", "diff", "cmp", "basename", "dirname",
  "realpath", "readlink", "true", "false", "test", "[", "cd", "find", "git", "nl", "fold", "rev", "tac", "md5", "shasum",
])
const READ_GIT = new Set([
  "status", "log", "diff", "show", "rev-parse", "ls-files", "ls-tree", "blame", "describe", "shortlog", "grep", "cat-file",
  "merge-base", "name-rev", "rev-list", "diff-tree", "show-ref", "for-each-ref", "count-objects", "check-ignore", "var",
])

function readOnlyCommand(name: string, args: string[]): boolean {
  if (!READ_VERBS.has(name)) return false
  // Options that make an otherwise reading command write or run something.
  // Not in the list on purpose: `uniq a b`, `tree -o f`, `file -C` and `column` write a file or are not plainly readers.
  if (args.some((arg) => /^--(output|pre|hostname-bin|open-files-in-pager|paginate|exec-path)/.test(arg))) return false
  // `sort` options may be abbreviated (`--outp=f`, `--compress=sh`): any long option beginning `--o` or `--comp` is out, and `-o`.
  if (name === "sort" && args.some((arg) => /^-[A-Za-z]*o/.test(arg) || /^--(o|comp|temp)/.test(arg))) return false
  // `date <something>` may set the clock; only a `+format` or `-u` is a reading.
  if (name === "date" && !args.every((arg) => arg.startsWith("+") || arg === "-u" || arg === "--utc")) return false
  // `tail -f` follows forever.
  if (name === "tail" && args.some((arg) => /^-[A-Za-z]*[fF]/.test(arg) || arg.startsWith("--follow"))) return false
  if (name === "find")
    return !args.some((arg) => /^-(exec|execdir|ok|okdir|delete|fprint|fprint0|fprintf|fls)$/.test(arg))
  if (name === "git") {
    // Only options that change where git looks or how it prints: `-C dir`, `--no-pager`, `--no-optional-locks`. Anything else
    // (`-c`, `--config-env`, `--exec-path`, `--git-dir`, `--paginate`, `--work-tree`, …) is refused.
    let i = 0
    while (i < args.length && args[i].startsWith("-")) {
      if (args[i] === "-C") i += 2
      else if (args[i] === "--no-pager" || args[i] === "--no-optional-locks") i += 1
      else return false
    }
    const sub = args[i]
    if (sub === undefined) return false
    // `git grep -O<cmd>` runs a command over the matching files, written with or without a space.
    // `-O<cmd>` (also in a cluster, `-nOsh`) and the long options that begin like `--open-files-in-pager` (`--op…`) or `--output` (`--ou…`), spelled
    // in full or abbreviated, run a command or write a file.
    if (READ_GIT.has(sub))
      return !args.slice(i + 1).some((arg) => /^-[A-Za-z]*O/.test(arg) || /^--(op|ou|ext|no-index)/.test(arg))
    // A bare listing: `git branch`, `git tag -l`, `git remote -v`, `git stash list`, `git worktree list`, `git config --get`.
    const rest = args.slice(i + 1)
    if (sub === "branch") {
      // Listing only: a bare name would create a branch, a flag that is not a listing one changes or deletes one.
      for (let j = 0; j < rest.length; j++) {
        const arg = rest[j]
        if (/^(-a|-r|-v|-vv|--list|-l|--show-current)$/.test(arg)) continue
        if (/^--(contains|merged|no-merged)$/.test(arg)) {
          j++
          continue
        }
        return false
      }
      return true
    }
    if (sub === "tag") return rest.every((arg) => /^(-l|--list|-n\d*|--contains|--sort=.*)$/.test(arg))
    if (sub === "remote") return rest.length === 0 || (rest.length === 1 && /^(-v|--verbose)$/.test(rest[0]))
    if (sub === "stash") return rest[0] === "list" || rest[0] === "show"
    if (sub === "worktree") return rest[0] === "list"
    if (sub === "config") return rest[0] === "--get" || rest[0] === "--list" || rest[0] === "-l" || rest[0] === "--get-all"
    return false
  }
  return true
}

/**
 * Whether a command line only reads: every command (across `&&`, `;` and pipes) is a known reading one with no option that
 * writes or runs code, nothing is redirected but to `/dev/null` or a stream, and nothing is substituted or expanded from a
 * variable. Used by Plan mode, where anything else is refused. The classifier's own rules still run after it.
 */
export function isReadOnlyShell(raw: string): boolean {
  if (raw.length === 0 || raw.length > 4000 || /[$`]|<\(|>\(|[\u0000-\u0009\u000b-\u001f\u007f]/.test(raw)) return false
  const parsed = segments(raw)
  if (parsed.length === 0) return false
  for (const segment of parsed) {
    if (segment.words.length === 0) return false
    if (segment.redirects.some((target) => target !== "/dev/null" && !/^[12]$/.test(target))) return false
    const { name, args, wrapped } = verb(segment.words)
    if (wrapped.length > 0 || segment.words[0] !== name) return false
    if (!readOnlyCommand(name, args)) return false
  }
  return true
}
